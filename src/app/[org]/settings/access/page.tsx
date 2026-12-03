import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { can } from "@/lib/permissions";
import { activeGrant, listGrants, operatorActivity } from "@/lib/team";
import { requireOrg } from "@/lib/tenant";
import { fmtDateTime } from "@/lib/format";
import { grantAccessAction, revokeAccessAction } from "../actions";

export const metadata = { title: "Deep Cluster access" };

export default async function Access({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org);
  const [active, grants, activity] = await Promise.all([activeGrant(ctx.org.id), listGrants(ctx.org.id), operatorActivity(ctx.org.id)]);
  const manage = can.grantOperatorAccess(ctx.role) && !ctx.org.isDemo && !ctx.viaOperatorGrant;
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-5 lg:col-span-2">
        <Card>
          <CardHeader title="Done-for-you set-up and support" description="Let the Deep Cluster team connect your systems, map your files and tune your cost model for you." />
          <CardBody className="space-y-4 text-sm">
            <p>
              Access is time-limited, you can revoke it at any time, and every action the Deep Cluster team takes is recorded below. We never ask for your passwords:
              for systems that need a sign-in, we send you a link and you approve the connection yourself.
            </p>
            {active ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-2 p-3">
                <span><Badge tone="good">Active</Badge> <span className="ml-2">Until {fmtDateTime(active.expiresAt)}</span></span>
                {can.grantOperatorAccess(ctx.role) && <form action={revokeAccessAction.bind(null, org)}><Button variant="secondary" size="sm">Revoke now</Button></form>}
              </div>
            ) : manage ? (
              <form action={grantAccessAction.bind(null, org)} className="grid gap-3 sm:grid-cols-[1fr_160px_auto] sm:items-end">
                <Field label="What do you need help with?"><Input name="reason" defaultValue="Connect our systems and set up the cost model" /></Field>
                <Field label="For how long"><Select name="days" defaultValue="14" className="w-full"><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></Select></Field>
                <Button>Have Deep Cluster set this up</Button>
              </form>
            ) : (
              <p className="text-muted">An admin can grant access here.</p>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="What the Deep Cluster team did in your account" />
          {activity.length === 0 ? <CardBody className="text-sm text-muted">Nothing yet.</CardBody> : (
            <ul className="divide-y divide-border text-sm">
              {activity.map((a, i) => <li key={i} className="flex justify-between px-4 py-2"><span>{a.action.replaceAll("_", " ").replace(".", ": ")} <span className="text-muted">by {a.name ?? "operator"}</span></span><span className="text-muted">{fmtDateTime(a.createdAt)}</span></li>)}
            </ul>
          )}
        </Card>
      </div>
      <Card>
        <CardHeader title="History" />
        <ul className="divide-y divide-border text-sm">
          {grants.length === 0 && <li className="px-4 py-3 text-muted">No access granted yet.</li>}
          {grants.map((g) => (
            <li key={g.id} className="px-4 py-2">
              <p>{g.reason ?? "Access"}</p>
              <p className="text-xs text-muted">Granted {fmtDateTime(g.createdAt)} by {g.grantedBy ?? "—"} · {g.revokedAt ? `revoked ${fmtDateTime(g.revokedAt)}` : `expires ${fmtDateTime(g.expiresAt)}`}</p>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
