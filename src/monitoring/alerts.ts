/**
 * Alerts (M7): turns the monitoring findings into rows in system_alerts and notifications to the team.
 *
 * - A new problem opens an alert and notifies at once.
 * - While it lasts, a critical alert is repeated every 6 hours and a warning every 24 hours.
 * - When the check passes again the alert is resolved, with a notification that it has cleared.
 *
 * Notifications go to ALERT_EMAIL (through the normal mailer) and to ALERT_WEBHOOK_URL as {"text": "..."}, which
 * Slack, Microsoft Teams workflows, Discord (/slack) and most chat tools accept. With neither set they are logged.
 */
import { systemSql } from "@/db/system";
import { config } from "@/lib/config";
import { escapeHtml, sendEmail, type Mailer } from "@/lib/email";
import { evaluate, gatherSnapshot, type Finding, type Snapshot } from "./checks";
import { beat } from "./heartbeat";

const HOUR = 3_600_000;
export const RENOTIFY_MS = { critical: 6 * HOUR, warning: 24 * HOUR } as const;

export type Notice = { kind: "opened" | "repeat" | "resolved"; finding: Finding };
export type Notifier = (notices: Notice[]) => Promise<void>;

type AlertRow = { id: string; key: string; severity: string; title: string; detail: string | null; opened_at: Date; last_notified_at: Date | null };

const ICON = { opened: "🔴", repeat: "🔁", resolved: "✅" } as const;
const line = (n: Notice) => `${ICON[n.kind]} ${n.kind === "resolved" ? "Resolved" : n.finding.severity === "critical" ? "CRITICAL" : "Warning"}: ${n.finding.title}${n.kind === "resolved" ? "" : ` — ${n.finding.detail}`}`;

/** Sends alert notices to the configured channels. */
export function defaultNotifier(mailer: Mailer = sendEmail, fetcher: typeof fetch = fetch): Notifier {
  return async (notices) => {
    if (!notices.length) return;
    const text = `Deep Cluster monitoring (${config.appUrl})\n` + notices.map(line).join("\n") + `\nOperator console: ${config.appUrl}/operator`;
    const email = process.env.ALERT_EMAIL;
    const hook = process.env.ALERT_WEBHOOK_URL;
    if (!email && !hook) { console.warn(`[alert: no ALERT_EMAIL or ALERT_WEBHOOK_URL]\n${text}`); return; }
    if (email) {
      const worst = notices.some((n) => n.kind !== "resolved" && n.finding.severity === "critical") ? "CRITICAL" : notices.every((n) => n.kind === "resolved") ? "Resolved" : "Warning";
      const r = await mailer({ to: email, subject: `[Deep Cluster ${worst}] ${notices[0]!.finding.title}${notices.length > 1 ? ` (+${notices.length - 1})` : ""}`, text, html: `<pre style="font:14px/1.4 ui-monospace,monospace;white-space:pre-wrap">${escapeHtml(text)}</pre>` });
      if (!r.ok) console.error(`alert email failed: ${r.error}`);
    }
    if (hook) {
      const r = await fetcher(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) }).catch((e: Error) => ({ ok: false, status: 0, statusText: e.message }));
      if (!r.ok) console.error(`alert webhook failed: ${r.status} ${r.statusText}`);
    }
  };
}

/** Reconcile the findings with the open alerts; returns the notices sent. */
export async function reconcile(findings: Finding[], notify: Notifier, now = new Date()): Promise<Notice[]> {
  const ts = now.toISOString();
  const open = await systemSql<AlertRow[]>`select id, key, severity, title, detail, opened_at, last_notified_at from system_alerts where resolved_at is null`;
  const byKey = new Map(open.map((a) => [a.key, a]));
  const notices: Notice[] = [];
  for (const f of findings) {
    const a = byKey.get(f.key);
    if (!a) {
      await systemSql`insert into system_alerts (key, severity, title, detail, opened_at, last_seen_at, last_notified_at)
        values (${f.key}, ${f.severity}, ${f.title}, ${f.detail}, ${ts}, ${ts}, ${ts}) on conflict do nothing`;
      notices.push({ kind: "opened", finding: f });
      continue;
    }
    const due = !a.last_notified_at || now.getTime() - new Date(a.last_notified_at).getTime() >= RENOTIFY_MS[f.severity];
    // A warning that becomes critical is announced straight away.
    const escalated = a.severity === "warning" && f.severity === "critical";
    await systemSql`update system_alerts set severity = ${f.severity}, title = ${f.title}, detail = ${f.detail}, last_seen_at = ${ts}
      ${due || escalated ? systemSql`, last_notified_at = ${ts}` : systemSql``} where id = ${a.id}`;
    if (due || escalated) notices.push({ kind: escalated ? "opened" : "repeat", finding: f });
  }
  const current = new Set(findings.map((f) => f.key));
  for (const a of open) {
    if (current.has(a.key)) continue;
    await systemSql`update system_alerts set resolved_at = ${ts} where id = ${a.id}`;
    notices.push({ kind: "resolved", finding: { key: a.key, severity: a.severity as Finding["severity"], title: a.title, detail: a.detail ?? "" } });
  }
  if (notices.length) await notify(notices);
  return notices;
}

/** One monitoring run (every five minutes from the worker). Also prunes errors older than 30 days. */
export async function runMonitoring(opts: { now?: Date; notify?: Notifier; snapshot?: Snapshot } = {}) {
  const now = opts.now ?? new Date();
  const snap = opts.snapshot ?? (await gatherSnapshot(now));
  const findings = evaluate(snap);
  const notices = await reconcile(findings, opts.notify ?? defaultNotifier(), now);
  await systemSql`delete from app_errors where at < now() - interval '30 days'`;
  await beat("monitor", true, { findings: findings.map((f) => f.key) });
  return { findings, notices };
}

export async function openAlerts() {
  return systemSql<(AlertRow & { last_seen_at: Date })[]>`select id, key, severity, title, detail, opened_at, last_seen_at, last_notified_at from system_alerts where resolved_at is null order by (severity = 'critical') desc, opened_at`;
}
