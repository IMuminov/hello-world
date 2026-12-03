/**
 * In-app support (PLAN.md 16.1: support included in every plan; M7). A customer opens a request from the help menu;
 * the support inbox is emailed; staff answer from the Operator Console and the customer is emailed the reply.
 *
 * Customers read and write their organisation's requests through withOrg (row-level security, plus restrictive
 * policies that stop the app role writing staff messages or giving itself priority). Staff read the queue and reply
 * through the system connection: a support request is something the customer sent to us, so answering it does not
 * need an operator grant; looking at the customer's data still does.
 */
import { and, asc, desc, eq, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withOrg, type Tx } from "@/db/client";
import { organizations, supportMessages, supportRequests, user } from "@/db/schema";
import { systemDb } from "@/db/system";
import { config } from "./config";
import { escapeHtml, sendEmail, type Mailer } from "./email";
import { auditLog } from "@/db/schema";
import { replyDueAt } from "./support-hours";
import { SUPPORT_EMAIL } from "@/content/site";

export const SUPPORT_CATEGORIES = {
  question: "A question about the numbers",
  data: "Importing or mapping data",
  connection: "Connecting a system",
  billing: "Billing or my plan",
  bug: "Something is not working",
  other: "Something else",
} as const;
export type SupportCategory = keyof typeof SUPPORT_CATEGORIES;

export const newRequestSchema = z.object({
  subject: z.string().trim().min(3, "Add a short subject.").max(200),
  category: z.enum(Object.keys(SUPPORT_CATEGORIES) as [SupportCategory, ...SupportCategory[]]),
  body: z.string().trim().min(10, "Tell us a little more (at least a sentence).").max(10_000),
  pageUrl: z.string().max(500).optional().nullable(),
});
export const replySchema = z.string().trim().min(1, "Write a reply.").max(10_000);

type Ctx = { orgId: string; userId: string; userName: string; viaOperatorGrant: boolean };

/** Priority support comes with Scale and Enterprise (PLAN.md 16.1). The database checks the same rule. */
export const priorityFor = (plan: string) => (plan === "scale" || plan === "enterprise" ? "priority" : "normal");

/** Only a path inside the app is kept, never another site's address. */
export function safePagePath(u: string | null | undefined): string | null {
  if (!u) return null;
  try {
    const p = new URL(u, "http://x");
    return p.host === "x" || u.startsWith("/") ? (p.pathname + p.search).slice(0, 500) : null;
  } catch {
    return null;
  }
}

// ---- Customer side ------------------------------------------------------------------------------------------------

export { replyDueAt };

/** Audit rows written directly (like org-deletion.ts), so this module also runs in the worker and tests. */
async function audit(ctx: Ctx, action: string, entity: string, entityId: string, details?: Record<string, unknown>) {
  await systemDb.insert(auditLog).values({ orgId: ctx.orgId, userId: ctx.userId, actorType: ctx.viaOperatorGrant ? "operator" : "user", action, entity, entityId, details });
}

async function userEmail(userId: string) {
  const [u] = await systemDb.select({ email: user.email, name: user.name }).from(user).where(eq(user.id, userId)).limit(1);
  return u ?? null;
}

function inboxEmail(r: { id: string; subject: string; category: string; priority: string; pageUrl: string | null }, org: { name: string }, from: { name: string; email: string | null }, body: string, isReply: boolean) {
  const link = `${config.appUrl}/operator/support/${r.id}`;
  const label = SUPPORT_CATEGORIES[r.category as SupportCategory] ?? r.category;
  const text = [
    `${isReply ? "Reply" : "New request"} from ${from.name}${from.email ? ` <${from.email}>` : ""} at ${org.name}`,
    `Category: ${label}${r.priority === "priority" ? " · PRIORITY" : ""}`,
    r.pageUrl ? `Page: ${config.appUrl}${r.pageUrl}` : "",
    "",
    body,
    "",
    `Answer in the Operator Console: ${link}`,
  ].filter((l, i) => l !== "" || i > 2).join("\n");
  const html = `<p><b>${escapeHtml(from.name)}</b> at <b>${escapeHtml(org.name)}</b> · ${escapeHtml(label)}${r.priority === "priority" ? " · <b>PRIORITY</b>" : ""}</p>${r.pageUrl ? `<p>Page: ${escapeHtml(r.pageUrl)}</p>` : ""}<p style="white-space:pre-wrap">${escapeHtml(body)}</p><p><a href="${link}">Answer in the Operator Console</a></p>`;
  return { to: SUPPORT_EMAIL, subject: `${r.priority === "priority" ? "[Priority] " : ""}${isReply ? "Re: " : ""}${r.subject} — ${org.name}`, html, text };
}

