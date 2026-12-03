import Link from "next/link";
import { redirect } from "next/navigation";
import { Logo } from "@/components/app/logo";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { operatorOverview } from "@/lib/operator";
import { requireUser } from "@/lib/tenant";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { extendPilotAction, manualPlanAction } from "./actions";
import { supportQueue } from "@/lib/support";
import { SupportStatus } from "@/components/app/support";
import { systemStatus } from "@/monitoring/status";

export const metadata = { title: "Operator console" };

export default async function OperatorConsole() {
  const user = await requireUser();
  if (!user.isOperator) redirect("/app");
  const { grants, orgs, requests, integrationHealth } = await operatorOverview();
  const attention = integrationHealth.filter((r) => r.attention);
  const [support, sys] = await Promise.all([supportQueue(), systemStatus()]);
  const HB: [string, string, string][] = [
    ["worker", "Background worker", "every 5 minutes"],
    ["monitor", "Monitoring checks", "every 5 minutes"],
    ["backup", "Database backup", sys.backupsConfigured ? "daily" : "not configured (BACKUP_DIR)"],
    ["restore_check", "Restore check", sys.backupsConfigured ? "weekly" : "not configured"],
  ];
  const waiting = support.filter((r) => r.status === "open");
  return (
    <div className="mx-auto max-w-6xl px-6 py-6">
      <div className="mb-6 flex items-center justify-between"><Logo /><Link href="/app" className="text-sm text-brand">Back to app</Link></div>
      <PageHeader title="Operator console" description="Customers who granted Deep Cluster access for set-up or support. You can only open an account while its grant is active; every action is logged and shown to the customer." />
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-3 overflow-x-auto">
          <CardHeader title="System health" description={`${sys.alerts.length ? `${sys.alerts.length} open alert${sys.alerts.length === 1 ? "" : "s"}` : "No open alerts"} · ${sys.errors24h} server error${sys.errors24h === 1 ? "" : "s"} in 24 hours. Alerts go to ALERT_EMAIL and ALERT_WEBHOOK_URL; see docs/RUNBOOK.md.`} />
          <div className="grid gap-4 p-4 md:grid-cols-2">
            <div>
              <p className="mb-2 text-xs font-medium uppercase text-muted">Recurring tasks</p>
              <ul className="space-y-1.5 text-sm">
                {HB.map(([k, label, every]) => {
                  const h = sys.heartbeats[k];
                  return (
                    <li key={k} className="flex flex-wrap items-center justify-between gap-2">
                      <span>{label} <span className="text-xs text-muted">{every}</span></span>
                      <span className="text-xs">{!h ? <Badge>never run</Badge> : h.ok ? <Badge tone="good">ok {fmtDateTime(h.lastOkAt)}</Badge> : <Badge tone="bad">failed {fmtDateTime(h.lastRunAt)}</Badge>}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div>
              <p className="mb-2 text-xs font-medium uppercase text-muted">Open alerts</p>
              {sys.alerts.length === 0 ? <p className="text-sm text-muted">None.</p> : (
                <ul className="space-y-2 text-sm">
                  {sys.alerts.map((a) => (
                    <li key={a.id}><Badge tone={a.severity === "critical" ? "bad" : "warn"}>{a.severity}</Badge> <span className="font-medium">{a.title}</span><span className="block text-xs text-muted">{a.detail} · since {fmtDateTime(a.opened_at)}</span></li>
                  ))}
                </ul>
              )}
              {sys.errors.length > 0 && (
                <>
                  <p className="mb-2 mt-4 text-xs font-medium uppercase text-muted">Latest server errors</p>
                  <ul className="space-y-1 text-xs">
                    {sys.errors.map((e, i) => <li key={i} className="truncate" title={e.message}><span className="text-muted">{fmtDateTime(e.at)} {e.source} {e.route ?? e.kind}</span> {e.message}</li>)}
                  </ul>
                </>
              )}
            </div>
          </div>
        </Card>
        <Card className="lg:col-span-3 overflow-x-auto">
          <CardHeader title="Support requests" description={`${waiting.length} waiting on us${waiting.some((r) => r.overdue) ? `, ${waiting.filter((r) => r.overdue).length} past the reply target` : ""}. Requests can be read and answered without an access grant; the customer's data cannot.`} />
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">Request</th><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Customer wrote</th><th className="px-4 py-2">Reply due</th></tr></thead>
            <tbody>
              {support.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No requests in the last two weeks.</td></tr>}
              {support.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="px-4 py-2"><Link className="font-medium text-brand" href={`/operator/support/${r.id}`}>{r.subject}</Link>{r.priority === "priority" && <Badge tone="warn" className="ml-2">Priority</Badge>}</td>
                  <td className="px-4 py-2">{r.orgName}</td>
                  <td className="px-4 py-2"><SupportStatus status={r.status} staffView /></td>
                  <td className="px-4 py-2">{fmtDateTime(r.lastCustomerAt)}</td>
                  <td className="px-4 py-2">{r.dueAt ? <span className={r.overdue ? "font-medium text-bad" : ""}>{fmtDateTime(r.dueAt)}{r.overdue ? " (overdue)" : ""}</span> : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Access granted to Deep Cluster" />
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Request</th><th className="px-4 py-2">Expires</th><th /></tr></thead>
            <tbody>
              {grants.length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-muted">No active grants.</td></tr>}
              {grants.map((g) => (
                <tr key={g.orgId + g.expiresAt.toISOString()} className="border-t border-border">
                  <td className="px-4 py-2 font-medium">{g.name}</td>
                  <td className="px-4 py-2 text-muted">{g.reason}</td>
                  <td className="px-4 py-2">{fmtDateTime(g.expiresAt)}</td>
                  <td className="px-4 py-2 text-right"><Link className="text-brand" href={`/${g.slug}/data/connections`}>Open</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card>
          <CardHeader title="Requested systems" description="Systems customers asked for. Build direct connectors in this order." />
          <ul className="divide-y divide-border text-sm">
            {requests.length === 0 && <li className="px-4 py-3 text-muted">None yet.</li>}
            {requests.map((r) => <li key={r.systemName + r.category} className="flex justify-between px-4 py-2"><span>{r.systemName} <span className="text-xs text-muted">{r.category}</span></span><span className="num">{r.n}</span></li>)}
          </ul>
        </Card>
        <Card className="lg:col-span-3 overflow-x-auto">
          <CardHeader title="Integration health" description={`${integrationHealth.length} live connections; ${attention.length} need attention (failing, a file waiting for review, or no sync for 36 hours). Open a customer only under an active grant.`} />
          <table className="w-full min-w-[760px] text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">Customer</th><th className="px-4 py-2">System</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Last sync</th><th className="px-4 py-2">Problem</th></tr></thead>
            <tbody>
              {attention.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">All connections are syncing.</td></tr>}
              {attention.map((r) => (
                <tr key={r.id} className="border-t border-border align-top">
                  <td className="px-4 py-2">{r.org_name}</td>
                  <td className="px-4 py-2">{r.provider_name} <span className="text-xs text-muted">{r.method}{r.setup_by === "operator" ? " · ours" : ""}</span></td>
                  <td className="px-4 py-2">{r.status === "error" ? <Badge tone="bad">Failing</Badge> : r.run_status === "partial" ? <Badge tone="warn">Needs review</Badge> : <Badge tone="warn">Stale</Badge>}</td>
                  <td className="px-4 py-2">{r.last_sync_at ? fmtDateTime(r.last_sync_at) : "never"}</td>
                  <td className="px-4 py-2 text-xs text-muted">{r.last_error ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card className="lg:col-span-3">
          <CardHeader title="All customers" />
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">Customer</th><th className="px-4 py-2">Plan</th><th className="px-4 py-2">Active connections</th><th className="px-4 py-2">Last import</th><th className="px-4 py-2">Signed up</th><th className="px-4 py-2">Billing</th></tr></thead>
            <tbody>
              {orgs.map((o) => (
                <tr key={o.id} className="border-t border-border">
                  <td className="px-4 py-2">{o.name}</td>
                  <td className="px-4 py-2">{o.plan === "pilot" ? <Badge tone="brand">Pilot until {fmtDate(o.pilotEndsAt)}</Badge> : <span className="capitalize">{o.plan}{o.subscriptionStatus ? ` · ${o.subscriptionStatus}` : ""}</span>}</td>
                  <td className="px-4 py-2 num">{o.connections}</td>
                  <td className="px-4 py-2">{o.lastImport ? fmtDateTime(o.lastImport) : "—"}</td>
                  <td className="px-4 py-2">{fmtDate(o.createdAt)}</td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap gap-2">
                      <form action={extendPilotAction.bind(null, o.id)} className="flex items-center gap-1">
                        <Select name="days" defaultValue="30" className="h-7 text-xs"><option value="14">14 days</option><option value="30">30 days</option><option value="90">90 days</option></Select>
                        <Button size="sm" variant="secondary" className="h-7 text-xs">Extend pilot</Button>
                      </form>
                      <form action={manualPlanAction.bind(null, o.id)} className="flex items-center gap-1">
                        <Select name="plan" defaultValue="starter" className="h-7 text-xs"><option value="starter">Starter</option><option value="growth">Growth</option><option value="scale">Scale</option><option value="enterprise">Enterprise</option></Select>
                        <Input name="until" type="date" required className="h-7 w-36 text-xs" />
                        <Button size="sm" variant="secondary" className="h-7 text-xs">Invoice plan</Button>
                      </form>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    </div>
  );
}
