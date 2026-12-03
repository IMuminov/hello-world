/**
 * Data → Connections (PLAN.md 5.1, 8.2): the systems connected and whether data arrives every day, the catalogue
 * of systems with how each connects today (direct API, scheduled email file drop, Google Sheet, file upload), the
 * done-for-you option (grant Deep Cluster time-limited access), and a form to ask for a system that is missing.
 */
import Link from "next/link";
import { withOrg } from "@/db/client";
import { ActionForm } from "@/components/app/forms";
import { ConnectionRow } from "@/components/app/connections";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { connectorFor } from "@/integrations/registry";
import { CATEGORY_LABEL, listIntegrations, listProviders, publicDataStatus } from "@/integrations/queries";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { activeGrant } from "@/lib/team";
import { requireOrg } from "@/lib/tenant";
import { disconnectAction, requestSystemAction, syncNowAction } from "./actions";

export const metadata = { title: "Connections" };

const CATEGORIES = ["tms", "eld", "fuel", "accounting"] as const;

export default async function ConnectionsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const manage = can.manageIntegrations(ctx.role) && (!ctx.org.isDemo || ctx.isOperator);
  const [{ list, providers, pub }, grant] = await Promise.all([
    withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => ({ list: await listIntegrations(tx), providers: await listProviders(tx), pub: await publicDataStatus(tx) })),
    activeGrant(ctx.org.id),
  ]);
  const connectedKeys = new Set(list.filter((i) => i.status !== "disconnected").map((i) => i.providerKey));

  return (
    <>
      <PageHeader
        title="Connections"
        description="Connect your dispatch system, ELD, fuel card and accounting once; data then arrives every night without anyone uploading files. Systems without an API can email their scheduled reports to a private address."
      />

      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2 overflow-x-auto">
          <CardHeader title="Your connections" description="Each one syncs nightly from 01:00 your time, before insights run at 03:00." />
          {list.length === 0 ? (
            <CardBody><p className="text-sm text-muted">Nothing connected yet. Choose your systems below, or have Deep Cluster set them up for you.</p></CardBody>
          ) : (
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b border-border text-left text-xs text-muted"><tr><th className="px-4 py-2 font-medium">Connection</th><th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2 font-medium">Last data</th><th /></tr></thead>
              <tbody>
                {list.map((it) => (
                  <ConnectionRow key={it.id} slug={slug} it={it} manage={manage} sync={syncNowAction.bind(null, slug, it.id)} disconnect={disconnectAction.bind(null, slug, it.id)} />
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card>
          <CardHeader title="Have Deep Cluster set this up" description="Done for you: we connect your systems, map your files and check the numbers with you." />
          <CardBody className="space-y-3 text-sm">
            {grant ? (
              <p><Badge tone="good">Access granted</Badge> <span className="ml-1">until {fmtDateTime(grant.expiresAt)}. The Deep Cluster team will be in touch; everything they do is in Settings → Audit log.</span></p>
            ) : (
              <>
                <p>Grant the team time-limited access. We never ask for passwords: where a system needs a sign-in, you approve the connection yourself.</p>
                <Link href={`/${slug}/settings/access`} className="inline-block font-medium text-brand hover:underline">Grant access →</Link>
              </>
            )}
          </CardBody>
        </Card>
      </div>

      {CATEGORIES.map((cat) => {
        const ps = providers.filter((p) => p.category === cat);
        return (
          <section key={cat} className="mb-5">
            <h2 className="mb-2 text-sm font-semibold">{CATEGORY_LABEL[cat]}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {ps.map((p) => {
                const direct = connectorFor(p.key);
                return (
                  <Link key={p.key} href={`/${slug}/data/connections/${p.key}`} className="group rounded-lg border border-border bg-surface p-3 hover:border-brand/50">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium group-hover:text-brand">{p.name}</span>
                      {connectedKeys.has(p.key) && <Badge tone="good">Connected</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      {direct ? <>Direct connection{direct.status === "beta" ? " (beta)" : ""} · </> : p.directStatus === "planned" ? <>Direct connection planned · </> : null}
                      Email file drop · Google Sheet · Upload
                    </p>
                  </Link>
                );
              })}
            </div>
          </section>
        );
      })}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Public data (included)" description="Used automatically; nothing to set up." />
          <CardBody className="space-y-3 text-sm">
            <div>
              <p className="font-medium">EIA weekly diesel prices</p>
              <p className="text-xs text-muted">Retail on-highway diesel by region, compared with what your drivers pay on Fuel &amp; Idle. {pub.eiaWeek ? `Latest week: ${fmtDate(pub.eiaWeek)}.` : pub.eiaKey ? "First prices arrive with tonight's refresh." : "Not configured on this server yet."}</p>
            </div>
            <div>
              <p className="font-medium">FMCSA carrier data</p>
              <p className="text-xs text-muted">Authority and size of the brokers and shippers you haul for, from the DOT or MC number on each customer. {pub.customersWithDot ? `${pub.customersWithFmcsa} of ${pub.customersWithDot} customers with a DOT or MC number matched.` : "Add DOT or MC numbers to your customers to use it."}</p>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Don't see your system?" description="Tell us what you use. Until there is a direct connection, the email file drop works with any system that can schedule a report." />
          <CardBody>
            <ActionForm action={requestSystemAction.bind(null, slug)} submit="Send request">
              <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                <Field label="System"><Input name="systemName" required placeholder="e.g. Trucking Office, Geotab" /></Field>
                <Field label="Kind"><Select name="category" defaultValue="tms" className="w-full">
                  <option value="tms">Dispatch / TMS</option><option value="eld">ELD / telematics</option><option value="fuel">Fuel card</option><option value="accounting">Accounting</option><option value="other">Other</option>
                </Select></Field>
              </div>
              <div className="mt-3"><Field label="Notes (optional)"><Textarea name="notes" rows={2} /></Field></div>
            </ActionForm>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
