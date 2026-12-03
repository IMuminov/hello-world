/**
 * Billing operations (PLAN.md 16.1, M7): Stripe Checkout and the billing portal, the Stripe webhook that keeps each
 * organisation's plan and status current, operator controls (manual plan, pilot extension) and pilot reminder
 * emails. Billing fields are written only through the system connection; tenant code cannot change them
 * (src/db/sql/rls.sql).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { auditLog, billingEvents, memberships, organizations, user } from "@/db/schema";
import { systemDb } from "@/db/system";
import { config } from "@/lib/config";
import { escapeHtml, sendEmail, type Mailer } from "@/lib/email";
import { accessOf, GRACE_DAYS, isPlanKey, PILOT_REMINDER_DAYS, PLANS, priceCents, type Interval, type PlanKey } from "./plans";
import { stripeClient, type StripeEvent, type StripeFetch, type StripeSubscription } from "./stripe";

type Org = typeof organizations.$inferSelect;

/** Active trucks: trucks that moved (or had a load) in the last 30 days of data; else trucks marked active. */
export async function fleetSize(tx: Tx): Promise<number> {
  const [r] = (await tx.execute(sql`
    with last as (select max(day) as d from fact_truck_day)
    select (select count(distinct truck_id)::int from fact_truck_day, last where day > last.d - 30 and status = 'moving') as moving,
      (select count(*)::int from trucks where status = 'active') as active`)) as unknown as { moving: number; active: number }[];
  return r?.moving || r?.active || 0;
}

async function systemAudit(orgId: string | null, action: string, details: Record<string, unknown>, userId: string | null = null, actorType = "system") {
  await systemDb.insert(auditLog).values({ orgId, userId, actorType, action, entity: "organization", entityId: orgId ?? undefined, details });
}

/** Start a Stripe Checkout for a plan; returns the URL to send the customer to. */
export async function startCheckout(org: Org, p: { plan: PlanKey; interval: Interval; email: string | null; userId: string }, f?: StripeFetch) {
  const amount = priceCents(p.plan, p.interval);
  if (amount == null) throw new Error("Enterprise is priced by quote: contact us.");
  const stripe = stripeClient({ fetch: f });
  let customer = org.stripeCustomerId;
  if (!customer) {
    customer = (await stripe.createCustomer({ name: org.name, email: p.email, orgId: org.id })).id;
    await systemDb.update(organizations).set({ stripeCustomerId: customer }).where(eq(organizations.id, org.id));
  }
  const back = `${config.appUrl}/${org.slug}/settings/billing`;
  const session = await stripe.createCheckout({
    customer, orgId: org.id, plan: p.plan, interval: p.interval, unitAmount: amount,
    productName: `Deep Cluster ${PLANS[p.plan].name} (${p.interval === "year" ? "annual" : "monthly"})`,
    successUrl: `${back}?checkout=success&session_id={CHECKOUT_SESSION_ID}`, cancelUrl: `${back}?checkout=cancelled`,
  });
  await systemAudit(org.id, "billing.checkout_started", { plan: p.plan, interval: p.interval }, p.userId, "user");
  return session.url;
}

export async function portalUrl(org: Org, f?: StripeFetch) {
  if (!org.stripeCustomerId) throw new Error("There is no billing account yet: choose a plan first.");
  return (await stripeClient({ fetch: f }).portal({ customer: org.stripeCustomerId, returnUrl: `${config.appUrl}/${org.slug}/settings/billing` })).url;
}

async function orgFor(ids: { orgId?: string | null; subscription?: string | null; customer?: string | null }) {
  const conds = [
    ids.orgId && /^[0-9a-f-]{36}$/i.test(ids.orgId) ? sql`id = ${ids.orgId}::uuid` : null,
    ids.subscription ? sql`stripe_subscription_id = ${ids.subscription}` : null,
    ids.customer ? sql`stripe_customer_id = ${ids.customer}` : null,
  ].filter(Boolean);
  if (!conds.length) return null;
  const [o] = await systemDb.select().from(organizations).where(sql.join(conds as ReturnType<typeof sql>[], sql` or `)).limit(1);
  return o ?? null;
}