export async function createSupportRequest(ctx: Ctx, input: z.input<typeof newRequestSchema>, mailer: Mailer = sendEmail) {
  const v = newRequestSchema.parse(input);
  const [org] = await systemDb.select({ name: organizations.name, plan: organizations.plan }).from(organizations).where(eq(organizations.id, ctx.orgId)).limit(1);
  if (!org) throw new Error("Organisation not found.");
  const r = await withOrg({ orgId: ctx.orgId, userId: ctx.userId }, async (tx) => {
    const [req] = await tx.insert(supportRequests).values({
      orgId: ctx.orgId, userId: ctx.userId, subject: v.subject, category: v.category, priority: priorityFor(org.plan), pageUrl: safePagePath(v.pageUrl),
    }).returning();
    await tx.insert(supportMessages).values({ orgId: ctx.orgId, requestId: req!.id, authorType: "customer", userId: ctx.userId, authorName: ctx.userName, body: v.body });
    return req!;
  });
  await audit(ctx, "support.requested", "support_request", r.id, { subject: v.subject, category: v.category });
  const from = await userEmail(ctx.userId);
  const sent = await mailer(inboxEmail(r, org, { name: ctx.userName, email: from?.email ?? null }, v.body, false));
  if (!sent.ok) console.error(`support inbox email failed for ${r.id}: ${sent.error}`);
  return r;
}

/** A customer may see their own requests; owners and admins see the whole organisation's. */
export async function listSupportRequests(tx: Tx, opts: { userId: string; all: boolean }) {
  return tx
    .select({
      id: supportRequests.id, subject: supportRequests.subject, category: supportRequests.category, status: supportRequests.status, priority: supportRequests.priority,
      createdAt: supportRequests.createdAt, updatedAt: supportRequests.updatedAt, userId: supportRequests.userId,
      messages: sql<number>`(select count(*)::int from ${supportMessages} m where m.request_id = ${supportRequests.id})`,
    })
    .from(supportRequests)
    .where(opts.all ? undefined : eq(supportRequests.userId, opts.userId))
    .orderBy(desc(supportRequests.updatedAt))
    .limit(100);
}

export async function getSupportRequest(tx: Tx, id: string, opts: { userId: string; all: boolean }) {
  if (!z.uuid().safeParse(id).success) return null;
  const [r] = await tx.select().from(supportRequests).where(and(eq(supportRequests.id, id), opts.all ? undefined : eq(supportRequests.userId, opts.userId))).limit(1);
  if (!r) return null;
  const messages = await tx.select().from(supportMessages).where(eq(supportMessages.requestId, id)).orderBy(asc(supportMessages.createdAt));
  return { ...r, messages };
}

export async function customerReply(ctx: Ctx, id: string, body: string, opts: { all: boolean }, mailer: Mailer = sendEmail) {
  const text = replySchema.parse(body);
  const r = await withOrg({ orgId: ctx.orgId, userId: ctx.userId }, async (tx) => {
    const req = await getSupportRequest(tx, id, { userId: ctx.userId, all: opts.all });
    if (!req) throw new Error("Request not found.");
    await tx.insert(supportMessages).values({ orgId: ctx.orgId, requestId: id, authorType: "customer", userId: ctx.userId, authorName: ctx.userName, body: text });
    const now = new Date();
    await tx.update(supportRequests).set({ status: "open", resolvedAt: null, updatedAt: now, lastCustomerAt: now }).where(eq(supportRequests.id, id));
    return req;
  });
  const [org] = await systemDb.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, ctx.orgId)).limit(1);
  const from = await userEmail(ctx.userId);
  await mailer(inboxEmail(r, org!, { name: ctx.userName, email: from?.email ?? null }, text, true));
}

