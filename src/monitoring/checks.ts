/**
 * Monitoring checks (PLAN.md section 12, M7). `gatherSnapshot` reads the system's state through the owner connection;
 * `evaluate` is a pure function from that snapshot to the problems that should be alerting, so the thresholds are
 * unit-tested directly. src/monitoring/alerts.ts turns the findings into alerts and notifications.
 *
 * The checks run inside the worker every five minutes, so they cannot report that the worker itself has stopped:
 * /api/health does that (it answers 503 when the worker's heartbeat is stale), and an external uptime monitor polls
 * it (docs/RUNBOOK.md).
 */
import { systemSql } from "@/db/system";
import { replyDueAt } from "@/lib/support-hours";
import { heartbeats, type Heartbeat } from "./heartbeat";

export type Severity = "critical" | "warning";
export type Finding = { key: string; severity: Severity; title: string; detail: string };

export type Snapshot = {
  now: Date;
  heartbeats: Record<string, Heartbeat>;
  /** Backups are expected when BACKUP_DIR is set (or a backup has ever run). */
  backupsExpected: boolean;
  /** pg-boss jobs that failed in the last hour, by queue. */
  failedJobs: Record<string, number>;
  /** Server errors in the last 15 minutes. */
  recentErrors: number;
  /** Customer connections (not the demo) in an error state. */
  failingIntegrations: number;
  /** Open support requests past their reply target. */
  overdueSupport: { id: string; subject: string }[];
};

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

export const THRESHOLDS = {
  workerStale: 20 * MIN, // the worker beats every 5 minutes
  backupStale: 26 * HOUR, // daily backup, with two hours' slack
  restoreCheckStale: 8 * DAY, // weekly restore check, with a day's slack
  errorsWarning: 10, // per 15 minutes
  errorsCritical: 50,
} as const;

const age = (now: Date, d: Date | null | undefined) => (d ? now.getTime() - d.getTime() : Infinity);
const hours = (ms: number) => (ms === Infinity ? "never" : `${Math.round(ms / HOUR)} hours ago`);

export function evaluate(s: Snapshot): Finding[] {
  const out: Finding[] = [];
  const hb = s.heartbeats;

  const worker = hb.worker;
  if (age(s.now, worker?.lastOkAt) > THRESHOLDS.workerStale) {
    out.push({ key: "worker.stale", severity: "critical", title: "The background worker has stopped", detail: `Last heartbeat: ${worker ? worker.lastOkAt?.toISOString() : "never"}. Syncs, insights, briefings and backups are not running. Restart it (npm run worker).` });
  }

  const backup = hb.backup;
  if (backup && !backup.ok) {
    out.push({ key: "backup.failed", severity: "critical", title: "The last database backup failed", detail: String(backup.details.error ?? "No error recorded.") });
  } else if (s.backupsExpected && age(s.now, backup?.lastOkAt) > THRESHOLDS.backupStale) {
    out.push({ key: "backup.stale", severity: "critical", title: "No database backup in the last 26 hours", detail: `Last successful backup: ${hours(age(s.now, backup?.lastOkAt))}.` });
  }

  const restore = hb.restore_check;
  if (restore && !restore.ok) {
    out.push({ key: "restore_check.failed", severity: "critical", title: "The backup restore check failed", detail: String(restore.details.error ?? "No error recorded.") });
  } else if (s.backupsExpected && age(s.now, restore?.lastOkAt) > THRESHOLDS.restoreCheckStale) {
    out.push({ key: "restore_check.stale", severity: "warning", title: "No successful restore check in the last 8 days", detail: `Last successful check: ${hours(age(s.now, restore?.lastOkAt))}.` });
  }

  const failed = Object.entries(s.failedJobs).filter(([, n]) => n > 0);
  if (failed.length) {
    out.push({ key: "jobs.failed", severity: "warning", title: "Background jobs failed in the last hour", detail: failed.map(([q, n]) => `${q}: ${n}`).join(", ") + ". See the worker log." });
  }

  if (s.recentErrors >= THRESHOLDS.errorsWarning) {
    out.push({ key: "errors.rate", severity: s.recentErrors >= THRESHOLDS.errorsCritical ? "critical" : "warning", title: "Server errors are spiking", detail: `${s.recentErrors} errors in the last 15 minutes (app_errors).` });
  }

  if (s.failingIntegrations > 0) {
    out.push({ key: "integrations.failing", severity: "warning", title: `${s.failingIntegrations} customer connection${s.failingIntegrations === 1 ? " is" : "s are"} failing`, detail: "See Integration health in the Operator Console." });
  }

  if (s.overdueSupport.length) {
    out.push({ key: "support.overdue", severity: "warning", title: `${s.overdueSupport.length} support request${s.overdueSupport.length === 1 ? " is" : "s are"} past the reply target`, detail: s.overdueSupport.slice(0, 5).map((r) => r.subject).join("; ") });
  }
  return out;
}

export async function gatherSnapshot(now = new Date()): Promise<Snapshot> {
  const hb = await heartbeats();
  // pg-boss keeps jobs in its own schema; the table may not exist before the worker first starts.
  const failed = await systemSql<{ name: string; n: number }[]>`
    select name, count(*)::int as n from pgboss.job where state = 'failed' and completed_on > now() - interval '1 hour' group by name`.catch(() => []);
  const [errs] = await systemSql<{ n: number }[]>`select count(*)::int as n from app_errors where at > now() - interval '15 minutes'`;
  const [integ] = await systemSql<{ n: number }[]>`
    select count(*)::int as n from integrations i join organizations o on o.id = i.org_id where i.status = 'error' and not o.is_demo`;
  const open = await systemSql<{ id: string; subject: string; priority: string; last_customer_at: Date }[]>`
    select id, subject, priority, last_customer_at from support_requests where status = 'open'`;
  return {
    now,
    heartbeats: hb,
    backupsExpected: Boolean(process.env.BACKUP_DIR) || Boolean(hb.backup),
    failedJobs: Object.fromEntries(failed.map((r) => [r.name, r.n])),
    recentErrors: errs?.n ?? 0,
    failingIntegrations: integ?.n ?? 0,
    overdueSupport: open.filter((r) => replyDueAt(new Date(r.last_customer_at), r.priority) < now).map((r) => ({ id: r.id, subject: r.subject })),
  };
}
