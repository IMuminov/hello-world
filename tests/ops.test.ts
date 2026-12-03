/**
 * M7 (part 2): in-app support, monitoring and alerts, backups with a tested restore.
 *
 * - Support: a request reaches the support inbox; customers see their own requests (admins see all); the database
 *   refuses staff messages and self-granted priority from the app role; staff replies are emailed; reply targets
 *   follow business hours.
 * - Monitoring: the checks' thresholds; alerts open once, repeat on schedule, escalate and resolve; /api/health.
 * - Backups: a dump of the test database restores into a scratch database with every row count, row-level security
 *   and tenant isolation intact; a tampered file fails the check and the failure is alerted.
 */
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { auditLog, memberships, organizations, supportMessages, supportRequests } from "@/db/schema";
import { systemDb, systemSql } from "@/db/system";
import { createSupportRequest, customerReply, customerResolve, getSupportRequest, listSupportRequests, staffReply, supportQueue } from "@/lib/support";
import { replyDueAt } from "@/lib/support-hours";
import type { Email } from "@/lib/email";
import { evaluate, gatherSnapshot, THRESHOLDS, type Snapshot } from "@/monitoring/checks";
import { reconcile, runMonitoring, type Notice } from "@/monitoring/alerts";
import { recordError } from "@/monitoring/errors";
import { beat, heartbeats } from "@/monitoring/heartbeat";
import { GET as healthRoute } from "@/app/api/health/route";
import { listBackups, runBackup, runRestoreCheck } from "@/ops/backup";
import { testUrl } from "./global-setup";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