export async function customerResolve(ctx: Ctx, id: string, opts: { all: boolean }) {
  await withOrg({ orgId: ctx.orgId, userId: ctx.userId }, async (tx) => {
    const req = await getSupportRequest(tx, id, { userId: ctx.userId, all: opts.all });
    if (!req) throw new Error("Request not found.");
    const now = new Date();
    await tx.update(supportRequests).set({ status: "resolved", resolvedAt: now, updatedAt: now }).where(eq(supportRequests.id, id));
  });
  await audit(ctx, "support.resolved", "support_request", id);
}

// ---- Staff side (Operator Console; system connection) -------------------------------------------------------------

/** Requests waiting on us first (oldest first, priority on top), then those waiting on the customer. */
export async function supportQueue(now = new Date()) {
  const rows = await systemDb
    .select({
      id: supportRequests.id, subject: supportRequests.subject, category: supportRequests.category, status: supportRequests.status, priority: supportRequests.priority,
      createdAt: supportRequests.createdAt, lastCustomerAt: supportRequests.lastCustomerAt, lastStaffAt: supportRequests.lastStaffAt,
      orgName: organizations.name, orgSlug: organizations.slug,
    })
    .from(supportRequests)
    .innerJoin(organizations, eq(organizations.id, supportRequests.orgId))
    .where(or(ne(supportRequests.status, "resolved"), sql`${supportRequests.resolvedAt} > now() - interval '14 days'`))
    .orderBy(sql`(${supportRequests.status} = 'open') desc`, sql`(${supportRequests.priority} = 'priority') desc`, asc(supportRequests.lastCustomerAt))
    .limit(200);
  return rows.map((r) => {
    const due = r.status === "open" ? replyDueAt(r.lastCustomerAt, r.priority) : null;
    return { ...r, dueAt: due, overdue: Boolean(due && due < now) };
  });
}

export async function staffRequest(id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [r] = await systemDb
    .select({ request: supportRequests, orgName: organizations.name, orgSlug: organizations.slug, orgPlan: organizations.plan })
    .from(supportRequests).innerJoin(organizations, eq(organizations.id, supportRequests.orgId))
    .where(eq(supportRequests.id, id)).limit(1);
  if (!r) return null;
  const messages = await systemDb.select().from(supportMessages).where(eq(supportMessages.requestId, id)).orderBy(asc(supportMessages.createdAt));
  const requester = await userEmail(r.request.userId);
  return { ...r.request, orgName: r.orgName, orgSlug: r.orgSlug, orgPlan: r.orgPlan, requester, messages };
}

/** A staff reply: recorded, the request marked answered (or resolved), and the customer emailed. */
export async function staffReply(id: string, staff: { userId: string; name: string }, body: string, opts: { resolve?: boolean } = {}, mailer: Mailer = sendEmail) {
  const text = replySchema.parse(body);
  const r = await staffRequest(id);
  if (!r) throw new Error("Request not found.");
  const now = new Date();
  await systemDb.transaction(async (tx) => {
    await tx.insert(supportMessages).values({ orgId: r.orgId, requestId: id, authorType: "staff", userId: staff.userId, authorName: `${staff.name} (Deep Cluster)`, body: text });
    await tx.update(supportRequests).set({ status: opts.resolve ? "resolved" : "answered", resolvedAt: opts.resolve ? now : null, updatedAt: now, lastStaffAt: now }).where(eq(supportRequests.id, id));
  });
  if (!r.requester?.email) return { emailed: false };
  const link = `${config.appUrl}/${r.orgSlug}/support/${id}`;
  const sent = await mailer({
    to: r.requester.email,
    subject: `Re: ${r.subject}`,
    text: `${text}\n\n— ${staff.name}, Deep Cluster support\n\nReply or see the whole conversation: ${link}\nPlease reply in the app rather than to this email.`,
    html: `<p style="white-space:pre-wrap">${escapeHtml(text)}</p><p>— ${escapeHtml(staff.name)}, Deep Cluster support</p><p><a href="${link}">Reply or see the whole conversation</a>. Please reply in the app rather than to this email.</p>`,
  });
  return { emailed: sent.ok };
}

export async function staffSetStatus(id: string, status: "open" | "answered" | "resolved") {
  const now = new Date();
  await systemDb.update(supportRequests).set({ status, resolvedAt: status === "resolved" ? now : null, updatedAt: now }).where(eq(supportRequests.id, id));
}
