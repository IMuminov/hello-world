/**
 * Background worker (PLAN.md 11.1): `npm run worker`, a separate process from the web app, using pg-boss (a queue
 * inside Postgres). An hourly tick works out which organisations are due for the nightly insight run or the Monday
 * briefing in their own time zone (schedule.ts) and queues one job each. Queues are "exclusive" per organisation,
 * so a slow run is never queued twice. The same tick queues each integration's daily sync, and a daily job refreshes
 * public reference data (EIA diesel prices, FMCSA carriers).
 *
 * Operations (M7): every five minutes the worker records its heartbeat and runs the monitoring checks, which raise
 * alerts (src/monitoring/). With BACKUP_DIR set it backs the database up daily and restores the newest backup into a
 * scratch database weekly to prove it works (src/ops/backup.ts). A job that throws is recorded in app_errors.
 */
import "dotenv/config";
import { PgBoss } from "pg-boss";
import { dueIntegrations } from "@/integrations/run";
import { billingJob, briefingJob, dueOrganisations, insightsJob, QUEUES, referenceJob, syncJob, type OrgJob, type SyncJob } from "./handlers";
import { runMonitoring } from "@/monitoring/alerts";
import { errorMessage, recordError } from "@/monitoring/errors";
import { beat } from "@/monitoring/heartbeat";
import { runBackup, runRestoreCheck } from "@/ops/backup";

const url = process.env.DATABASE_URL_OWNER;
if (!url) throw new Error("DATABASE_URL_OWNER is not set");

const STARTED = new Date().toISOString();
const boss = new PgBoss({ connectionString: url, schema: "pgboss" });
boss.on("error", (e) => console.error("pg-boss error:", e));
await boss.start();

for (const name of [QUEUES.insights, QUEUES.briefing]) {
  await boss.createQueue(name, { policy: "exclusive", retryLimit: 2, retryDelay: 300, expireInSeconds: 1800 });
}
await boss.createQueue(QUEUES.sync, { policy: "exclusive", retryLimit: 1, retryDelay: 900, expireInSeconds: 3600 });
await boss.createQueue(QUEUES.reference, { policy: "exclusive", expireInSeconds: 3600 });
await boss.createQueue(QUEUES.billing, { policy: "exclusive", expireInSeconds: 1800 });
await boss.createQueue(QUEUES.tick, { policy: "exclusive" });
await boss.createQueue(QUEUES.monitor, { policy: "exclusive", expireInSeconds: 240 });
await boss.createQueue(QUEUES.backup, { policy: "exclusive", retryLimit: 2, retryDelay: 1800, expireInSeconds: 7200 });
await boss.createQueue(QUEUES.restoreCheck, { policy: "exclusive", retryLimit: 1, retryDelay: 3600, expireInSeconds: 7200 });

/** Run a job's handler, recording a failure in app_errors (it still fails, so pg-boss retries it). */
async function guarded<T>(queue: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    await recordError({ source: "worker", kind: queue, message: errorMessage(e) });
    throw e;
  }
}

async function tick() {
  const orgs = await dueOrganisations();
  let n = 0;
  for (const o of orgs) {
    // A briefing run refreshes insights first, so an organisation due for both gets one job.
    if (o.due.briefing) { await boss.send(QUEUES.briefing, { orgId: o.id }, { singletonKey: o.id }); n++; }
    else if (o.due.insights) { await boss.send(QUEUES.insights, { orgId: o.id }, { singletonKey: o.id }); n++; }
  }
  // Daily integration syncs from 01:00 local time, so the 03:00 insight run sees the new day.
  for (const id of await dueIntegrations()) { await boss.send(QUEUES.sync, { integrationId: id }, { singletonKey: id }); n++; }
  if (n) console.info(`tick: queued ${n} job(s)`);
}

await boss.work<OrgJob>(QUEUES.insights, async ([job]) => {
  const r = await guarded(QUEUES.insights, () => insightsJob(job!.data));
  console.info(`insights ${job!.data.orgId}: ${JSON.stringify(r)}`);
  return r;
});
await boss.work<OrgJob>(QUEUES.briefing, async ([job]) => {
  const r = await guarded(QUEUES.briefing, () => briefingJob(job!.data));
  console.info(`briefing ${job!.data.orgId}: ${JSON.stringify(r)}`);
  return r;
});
await boss.work<SyncJob>(QUEUES.sync, async ([job]) => {
  const r = await guarded(QUEUES.sync, () => syncJob(job!.data));
  console.info(`sync ${job!.data.integrationId}: ${JSON.stringify(r)}`);
  return r;
});
await boss.work(QUEUES.reference, async () => {
  const r = await guarded(QUEUES.reference, () => referenceJob());
  console.info(`reference data: ${JSON.stringify(r)}`);
  return r;
});
await boss.work(QUEUES.billing, async () => {
  const r = await guarded(QUEUES.billing, () => billingJob());
  console.info(`billing reminders: ${JSON.stringify(r)}`);
  return r;
});
await boss.work(QUEUES.tick, async () => guarded(QUEUES.tick, () => tick()));
await boss.work(QUEUES.monitor, async () => {
  await beat("worker", true, { pid: process.pid, startedAt: STARTED });
  const r = await guarded(QUEUES.monitor, () => runMonitoring());
  if (r.notices.length) console.info(`monitoring: ${r.notices.map((n) => `${n.kind} ${n.finding.key}`).join(", ")}`);
});
await boss.work(QUEUES.backup, async () => {
  const r = await guarded(QUEUES.backup, () => runBackup());
  console.info(`backup: ${r.manifest.file} ${(r.manifest.bytes / 1e6).toFixed(1)} MB in ${r.ms} ms${r.uploaded ? ", uploaded" : ""}`);
});
await boss.work(QUEUES.restoreCheck, async () => {
  const r = await runRestoreCheck();
  console.info(`restore check: ${r.ok ? "passed" : `FAILED: ${r.error}`}`);
  if (!r.ok) await recordError({ source: "worker", kind: QUEUES.restoreCheck, message: r.error ?? "failed" });
});
// Pilot reminders once a day, mid-morning across US time zones.
await boss.schedule(QUEUES.billing, "17 15 * * *");
// EIA publishes diesel prices on Monday afternoons (Eastern); refresh daily at 20:13 UTC, which also catches holiday delays.
await boss.schedule(QUEUES.reference, "13 20 * * *");
await boss.schedule(QUEUES.tick, "7 * * * *");
await boss.schedule(QUEUES.monitor, "*/5 * * * *");
if (process.env.BACKUP_DIR) {
  // Daily at 09:23 UTC (3–4 am in US Central), after the night's syncs and before the 03:00-local insight runs in the
  // western time zones finish; the restore check on Sundays at 10:41 UTC.
  await boss.schedule(QUEUES.backup, "23 9 * * *");
  await boss.schedule(QUEUES.restoreCheck, "41 10 * * 0");
} else {
  await boss.unschedule(QUEUES.backup).catch(() => {});
  await boss.unschedule(QUEUES.restoreCheck).catch(() => {});
  console.warn("BACKUP_DIR is not set: the worker is not taking database backups (see docs/RUNBOOK.md).");
}
await tick();
await beat("worker", true, { pid: process.pid, startedAt: STARTED });
console.info("Worker started: integration syncs from 01:00, insights nightly from 03:00 and briefings Monday from 06:00, each organisation's local time; reference data daily.");

const stop = async () => { await boss.stop({ graceful: true }); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