async function newOrg(name: string, plan = "pilot") {
  const [o] = await systemDb.insert(organizations).values({ name, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}-${Math.round(Math.random() * 1e6)}`, plan }).returning();
  return o!;
}
async function newUser(tag: string, orgId: string, role: "owner" | "admin" | "member" | "viewer") {
  const id = `u-${tag}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  await systemSql`insert into "user" (id, name, email) values (${id}, ${tag}, ${`${id}@example.com`})`;
  await systemDb.insert(memberships).values({ orgId, userId: id, role });
  return id;
}
const mailbox = () => {
  const sent: Email[] = [];
  return { sent, mailer: async (e: Email) => { sent.push(e); return { ok: true }; } };
};

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("support", () => {
  let org: Awaited<ReturnType<typeof newOrg>>, owner: string, viewer: string, other: Awaited<ReturnType<typeof newOrg>>;
  beforeAll(async () => {
    org = await newOrg("Support Carrier", "starter");
    owner = await newUser("owner", org.id, "owner");
    viewer = await newUser("viewer", org.id, "viewer");
    other = await newOrg("Other Carrier", "scale");
  });
  const ctx = (userId: string, name = "Pat") => ({ orgId: org.id, userId, userName: name, viaOperatorGrant: false });

  it("a request is stored with its first message, audited and sent to the support inbox", async () => {
    const box = mailbox();
    const r = await createSupportRequest(ctx(viewer, "Val"), { subject: "Fuel units do not match", category: "data", body: "Our fuel card shows unit 0101 but the truck is 101.", pageUrl: "/x/data/health?tab=1" }, box.mailer);
    expect(r).toMatchObject({ status: "open", priority: "normal", pageUrl: "/x/data/health?tab=1" });
    expect(box.sent).toHaveLength(1);
    expect(box.sent[0]!.subject).toContain("Fuel units do not match");
    expect(box.sent[0]!.text).toContain("Support Carrier");
    expect(box.sent[0]!.text).toContain(`/operator/support/${r.id}`);
    const [a] = await systemDb.select().from(auditLog).where(eq(auditLog.entityId, r.id));
    expect(a!.action).toBe("support.requested");
  });

  it("keeps only in-app paths, never another site's address", async () => {
    const r = await createSupportRequest(ctx(viewer), { subject: "Link test", category: "other", body: "Checking the page address.", pageUrl: "https://evil.example/phish" }, mailbox().mailer);
    expect(r.pageUrl).toBeNull();
  });

  it("viewers see their own requests; owners and admins see the organisation's", async () => {
    await createSupportRequest(ctx(owner, "Olu"), { subject: "Billing question", category: "billing", body: "Can we pay yearly by invoice?" }, mailbox().mailer);
    const mine = await withOrg({ orgId: org.id, userId: viewer }, (tx) => listSupportRequests(tx, { userId: viewer, all: false }));
    const all = await withOrg({ orgId: org.id, userId: owner }, (tx) => listSupportRequests(tx, { userId: owner, all: true }));
    expect(mine.map((r) => r.subject).sort()).toEqual(["Fuel units do not match", "Link test"]);
    expect(all).toHaveLength(3);
    const ownersRequest = all.find((r) => r.subject === "Billing question")!;
    expect(await withOrg({ orgId: org.id, userId: viewer }, (tx) => getSupportRequest(tx, ownersRequest.id, { userId: viewer, all: false }))).toBeNull();
    // Another organisation sees none of them, even asking for all.
    expect(await withOrg({ orgId: other.id }, (tx) => listSupportRequests(tx, { userId: owner, all: true }))).toHaveLength(0);
  });

  it("the database refuses staff messages, 'answered' and priority from the app role", async () => {
    const [r] = await withOrg({ orgId: org.id }, (tx) => tx.select().from(supportRequests).limit(1));
    await expect(withOrg({ orgId: org.id }, (tx) => tx.insert(supportMessages).values({ orgId: org.id, requestId: r!.id, authorType: "staff", body: "Fake staff reply" }))).rejects.toThrow();
    await expect(withOrg({ orgId: org.id }, (tx) => tx.update(supportRequests).set({ status: "answered" }).where(eq(supportRequests.id, r!.id)))).rejects.toThrow();
    await expect(withOrg({ orgId: org.id }, (tx) => tx.insert(supportRequests).values({ orgId: org.id, userId: owner, subject: "Me first", priority: "priority" }))).rejects.toThrow();
    await expect(withOrg({ orgId: org.id }, (tx) => tx.update(supportRequests).set({ priority: "priority" }).where(eq(supportRequests.id, r!.id)))).rejects.toThrow();
    await expect(withOrg({ orgId: org.id }, (tx) => tx.delete(supportRequests))).rejects.toThrow();
  });

  it("Scale customers get priority support, and the database allows it for them", async () => {
    const u = await newUser("scale", other.id, "owner");
    const r = await createSupportRequest({ orgId: other.id, userId: u, userName: "Sam", viaOperatorGrant: false }, { subject: "Urgent", category: "bug", body: "The briefing page shows an error." }, mailbox().mailer);
    expect(r.priority).toBe("priority");
  });

  it("staff reply, customer follow-up and resolution, with emails both ways", async () => {
    const [r] = await withOrg({ orgId: org.id }, (tx) => tx.select().from(supportRequests).where(eq(supportRequests.subject, "Fuel units do not match")));
    const toCustomer = mailbox();
    expect(await staffReply(r!.id, { userId: "op", name: "Dana" }, "Link the unit on Data Health; it will be remembered.", {}, toCustomer.mailer)).toEqual({ emailed: true });
    expect(toCustomer.sent[0]!.to).toMatch(/^u-viewer-.*@example\.com$/);
    expect(toCustomer.sent[0]!.text).toContain(`/${org.slug}/support/${r!.id}`);
    let q = (await supportQueue()).find((x) => x.id === r!.id)!;
    expect(q.status).toBe("answered");
    expect(q.dueAt).toBeNull();

    const inbox = mailbox();
    await customerReply(ctx(viewer), r!.id, "Done, thanks. One more unit is wrong.", { all: false }, inbox.mailer);
    expect(inbox.sent[0]!.subject).toMatch(/^Re: /);
    q = (await supportQueue()).find((x) => x.id === r!.id)!;
    expect(q.status).toBe("open");
    expect(q.dueAt).not.toBeNull();

    await customerResolve(ctx(viewer), r!.id, { all: false });
    const done = await withOrg({ orgId: org.id }, (tx) => getSupportRequest(tx, r!.id, { userId: viewer, all: false }));
    expect(done!.status).toBe("resolved");
    expect(done!.messages.map((m) => m.authorType)).toEqual(["customer", "staff", "customer"]);
    expect(done!.messages[1]!.authorName).toBe("Dana (Deep Cluster)");
  });

  it("reply targets count business hours in Central time", () => {
    // Monday 2026-12-07 10:00 Central = 16:00 UTC: one business day (11 h) later is Tuesday 10:00 Central.
    expect(replyDueAt(new Date("2026-12-07T16:00:00Z"), "normal").toISOString()).toBe("2026-12-08T16:00:00.000Z");
    // Priority: four business hours, so 14:00 Central the same day.
    expect(replyDueAt(new Date("2026-12-07T16:00:00Z"), "priority").toISOString()).toBe("2026-12-07T20:00:00.000Z");
    // Friday 17:00 Central: one hour Friday, the rest on Monday from 07:00, so Monday 17:00 Central.
    expect(replyDueAt(new Date("2026-12-11T23:00:00Z"), "normal").toISOString()).toBe("2026-12-14T23:00:00.000Z");
    // Saturday: the clock starts Monday 07:00 Central; four hours later is 11:00 Central.
    expect(replyDueAt(new Date("2026-12-12T18:00:00Z"), "priority").toISOString()).toBe("2026-12-14T17:00:00.000Z");
  });
});

describe("monitoring checks", () => {
  const now = new Date("2026-12-03T15:00:00Z");
  const hb = (name: string, agoMs: number, ok = true, details: Record<string, unknown> = {}) =>
    ({ name, lastRunAt: new Date(now.getTime() - agoMs), lastOkAt: ok ? new Date(now.getTime() - agoMs) : new Date(now.getTime() - 3 * DAY), ok, details });
  const healthy: Snapshot = {
    now, backupsExpected: true, failedJobs: {}, recentErrors: 0, failingIntegrations: 0, overdueSupport: [],
    heartbeats: { worker: hb("worker", 3 * MIN), backup: hb("backup", 6 * HOUR), restore_check: hb("restore_check", 3 * DAY) },
  };
  const keys = (s: Partial<Snapshot>) => evaluate({ ...healthy, ...s }).map((f) => `${f.severity}:${f.key}`);

  it("a healthy system raises nothing", () => {
    expect(keys({})).toEqual([]);
  });

  it("flags a stopped worker, missing or failed backups and restore checks", () => {
    expect(keys({ heartbeats: { ...healthy.heartbeats, worker: hb("worker", THRESHOLDS.workerStale + MIN) } })).toEqual(["critical:worker.stale"]);
    expect(keys({ heartbeats: { ...healthy.heartbeats, backup: hb("backup", 27 * HOUR) } })).toEqual(["critical:backup.stale"]);
    expect(keys({ heartbeats: { ...healthy.heartbeats, backup: hb("backup", HOUR, false, { error: "pg_dump: connection refused" }) } })).toEqual(["critical:backup.failed"]);
    expect(keys({ heartbeats: { ...healthy.heartbeats, restore_check: hb("restore_check", 9 * DAY) } })).toEqual(["warning:restore_check.stale"]);
    expect(keys({ heartbeats: { ...healthy.heartbeats, restore_check: hb("restore_check", HOUR, false) } })).toEqual(["critical:restore_check.failed"]);
    // Without BACKUP_DIR and with no backup ever taken, missing backups are not alerted (development).
    expect(keys({ backupsExpected: false, heartbeats: { worker: healthy.heartbeats.worker! } })).toEqual([]);
  });

  it("flags failed jobs, error spikes, failing connections and overdue support", () => {
    expect(keys({ failedJobs: { "integration-sync": 2, "insights-run": 0 } })).toEqual(["warning:jobs.failed"]);
    expect(keys({ recentErrors: 9 })).toEqual([]);
    expect(keys({ recentErrors: 10 })).toEqual(["warning:errors.rate"]);
    expect(keys({ recentErrors: 50 })).toEqual(["critical:errors.rate"]);
    expect(keys({ failingIntegrations: 1, overdueSupport: [{ id: "x", subject: "Help" }] })).toEqual(["warning:integrations.failing", "warning:support.overdue"]);
  });

  it("gathers a snapshot from the database", async () => {
    await recordError({ source: "worker", kind: "test", message: "boom" });
    const s = await gatherSnapshot();
    expect(s.recentErrors).toBeGreaterThanOrEqual(1);
    expect(s.failedJobs).toEqual(expect.any(Object));
  });
});

describe("alerts", () => {
  const sent: Notice[][] = [];
  const notify = async (n: Notice[]) => { sent.push(n); };
  const f = (key: string, severity: "critical" | "warning" = "warning") => ({ key, severity, title: `Problem ${key}`, detail: "details" });
  const t0 = new Date("2026-12-03T00:00:00Z");
  const at = (h: number) => new Date(t0.getTime() + h * HOUR);

  beforeAll(async () => { await systemSql`delete from system_alerts`; });

  it("opens once, repeats on schedule, escalates at once and resolves", async () => {
    expect((await reconcile([f("a.test")], notify, at(0))).map((n) => n.kind)).toEqual(["opened"]);
    expect(await reconcile([f("a.test")], notify, at(1))).toEqual([]); // still open, too soon to repeat
    expect((await reconcile([f("a.test")], notify, at(24))).map((n) => n.kind)).toEqual(["repeat"]); // warnings repeat daily
    expect((await reconcile([f("a.test", "critical")], notify, at(25))).map((n) => n.kind)).toEqual(["opened"]); // escalated
    expect(await reconcile([f("a.test", "critical")], notify, at(30))).toEqual([]);
    expect((await reconcile([f("a.test", "critical")], notify, at(31))).map((n) => n.kind)).toEqual(["repeat"]); // critical every 6 h
    const open = await systemSql`select * from system_alerts where key = 'a.test' and resolved_at is null`;
    expect(open).toHaveLength(1);
    expect((await reconcile([], notify, at(32))).map((n) => `${n.kind}:${n.finding.key}`)).toEqual(["resolved:a.test"]);
    expect(await systemSql`select * from system_alerts where key = 'a.test' and resolved_at is null`).toHaveLength(0);
    // It can come back as a new alert later.
    expect((await reconcile([f("a.test")], notify, at(40))).map((n) => n.kind)).toEqual(["opened"]);
    await reconcile([], notify, at(41));
  });

  it("a monitoring run records its heartbeat and alerts on a stopped worker", async () => {
    await systemSql`delete from system_heartbeats`;
    const notices: Notice[] = [];
    const r = await runMonitoring({ notify: async (n) => { notices.push(...n); } });
    expect(r.findings.map((x) => x.key)).toContain("worker.stale");
    expect(notices.find((n) => n.finding.key === "worker.stale")?.kind).toBe("opened");
    expect((await heartbeats()).monitor?.ok).toBe(true);
    await beat("worker", true);
    const r2 = await runMonitoring({ notify: async (n) => { notices.push(...n); } });
    expect(r2.findings.map((x) => x.key)).not.toContain("worker.stale");
    expect(notices.find((n) => n.kind === "resolved" && n.finding.key === "worker.stale")).toBeTruthy();
  });

  it("/api/health answers 200 when healthy and 503 when the worker is stale or a critical alert is open", async () => {
    await systemSql`delete from system_alerts`;
    await beat("worker", true);
    let res = await healthRoute(new Request("http://x/api/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", checks: { database: "ok", worker: "ok", criticalAlerts: 0 } });
    await systemSql`update system_heartbeats set last_ok_at = now() - interval '1 hour' where name = 'worker'`;
    res = await healthRoute(new Request("http://x/api/health"));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "degraded", checks: { worker: "stale" } });
    expect((await healthRoute(new Request("http://x/api/health?live"))).status).toBe(200);
    await beat("worker", true);
  });
});