const secs = (x: unknown) => (typeof x === "number" ? new Date(x * 1000) : null);

/**
 * Apply one verified Stripe event. Idempotent by event id. Handles checkout completion, subscription changes
 * (status, plan from metadata, interval, period end from the subscription item) and failed invoice payments.
 */
export async function handleStripeEvent(e: StripeEvent): Promise<{ applied: boolean; orgId?: string; reason?: string }> {
  const o = e.data.object;
  let org: Org | null = null;
  let set: Partial<Org> = {};
  if (e.type === "checkout.session.completed") {
    const meta = (o.metadata ?? {}) as Record<string, string>;
    org = await orgFor({ orgId: meta.org_id ?? (o.client_reference_id as string), customer: o.customer as string });
    if (org) set = { stripeCustomerId: o.customer as string, stripeSubscriptionId: (o.subscription as string) ?? org.stripeSubscriptionId,
      ...(isPlanKey(meta.plan) ? { plan: meta.plan } : {}), subscriptionStatus: org.subscriptionStatus && org.subscriptionStatus !== "canceled" && org.subscriptionStatus !== "manual" ? org.subscriptionStatus : "active" };
  } else if (e.type.startsWith("customer.subscription.")) {
    const s = o as unknown as StripeSubscription;
    org = await orgFor({ orgId: s.metadata?.org_id, subscription: s.id, customer: s.customer });
    const item = s.items?.data?.[0];
    if (org) set = {
      stripeSubscriptionId: s.id, stripeCustomerId: s.customer,
      subscriptionStatus: e.type === "customer.subscription.deleted" ? "canceled" : s.status,
      ...(isPlanKey(s.metadata?.plan) ? { plan: s.metadata!.plan } : {}),
      ...(item?.price?.recurring?.interval ? { billingInterval: item.price.recurring.interval } : {}),
      ...(item?.current_period_end ? { currentPeriodEnd: secs(item.current_period_end) } : {}),
    };
  } else if (e.type === "invoice.payment_failed") {
    const parent = o.parent as { type?: string; subscription_details?: { subscription?: string } } | undefined;
    const sub = parent?.type === "subscription_details" ? parent.subscription_details?.subscription : null;
    org = await orgFor({ subscription: sub, customer: o.customer as string });
    if (org) set = { subscriptionStatus: "past_due" };
  } else {
    return { applied: false, reason: "ignored type" };
  }
  const inserted = await systemDb.insert(billingEvents).values({ id: e.id, orgId: org?.id ?? null, type: e.type, payload: e as unknown as Record<string, unknown> })
    .onConflictDoNothing().returning({ id: billingEvents.id });
  if (!inserted.length) return { applied: false, orgId: org?.id, reason: "duplicate" };
  if (!org) return { applied: false, reason: "no matching organisation" };
  await systemDb.update(organizations).set(set).where(eq(organizations.id, org.id));
  await systemAudit(org.id, `billing.${e.type}`, { plan: set.plan ?? org.plan, status: set.subscriptionStatus ?? org.subscriptionStatus });
  return { applied: true, orgId: org.id };
}

/** Operator: put an organisation on a manually billed plan (invoice) until a date. */
export async function setManualPlan(orgId: string, plan: PlanKey, paidUntil: Date, operatorId: string) {
  await systemDb.update(organizations).set({ plan, subscriptionStatus: "manual", currentPeriodEnd: paidUntil }).where(eq(organizations.id, orgId));
  await systemAudit(orgId, "billing.manual_plan_set", { plan, paidUntil: paidUntil.toISOString() }, operatorId, "operator");
}

