/**
 * Background worker (PLAN.md 11.1): `npm run worker`, a separate process from the web app, using pg-boss (a queue
 * inside Postgres). An hourly tick works out which organisations are due for the nightly insight run or the Monday
 * briefing in their own time zone (schedule.ts) and queues one job each. Queues are "exclusive" per organisation,
 * so a slow run is never queued twice.
 */
import "dotenv/config";
import { PgBoss } from "pg-boss";
import { briefingJob, dueOrganisations, insightsJob, QUEUES, type OrgJob } from "./handlers";

const url = process.env.DATABASE_URL_OWNER;
if (!url) throw new Error("DATABASE_URL_OWNER is not set");

const boss = new PgBoss({ connectionString: url, schema: "pgboss" });
boss.on("error", (e) => console.error("pg-boss error:", e));
await boss.start();

for (const name of [QUEUES.insights, QUEUES.briefing]) {
  await boss.createQueue(name, { policy: "exclusive", retryLimit: 2, retryDelay: 300, expireInSeconds: 1800 });
}
await boss.createQueue(QUEUES.tick, { policy: "exclusive" });

async function tick() {
  const orgs = await dueOrganisations();
  let n = 0;
  for (const o of orgs) {
    // A briefing run refreshes insights first, so an organisation due for both gets one job.
    if (o.due.briefing) { await boss.send(QUEUES.briefing, { orgId: o.id }, { singletonKey: o.id }); n++; }
    else if (o.due.insights) { await boss.send(QUEUES.insights, { orgId: o.id }, { singletonKey: o.id }); n++; }
  }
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
await boss.work(QUEUES.tick, async () => tick());
await boss.schedule(QUEUES.tick, "7 * * * *");
await tick();
console.info("Worker started: insights nightly from 03:00 and briefings Monday from 06:00, each organisation's local time.");

const stop = async () => { await boss.stop({ graceful: true }); process.exit(0); };
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
