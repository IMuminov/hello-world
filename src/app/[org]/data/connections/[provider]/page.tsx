/**
 * Setting up one system (PLAN.md 8.2): every way it can connect today, most automatic first — direct API key,
 * scheduled email file drop, Google Sheet, or a one-off upload — and its connections with their recent runs.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { providers } from "@/db/schema";
import { ActionForm } from "@/components/app/forms";
import { ConnectionRow, RunStatus } from "@/components/app/connections";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { connectorFor } from "@/integrations/registry";
import { CATEGORY_LABEL, METHOD_LABEL, listIntegrations, recentRuns } from "@/integrations/queries";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { featureMessage, orgAccess } from "@/billing/access";
import { hasFeature } from "@/billing/plans";
import { connectDirectAction, connectSheetAction, createFileDropAction, disconnectAction, syncNowAction } from "../actions";

export const metadata = { title: "Connect a system" };

type Stats = { read?: Record<string, number>; telematicsDays?: number; hosDays?: number; fuel?: number; files?: { file: string; status: string; rows?: number; batchId?: string }[] };

function runSummary(s: Stats | null): string {
  if (!s) return "";
  if (s.files) return s.files.map((f) => `${f.file}: ${f.status === "committed" ? `${fmtNum(f.rows ?? 0)} rows imported` : f.status.replace("_", " ")}`).join("; ");
  const parts = [s.read?.vehicles ? `${fmtNum(s.read.vehicles)} vehicles` : "", s.read?.drivers ? `${fmtNum(s.read.drivers)} drivers` : "",
    s.telematicsDays ? `${fmtNum(s.telematicsDays)} truck-days` : "", s.hosDays ? `${fmtNum(s.hosDays)} driver-days of HOS` : "", s.fuel ? `${fmtNum(s.fuel)} fuel purchases` : ""];
  return parts.filter(Boolean).join(" · ");
}

export default async function ProviderPage({ params }: { params: Promise<{ org: string; provider: string }> }) {
  const { org: slug, provider: key } = await params;
  const ctx = await requireOrg(slug);
  const manage = can.manageIntegrations(ctx.role) && (!ctx.org.isDemo || ctx.isOperator);
  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const [p] = await tx.select().from(providers).where(eq(providers.key, key)).limit(1);
    if (!p || p.category === "public") return null;
    const list = await listIntegrations(tx, key);
    const runs = Object.fromEntries(await Promise.all(list.map(async (i) => [i.id, await recentRuns(tx, i.id, 8)] as const)));
    return { p, list, runs };
  });
  if (!data) notFound();
  const { p, list, runs } = data;
  const connector = connectorFor(key);
  const directAllowed = hasFeature(orgAccess(ctx), "direct_connections");
  const live = list.filter((i) => i.status !== "disconnected");
  const hasDirect = live.some((i) => i.method === "direct");

  return (
    <>
      <PageHeader
        title={p.name}
        description={<><Link href={`/${slug}/data/connections`} className="text-brand hover:underline">Connections</Link> · {CATEGORY_LABEL[p.category]}{p.description ? ` · ${p.description}` : ""}</>}
      />

      {list.length > 0 && (
        <Card className="mb-5 overflow-x-auto">
          <CardHeader title="Connections" />
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted"><tr><th className="px-4 py-2 font-medium">Connection</th><th className="px-4 py-2 font-medium">Status</th><th className="px-4 py-2 font-medium">Last data</th><th /></tr></thead>
            <tbody>
              {list.map((it) => <ConnectionRow key={it.id} slug={slug} it={it} manage={manage} sync={syncNowAction.bind(null, slug, it.id)} disconnect={disconnectAction.bind(null, slug, it.id)} />)}
            </tbody>
          </table>
          {list.some((i) => runs[i.id]?.length) && (
            <div className="border-t border-border px-4 py-3">
              <p className="mb-2 text-xs font-medium text-muted">Recent runs</p>
              <ul className="space-y-1.5 text-xs">
                {list.flatMap((i) => (runs[i.id] ?? []).map((r) => (
                  <li key={r.id} className="flex flex-wrap items-baseline gap-2">
                    <RunStatus status={r.status} />
                    <span className="text-muted">{fmtDateTime(r.startedAt)} · {METHOD_LABEL[i.method]} · {r.trigger}{r.rangeFrom ? ` · ${r.rangeFrom} to ${r.rangeTo}` : ""}</span>
                    <span>{runSummary(r.stats as Stats | null)}</span>
                    {r.error && <span className="text-bad">{r.error}</span>}
                    {(r.stats as Stats | null)?.files?.filter((f) => f.status === "needs_review" && f.batchId).map((f) => (
                      <Link key={f.batchId} href={`/${slug}/data/imports/${f.batchId}`} className="text-brand hover:underline">Check {f.file}</Link>
                    ))}
                  </li>
                )))}
              </ul>
            </div>
          )}
        </Card>
      )}

      {!manage && <p className="mb-5 text-sm text-muted">{ctx.org.isDemo ? "The demo fleet is read-only. Set up your own company to connect your systems." : "Only owners and admins can connect systems."}</p>}

      <div className="grid gap-5 lg:grid-cols-2">
        {connector && (
          <Card className="lg:col-span-2">
            <CardHeader title={<span className="flex items-center gap-2">Direct connection {connector.status === "beta" && <Badge tone="brand">Beta</Badge>}</span>}
              description={`Reads ${connector.supplies.join(", ").replace("telematics", "daily miles, engine and idle hours").replace("hos", "hours of service").replace("fuel", "fuel purchases")} every night. Recommended.`} />
            <CardBody className="text-sm">
              <p className="mb-3">{connector.instructions}</p>
              {connector.status === "beta" && <p className="mb-3 text-xs text-muted">Beta: built on {p.name}&apos;s published API. If a figure looks wrong after the first sync, tell us and we will check it with you.</p>}
              {manage && !directAllowed && <p className="rounded-md bg-surface-2 p-3">{featureMessage("direct_connections")} The email file drop below works on every plan.</p>}
              {manage && directAllowed && (
                <ActionForm action={connectDirectAction.bind(null, slug, key)} submit={hasDirect ? "Replace key and test" : "Test and connect"} pendingLabel="Checking the key…">
                  <div className="grid gap-3 sm:grid-cols-[1fr_200px]">
                    {connector.credentialFields.map((f) => (
                      <Field key={f.key} label={f.label} hint={f.help}><Input name={f.key} type={f.secret ? "password" : "text"} autoComplete="off" required /></Field>
                    ))}
                    <Field label="First sync reads"><Select name="backfillDays" defaultValue="90" className="w-full"><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="180">Last 6 months</option><option value="365">Last 12 months</option></Select></Field>
                    {key === "samsara" && <Field label="Samsara region"><Select name="region" defaultValue="us" className="w-full"><option value="us">United States</option><option value="ca">Canada</option><option value="eu">Europe</option></Select></Field>}
                  </div>
                </ActionForm>
              )}
            </CardBody>
          </Card>
        )}

        <Card>
          <CardHeader title="Email file drop" description={connector ? "If you prefer not to share an API key." : "Works with any system that can email a scheduled report."} />
          <CardBody className="space-y-3 text-sm">
            <p>Schedule the report in {p.name} to be emailed daily or weekly to a private Deep Cluster address. Each file is imported with the column mapping you confirmed once; a file that does not match waits on Imports for you.</p>
            {p.exportInstructions && <p className="text-xs text-muted">{p.exportInstructions}</p>}
            {manage && (live.some((i) => i.method === "file_drop")
              ? <p className="text-xs">Your address is listed under Connections above.</p>
              : <form action={createFileDropAction.bind(null, slug, key)}><Button variant="secondary">Create my inbound address</Button></form>)}
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Google Sheet" description="For loads or fuel kept in a spreadsheet." />
          <CardBody className="text-sm">
            <p className="mb-3">Share the sheet as “anyone with the link can view” and paste its link. It is read now and every night; the first read is checked like an upload.</p>
            {manage && (
              <ActionForm action={connectSheetAction.bind(null, slug, key)} submit="Connect sheet" pendingLabel="Reading the sheet…">
                <div className="grid gap-3">
                  <Field label="Sheet link"><Input name="url" type="url" required placeholder="https://docs.google.com/spreadsheets/d/…" /></Field>
                  <Field label="Name (optional)"><Input name="name" placeholder="e.g. Load board 2026" /></Field>
                </div>
              </ActionForm>
            )}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardBody className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span>Have a file already? Upload it once, any time.</span>
            <Link href={`/${slug}/data/imports`} className="font-medium text-brand hover:underline">Import a file →</Link>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