describe("backups", () => {
  let dir: string;
  const adminUrl = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "dc-backup-"));
    // Some tenant data with RLS, so the restore check's isolation test is meaningful.
    const o = await newOrg("Backup Carrier");
    await withOrg({ orgId: o.id }, (tx) => tx.execute(sql`insert into loads (org_id, reference, external_id) values (${o.id}, 'B1', 'B1'), (${o.id}, 'B2', 'B2')`));
  });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });

  it("backs up with a manifest whose row counts match the database", async () => {
    const b = await runBackup({ dir, url: testUrl("owner") });
    expect(b.manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(b.manifest.bytes).toBeGreaterThan(1000);
    const [row] = await systemSql<{ n: number }[]>`select count(*)::int as n from loads`;
    expect(b.manifest.tables["public.loads"]).toBe(row!.n);
    expect(Object.keys(b.manifest.tables).length).toBeGreaterThan(40);
    expect((await heartbeats()).backup).toMatchObject({ ok: true });
    expect((await listBackups(dir))[0]!.file).toBe(path.basename(b.file));
  });

  it("restores into a scratch database with every row, row-level security and isolation intact", async () => {
    const r = await runRestoreCheck({ dir, url: testUrl("owner"), adminUrl, appUrl: testUrl("app"), scratchDb: "deepcluster_test_restore" });
    expect(r.error).toBeUndefined();
    expect(r).toMatchObject({ ok: true, mismatches: [] });
    expect(r.rows).toBeGreaterThan(0);
    expect(r.rlsTables).toBeGreaterThan(30);
    expect((await heartbeats()).restore_check).toMatchObject({ ok: true });
    const [gone] = await systemSql`select count(*)::int as n from pg_database where datname = 'deepcluster_test_restore'`;
    expect(gone!.n).toBe(0);
  });

  it("a tampered backup fails the check, and the failure raises a critical alert", async () => {
    const newest = path.join(dir, (await listBackups(dir))[0]!.file);
    const bytes = await readFile(newest);
    bytes[bytes.length - 10] = bytes[bytes.length - 10]! ^ 0xff;
    await writeFile(newest, bytes);
    const r = await runRestoreCheck({ dir, url: testUrl("owner"), adminUrl, scratchDb: "deepcluster_test_restore" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Checksum mismatch/);
    const s = await gatherSnapshot();
    expect(evaluate(s).map((f) => f.key)).toContain("restore_check.failed");
  });

  it("a failed backup is recorded and leaves no partial file", async () => {
    await expect(runBackup({ dir, url: testUrl("owner").replace("owner_password", "wrong") })).rejects.toThrow();
    expect((await heartbeats()).backup).toMatchObject({ ok: false });
    expect(evaluate(await gatherSnapshot()).map((f) => f.key)).toContain("backup.failed");
    expect((await listBackups(dir))).toHaveLength(1);
  });

  it("keeps the newest three and removes copies past the retention period", async () => {
    const old = new Date(Date.now() - 60 * DAY);
    for (let i = 0; i < 3; i++) await runBackup({ dir, url: testUrl("owner"), now: new Date(old.getTime() + i * DAY) });
    const before = await listBackups(dir);
    expect(before).toHaveLength(4);
    const b = await runBackup({ dir, url: testUrl("owner") });
    expect(b.removed).toHaveLength(2);
    expect(await listBackups(dir)).toHaveLength(3);
  });
});
