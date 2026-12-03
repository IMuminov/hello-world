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
      id: organizations.id, name: organizations.name, plan: organizations.plan, pilotEndsAt: organizations.pilotEndsAt, createdAt: organizations.createdAt, subscriptionStatus: organizations.subscriptionStatus,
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
  // Integration health: every connection that is failing, has not synced for over 36 hours, or has a file waiting.
  const health = (await systemDb.execute(sql`
    select i.id, i.provider_key, i.method, i.status, i.last_sync_at, i.last_error, i.setup_by, o.name as org_name, o.slug,
      p.name as provider_name, r.status as run_status, r.started_at as run_at
    from integrations i
    join organizations o on o.id = i.org_id
    join providers p on p.key = i.provider_key
    left join lateral (select status, started_at from integration_runs r where r.integration_id = i.id order by started_at desc limit 1) r on true
    where i.status <> 'disconnected' and o.is_demo = false
    order by (i.status = 'error') desc, i.last_sync_at nulls first
    limit 200`)) as unknown as {
    id: string; provider_key: string; method: string; status: string; last_sync_at: string | null; last_error: string | null; setup_by: string;
    org_name: string; slug: string; provider_name: string; run_status: string | null; run_at: string | null;
  }[];
  const stale = (r: (typeof health)[number]) => (r.method === "direct" || r.method === "sheet") && (!r.last_sync_at || Date.now() - Date.parse(r.last_sync_at) > 36 * 3_600_000);
  const integrationHealth = health.map((r) => ({ ...r, attention: r.status === "error" || r.run_status === "partial" || stale(r) }));
  return { grants, orgs, requests, integrationHealth };
}
