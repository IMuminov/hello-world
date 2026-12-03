/** Read models for Data → Connections and the Operator Console. Tenant reads run inside withOrg. */
import { desc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { integrationRuns, integrations, providers } from "@/db/schema";
import { inboundAddress } from "./file-drop";

export const METHOD_LABEL: Record<string, string> = { direct: "Direct connection", file_drop: "Email file drop", sheet: "Google Sheet", file: "File upload", aggregator: "Telematics aggregator", api: "API" };
export const CATEGORY_LABEL: Record<string, string> = { tms: "Dispatch / TMS", eld: "ELD and telematics", fuel: "Fuel cards", accounting: "Accounting", public: "Public data (included)" };

export async function listProviders(tx: Tx) {
  return tx.select().from(providers).orderBy(providers.category, providers.sortOrder, providers.name);
}

export async function listIntegrations(tx: Tx, providerKey?: string) {
  const rows = await tx.select({
    i: integrations, providerName: providers.name, category: providers.category,
    lastRun: sql<{ status: string; started_at: string; error: string | null } | null>`(select to_jsonb(r) from (select status, started_at, error from integration_runs r where r.integration_id = ${integrations.id} order by started_at desc limit 1) r)`,
  }).from(integrations).innerJoin(providers, eq(providers.key, integrations.providerKey))
    .where(providerKey ? eq(integrations.providerKey, providerKey) : undefined)
    .orderBy(sql`${integrations.status} = 'disconnected'`, desc(integrations.createdAt));
  return rows.map((r) => ({
    ...r.i, providerName: r.providerName, category: r.category, lastRun: r.lastRun,
    credentialsEncrypted: undefined, hasCredentials: Boolean(r.i.credentialsEncrypted),
    inboundAddress: r.i.inboundToken ? inboundAddress(r.i.inboundToken) : null,
  }));
}
export type IntegrationRow = Awaited<ReturnType<typeof listIntegrations>>[number];

export async function recentRuns(tx: Tx, integrationId: string, limit = 10) {
  return tx.select().from(integrationRuns).where(eq(integrationRuns.integrationId, integrationId)).orderBy(desc(integrationRuns.startedAt)).limit(limit);
}

/** Public data status: latest EIA week stored, and how many of the organisation's customers have FMCSA records. */
export async function publicDataStatus(tx: Tx) {
  const [r] = (await tx.execute(sql`
    select (select max(week)::text from diesel_prices where source = 'eia') as eia_week,
      (select count(*)::int from customers c where c.dot_number is not null or c.mc_number is not null) as customers_with_dot,
      (select count(*)::int from customers c where exists (select 1 from fmcsa_carriers f where f.dot_number = regexp_replace(c.dot_number, '\\D', '', 'g') or f.mc_number = regexp_replace(c.mc_number, '\\D', '', 'g'))) as customers_with_fmcsa`)) as unknown as { eia_week: string | null; customers_with_dot: number; customers_with_fmcsa: number }[];
  return { eiaWeek: r?.eia_week ?? null, customersWithDot: r?.customers_with_dot ?? 0, customersWithFmcsa: r?.customers_with_fmcsa ?? 0, eiaKey: Boolean(process.env.EIA_API_KEY), fmcsaKey: Boolean(process.env.FMCSA_WEB_KEY) };
}
