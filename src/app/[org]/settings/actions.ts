"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { deleteOrganization } from "@/lib/org-deletion";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withOrg } from "@/db/client";
import { organizations } from "@/db/schema";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { addMember, findUserByEmail, grantOperatorAccess, listMembers, removeMember, revokeOperatorAccess, setMemberRole } from "@/lib/team";
import { requireOrg } from "@/lib/tenant";

type State = { ok?: string; error?: string } | null;

async function ctxFor(slug: string, check: (r: Parameters<typeof can.manageTeam>[0]) => boolean) {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) throw new Error("The demo account is read-only.");
  if (!check(ctx.role)) throw new Error("You do not have permission to do this.");
  return ctx;
}

export async function addMemberAction(slug: string, _: State, form: FormData): Promise<State> {
  try {
    const ctx = await ctxFor(slug, can.manageTeam);
    const email = String(form.get("email") ?? "");
    const role = z.enum(["admin", "member", "viewer"]).parse(form.get("role"));
    const u = await findUserByEmail(email);
    if (!u) return { error: `No account for ${email} yet. Ask them to create one at the sign-up page, then add them here.` };
    await addMember(ctx, u.id, role);
    await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "member.added", "user", u.id, { role });
    revalidatePath(`/${slug}/settings/team`);
    return { ok: `${u.name} added as ${role}.` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function changeRoleAction(slug: string, userId: string, form: FormData) {
  const ctx = await ctxFor(slug, can.manageTeam);
  const role = z.enum(["owner", "admin", "member", "viewer"]).parse(form.get("role"));
  if (role === "owner" && ctx.role !== "owner") throw new Error("Only an owner can make someone an owner.");
  const members = await listMembers(ctx);
  const owners = members.filter((m) => m.role === "owner");
  if (owners.length === 1 && owners[0]!.userId === userId && role !== "owner") throw new Error("An organisation needs at least one owner.");
  await setMemberRole(ctx, userId, role);
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "member.role_changed", "user", userId, { role });
  revalidatePath(`/${slug}/settings/team`);
}

export async function removeMemberAction(slug: string, userId: string) {
  const ctx = await ctxFor(slug, can.manageTeam);
  const members = await listMembers(ctx);
  const target = members.find((m) => m.userId === userId);
  if (target?.role === "owner" && members.filter((m) => m.role === "owner").length === 1) throw new Error("An organisation needs at least one owner.");
  await removeMember(ctx, userId);
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "member.removed", "user", userId);
  revalidatePath(`/${slug}/settings/team`);
}

export async function grantAccessAction(slug: string, form: FormData) {
  const ctx = await ctxFor(slug, can.grantOperatorAccess);
  if (ctx.viaOperatorGrant) throw new Error("Operators cannot extend their own access.");
  const days = z.coerce.number().int().min(1).max(30).parse(form.get("days"));
  const reason = String(form.get("reason") ?? "Set-up and support").slice(0, 200);
  await grantOperatorAccess(ctx, days, reason);
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: false }, "operator_access.granted", "organization", ctx.org.id, { days, reason });
  revalidatePath(`/${slug}/settings/access`);
}

export async function revokeAccessAction(slug: string) {
  const ctx = await ctxFor(slug, can.grantOperatorAccess);
  await revokeOperatorAccess(ctx);
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "operator_access.revoked", "organization", ctx.org.id);
  revalidatePath(`/${slug}/settings/access`);
}

export async function updateOrgAction(slug: string, _: State, form: FormData): Promise<State> {
  try {
    const ctx = await ctxFor(slug, can.manageOrganization);
    const data = z.object({
      name: z.string().trim().min(2).max(120),
      dotNumber: z.string().trim().regex(/^\d{0,8}$/, "USDOT number is digits only"),
      mcNumber: z.string().trim().max(12),
      timeZone: z.string().trim().max(64),
    }).parse(Object.fromEntries(form));
    await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) =>
      tx.update(organizations).set({ name: data.name, dotNumber: data.dotNumber || null, mcNumber: data.mcNumber || null, timeZone: data.timeZone }).where(eq(organizations.id, ctx.org.id)),
    );
    await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "organization.updated", "organization", ctx.org.id, data);
    revalidatePath(`/${slug}`, "layout");
    return { ok: "Saved." };
  } catch (e) {
    return { error: e instanceof z.ZodError ? e.issues[0]?.message ?? "Invalid input" : (e as Error).message };
  }
}

/** Owner only, never an operator under a grant, and only after typing the company name. Irreversible. */
export async function deleteOrgAction(slug: string, _: State, form: FormData): Promise<State> {
  try {
    const ctx = await requireOrg(slug);
    if (ctx.org.isDemo) return { error: "The demo account cannot be deleted." };
    if (ctx.viaOperatorGrant || !can.manageOrganization(ctx.role)) return { error: "Only an owner of the company can delete it." };
    if (String(form.get("confirm") ?? "").trim() !== ctx.org.name) return { error: "Type the company name exactly as shown to confirm." };
    await deleteOrganization(ctx.org.id, { userId: ctx.userId, viaOperatorGrant: false });
  } catch (e) {
    return { error: (e as Error).message };
  }
  redirect("/app");
}
