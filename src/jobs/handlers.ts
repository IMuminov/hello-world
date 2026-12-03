/**
 * Job handlers. Each runs one organisation's work inside withOrg(), so row-level security applies as it does in the
 * web app; the system connection is used only to look the organisation up and, in the tick, to list organisations.
 */
import { eq } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { organizations } from "@/db/schema";
import { systemDb, systemSql } from "@/db/system";
import { generateBriefing } from "@/ai/briefing";
import { emailBriefing } from "@/ai/briefing-delivery";
import { runInsights } from "@/insights/engine";
import { refreshEiaDiesel } from "@/integrations/public/eia";
import { refreshFmcsa } from "@/integrations/public/fmcsa";
import { syncIntegration } from "@/integrations/run";
import { accessOf, canWrite } from "@/billing/plans";
import { sendPilotReminders } from "@/billing/service";
import { dueJobs } from "./schedule";

export const QUEUES = {
  insights: "insights-run", briefing: "briefing-weekly", tick: "scheduler-tick", sync: "integration-sync", reference: "reference-refresh", billing: "billing-daily",
  monitor: "system-monitor", backup: "backup-daily", restoreCheck: "restore-check-weekly",
} as const;
export type OrgJob = { orgId: string };
export type SyncJob = { integrationId: string };

/** One integration's daily sync (src/integrations/run.ts). */
export async function syncJob({ integrationId }: SyncJob) {
  const r = await syncIntegration(integrationId, { trigger: "schedule" });
  return { status: r.status, error: r.error };
}

/** Pilot reminders and read-only notices (src/billing/service.ts); each is sent once. */
export async function billingJob() {
  return sendPilotReminders();
}

/** Public reference data: EIA weekly diesel prices and FMCSA carrier records. Each is skipped without its key. */
export async function referenceJob() {
  const eia = await refreshEiaDiesel().catch((e: Error) => ({ error: e.message }));
  const fmcsa = await refreshFmcsa().catch((e: Error) => ({ error: e.message }));
  return { eia, fmcsa };
}

async function getOrg(orgId: string) {
  const [org] = await systemDb.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!org) throw new Error(`Organisation ${orgId} not found`);
  return org;
}

export async function insightsJob({ orgId }: OrgJob) {
  const org = await getOrg(orgId);
  if (!canWrite(accessOf(org))) return { skipped: "read-only" };
  const r = await withOrg({ orgId }, (tx) => runInsights(tx, orgId, { trigger: "schedule" }));
  return { found: r.found, created: r.created, resolved: r.resolved, errors: r.errors.length };
}

/** Refresh insights, write the briefing and email it (the demo organisation's briefings are not emailed). */
export async function briefingJob({ orgId }: OrgJob) {
  const org = await getOrg(orgId);
  if (!canWrite(accessOf(org))) return { skipped: "read-only" };
  return withOrg({ orgId }, async (tx) => {
    await runInsights(tx, orgId, { trigger: "schedule" });
    const b = await generateBriefing(tx, orgId, org.name);
    if (!b) return { briefing: null };
    const email = org.isDemo ? { sent: 0, failed: 0, skipped: true } : await emailBriefing(tx, b, org.slug);
    return { briefing: b.id, generator: b.generator, ...email };
  });
}

/** Which organisations have work due now. */
export async function dueOrganisations(now = new Date()) {
  const rows = await systemSql<{ id: string; time_zone: string; data_through: string | null; last_run_ms: number | null; weeks: string[] | null }[]>`
    select o.id, o.time_zone,
      (select max(f.delivery_date)::text from fact_load f where f.org_id = o.id) as data_through,
      (select (extract(epoch from max(r.created_at)) * 1000)::float8 from insight_runs r where r.org_id = o.id and r.trigger in ('schedule', 'manual')) as last_run_ms,
      (select array_agg(b.period_end::text) from briefings b where b.org_id = o.id and b.period_end > now() - interval '60 days') as weeks
    from organizations o`;
  return rows.map((r) => ({ id: r.id, due: dueJobs(now, { timeZone: r.time_zone, dataThrough: r.data_through, lastInsightRunAt: r.last_run_ms == null ? null : new Date(Number(r.last_run_ms)), briefedWeeks: new Set(r.weeks ?? []) }) }));
}
