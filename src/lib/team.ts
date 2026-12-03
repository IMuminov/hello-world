import "server-only";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { auditLog, memberships, operatorGrants, user } from "@/db/schema";
import { systemDb } from "@/db/system";
import type { OrgContext } from "./tenant";

export async function listMembers(ctx: OrgContext) {
  return withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) =>
    tx
      .select({ userId: memberships.userId, role: memberships.role, name: user.name, email: user.email, since: memberships.createdAt })
      .from(memberships)
      .innerJoin(user, eq(user.id, memberships.userId))
      .where(eq(memberships.orgId, ctx.org.id))
      .orderBy(user.name),
  );
}

/** Users are looked up by email through the system connection (the app role cannot list all users). */
export async function findUserByEmail(email: string) {
  const [u] = await systemDb.select({ id: user.id, name: user.name }).from(user).where(eq(user.email, email.toLowerCase().trim())).limit(1);
  return u ?? null;
}

export async function listGrants(orgId: string) {
  return systemDb
    .select({ id: operatorGrants.id, reason: operatorGrants.reason, expiresAt: operatorGrants.expiresAt, revokedAt: operatorGrants.revokedAt, createdAt: operatorGrants.createdAt, grantedBy: user.name })
    .from(operatorGrants)
    .leftJoin(user, eq(user.id, operatorGrants.grantedBy))
    .where(eq(operatorGrants.orgId, orgId))
    .orderBy(desc(operatorGrants.createdAt));
}

export async function activeGrant(orgId: string) {
  const [g] = await systemDb
    .select({ id: operatorGrants.id, expiresAt: operatorGrants.expiresAt })
    .from(operatorGrants)
    .where(and(eq(operatorGrants.orgId, orgId), isNull(operatorGrants.revokedAt), gt(operatorGrants.expiresAt, new Date())))
    .limit(1);
  return g ?? null;
}

export async function operatorActivity(orgId: string, limit = 50) {
  return systemDb
    .select({ action: auditLog.action, entity: auditLog.entity, createdAt: auditLog.createdAt, name: user.name })
    .from(auditLog)
    .leftJoin(user, eq(user.id, auditLog.userId))
    .where(and(eq(auditLog.orgId, orgId), eq(auditLog.actorType, "operator")))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
}

export async function recentAudit(orgId: string, limit = 100) {
  return systemDb
    .select({ action: auditLog.action, entity: auditLog.entity, actorType: auditLog.actorType, createdAt: auditLog.createdAt, name: user.name, details: auditLog.details })
    .from(auditLog)
    .leftJoin(user, eq(user.id, auditLog.userId))
    .where(eq(auditLog.orgId, orgId))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit);
}

export async function grantOperatorAccess(ctx: OrgContext, days: number, reason: string) {
  await systemDb.insert(operatorGrants).values({ orgId: ctx.org.id, grantedBy: ctx.userId, reason, expiresAt: new Date(Date.now() + days * 86_400_000) });
}

export async function revokeOperatorAccess(ctx: OrgContext) {
  await systemDb.update(operatorGrants).set({ revokedAt: new Date() }).where(and(eq(operatorGrants.orgId, ctx.org.id), isNull(operatorGrants.revokedAt)));
}

export async function addMember(ctx: OrgContext, userId: string, role: "admin" | "member" | "viewer") {
  await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => tx.insert(memberships).values({ orgId: ctx.org.id, userId, role }).onConflictDoUpdate({ target: [memberships.orgId, memberships.userId], set: { role } }));
}

export async function setMemberRole(ctx: OrgContext, userId: string, role: "owner" | "admin" | "member" | "viewer") {
  await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => tx.update(memberships).set({ role }).where(and(eq(memberships.orgId, ctx.org.id), eq(memberships.userId, userId))));
}

export async function removeMember(ctx: OrgContext, userId: string) {
  await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => tx.delete(memberships).where(and(eq(memberships.orgId, ctx.org.id), eq(memberships.userId, userId))));
}
