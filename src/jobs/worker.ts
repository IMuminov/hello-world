/**
 * Background worker (PLAN.md 11.1): `npm run worker`, a separate process from the web app, using pg-boss (a queue
 * inside Postgres). An hourly tick works out which organisations are due for the nightly insight run or the Monday
 * briefing in their own time zone (schedule.ts) and queues one job each. Queues are "exclusive" per organisation,
 * so a slow run is never queued twice. The same tick queues each integration's daily sync, and a daily job refreshes
 * public reference data (EIA diesel prices, FMCSA carriers).
 */
import "dotenv/config";
import { PgBoss } from "pg-boss";
import { dueIntegrations } from "@/integrations/run";
import { billingJob, briefingJob, dueOrganisations, insightsJob, QUEUES, referenceJob, syncJob, type OrgJob, type SyncJob } from "./handlers";

const url = process.env.DATABASE_URL_OWNER;
if (!url) throw new Error("DATABASE_URL_OWNER is not set");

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
  const r = await insightsJob(job!.data);
  console.info(`insights ${job!.data.orgId}: ${JSON.stringify(r)}`);
  return r;
});
await boss.work<OrgJob>(QUEUES.briefing, async ([job]) => {
  const r = await briefingJob(job!.data);
  console.info(`briefing ${job!.data.orgId}: ${JSON.stringify(r)}`);
  return r;
});
await boss.work<SyncJob>(QUEUES.sync, async ([job]) => {
  const r = await syncJob(job!.data);
  console.info(`sync ${job!.data.integrationId}: ${JSON.stringify(r)}`);
  return r;
});
await boss.work(QUEUES.reference, async () => {
  const r = await referenceJob();
  console.info(`reference data: ${JSON.stringify(r)}`);
  return r;
});
await boss.work(QUEUES.billing, async () => {
  const r = await billingJob();
  console.info(`billing reminders: ${JSON.stringify(r)}`);
  return r;
});
await boss.work(QUEUES.tick, async () => tick());
// Pilot reminders once a day, mid-morning across US time zones.
await boss.schedule(QUEUES.billing, "17 15 * * *");
// EIA publishes diesel prices on Monday afternoons (Eastern); refresh daily at 20:13 UTC, which also catches holiday delays.
await boss.schedule(QUEUES.reference, "13 20 * * *");
await boss.schedule(QUEUES.tick, "7 * * * *");
await tick();
console.info("Worker started: integration syncs from 01:00, insights nightly from 03:00 and briefings Monday from 06:00, each organisation's local time; reference data daily.");

const stop = async () => { await boss.stop({ graceful: true }); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
