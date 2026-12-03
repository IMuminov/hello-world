import "server-only";
import { and, count, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { integrationRequests, integrations, operatorGrants, organizations, importBatches } from "@/db/schema";
import { systemDb } from "@/db/system";

/** Operator console data (Deep Cluster staff only). Reads across organisations through the system connection. */
export async function operatorOverview() {
  const grants = await systemDb
    .select({ orgId: organizations.id, slug: organizations.slug, name: organizations.name, plan: organizations.plan, pilotEndsAt: organizations.pilotEndsAt, reason: operatorGrants.reason, expiresAt: operatorGrants.expiresAt })
    .from(operatorGrants)
    .innerJoin(organizations, eq(organizations.id, operatorGrants.orgId))
    .where(and(isNull(operatorGrants.revokedAt), gt(operatorGrants.expiresAt, new Date())))
    .orderBy(operatorGrants.expiresAt);
  const orgs = await systemDb
    .select({
      id: organizations.id, name: organizations.name, plan: organizations.plan, pilotEndsAt: organizations.pilotEndsAt, createdAt: organizations.createdAt,
      connections: sql<number>`(select count(*)::int from ${integrations} i where i.org_id = ${organizations.id} and i.status = 'active')`,
      lastImport: sql<string | null>`(select max(b.committed_at)::text from ${importBatches} b where b.org_id = ${organizations.id})`,
    })
    .from(organizations)
    .where(eq(organizations.isDemo, false))
    .orderBy(desc(organizations.createdAt))
    .limit(200);
  const requests = await systemDb
    .select({ systemName: integrationRequests.systemName, category: integrationRequests.category, n: count() })
    .from(integrationRequests)
    .groupBy(integrationRequests.systemName, integrationRequests.category)
    .orderBy(desc(count()))
    .limit(30);
  return { grants, orgs, requests };
}
