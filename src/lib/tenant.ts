import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { redirect, notFound } from "next/navigation";
import { cache } from "react";
import { withUser } from "@/db/client";
import { memberships, operatorGrants, organizations } from "@/db/schema";
import { systemDb } from "@/db/system";
import { getSession } from "./auth";
import { atLeast, type Role } from "./permissions";

export type OrgContext = {
  org: typeof organizations.$inferSelect;
  role: Role;
  userId: string;
  userName: string;
  /** True when a Deep Cluster operator is acting through a customer-granted operator grant. */
  viaOperatorGrant: boolean;
  isOperator: boolean;
};

export const requireUser = cache(async () => {
  const s = await getSession();
  if (!s) redirect("/sign-in");
  return { ...s.user, isOperator: Boolean((s.user as { isOperator?: boolean }).isOperator) };
});

export const listMyOrgs = cache(async (userId: string) => {
  return withUser(userId, (tx) =>
    tx
      .select({ id: organizations.id, slug: organizations.slug, name: organizations.name, isDemo: organizations.isDemo, role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .where(eq(memberships.userId, userId))
      .orderBy(organizations.isDemo, organizations.name),
  );
});

/** Organisations that granted operator access to Deep Cluster and whose grant is still active. */
export async function listOperatorOrgs() {
  return systemDb
    .selectDistinct({ id: organizations.id, slug: organizations.slug, name: organizations.name, expiresAt: operatorGrants.expiresAt })
    .from(operatorGrants)
    .innerJoin(organizations, eq(organizations.id, operatorGrants.orgId))
    .where(and(isNull(operatorGrants.revokedAt), gt(operatorGrants.expiresAt, new Date())));
}

export const requireOrg = cache(async (slug: string, min: Role = "viewer"): Promise<OrgContext> => {
  const u = await requireUser();
  const mine = await listMyOrgs(u.id);
  const m = mine.find((o) => o.slug === slug);
  let role: Role | null = m ? (m.role as Role) : null;
  let viaOperatorGrant = false;

  if (!role && u.isOperator) {
    const [grant] = await systemDb
      .select({ id: operatorGrants.id })
      .from(operatorGrants)
      .innerJoin(organizations, eq(organizations.id, operatorGrants.orgId))
      .where(and(eq(organizations.slug, slug), isNull(operatorGrants.revokedAt), gt(operatorGrants.expiresAt, new Date())))
      .limit(1);
    if (grant) {
      role = "admin";
      viaOperatorGrant = true;
    }
  }
  if (!role) notFound();
  if (!atLeast(role, min)) redirect(`/${slug}?denied=1`);

  const [org] = await systemDb.select().from(organizations).where(eq(organizations.slug, slug)).limit(1);
  if (!org) notFound();
  return { org, role, userId: u.id, userName: u.name, viaOperatorGrant, isOperator: u.isOperator };
});