/** Operator: extend (or restart) the free pilot by a number of days from today or its current end, whichever is later. */
export async function extendPilot(orgId: string, days: number, operatorId: string) {
  const [o] = await systemDb.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!o) throw new Error("Organisation not found");
  const from = Math.max(Date.now(), o.pilotEndsAt?.getTime() ?? 0);
  const until = new Date(from + days * 86_400_000);
  await systemDb.update(organizations).set({ plan: o.subscriptionStatus ? o.plan : "pilot", pilotEndsAt: until }).where(eq(organizations.id, orgId));
  await systemAudit(orgId, "billing.pilot_extended", { days, until: until.toISOString() }, operatorId, "operator");
  return until;
}

/** Owners' and admins' emails. */
async function adminEmails(orgId: string) {
  const rows = await systemDb.select({ email: user.email }).from(memberships).innerJoin(user, eq(user.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), inArray(memberships.role, ["owner", "admin"])));
  return rows.map((r) => r.email).filter(Boolean);
}

function reminderEmail(o: Org, to: string, step: number) {
  const link = `${config.appUrl}/${o.slug}/settings/billing`;
  const subject = step > 0 ? `Your Deep Cluster pilot ends in ${step} day${step === 1 ? "" : "s"}`
    : step === 0 ? "Your Deep Cluster pilot has ended" : "Your Deep Cluster account is now read-only";
  const body = step > 0 ? `The free pilot for ${o.name} ends on ${o.pilotEndsAt!.toDateString()}. Choose a plan to keep your data syncing, the insights running and the Weekly Briefing coming.`
    : step === 0 ? `The free pilot for ${o.name} has ended. Everything keeps working for ${GRACE_DAYS} more days; choose a plan to continue after that.`
    : `${o.name}'s pilot ended ${GRACE_DAYS} days ago without a plan, so the account is read-only: your numbers and insights are still there and can be exported, but data no longer updates. Choose a plan to switch everything back on.`;
  return { to, subject, text: `${body}\n\nChoose a plan: ${link}\n\nQuestions? Reply to this email.`, html: `<p>${escapeHtml(body)}</p><p><a href="${link}">Choose a plan</a></p><p>Questions? Reply to this email.</p>` };
}

/**
 * Pilot reminders, once each: 30, 14, 7 and 1 days before the pilot ends, on the day it ends (step 0), and when the
 * grace period ends and the account becomes read-only (step -1). Recorded in organizations.settings.pilotReminders.
 */
export async function sendPilotReminders(now = new Date(), mailer: Mailer = sendEmail) {
  const orgs = await systemDb.select().from(organizations)
    .where(sql`${organizations.plan} = 'pilot' and not ${organizations.isDemo} and ${organizations.subscriptionStatus} is null and ${organizations.pilotEndsAt} is not null`);
  let sent = 0;
  for (const o of orgs) {
    const done = new Set(((o.settings as { pilotReminders?: number[] }).pilotReminders ?? []));
    const daysLeft = Math.ceil((o.pilotEndsAt!.getTime() - now.getTime()) / 86_400_000);
    const a = accessOf(o, now);
    let step: number | null = null;
    if (a.state === "locked") step = -1;
    else if (daysLeft <= 0) step = 0;
    else step = [...PILOT_REMINDER_DAYS].reverse().find((d) => daysLeft <= d) ?? null;
    if (step == null || done.has(step)) continue;
    // Do not send a stack of old reminders at once: a later step marks the earlier ones done.
    for (const email of await adminEmails(o.id)) { if ((await mailer(reminderEmail(o, email, step))).ok) sent++; }
    const marked = [...done, ...PILOT_REMINDER_DAYS.filter((d) => d >= step!), ...(step <= 0 ? [0] : []), step];
    await systemDb.update(organizations).set({ settings: { ...o.settings, pilotReminders: [...new Set(marked)] } }).where(eq(organizations.id, o.id));
  }
  return { sent };
}

/** Cancel the Stripe subscription immediately (used when an organisation is deleted). */
export async function cancelSubscriptionNow(org: Org, f?: StripeFetch) {
  if (!org.stripeSubscriptionId || org.subscriptionStatus === "canceled") return false;
  await stripeClient({ fetch: f }).cancelNow(org.stripeSubscriptionId);
  return true;
}
