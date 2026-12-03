/** One insight: what was found, the evidence and how the dollar figure was estimated, what to do, and its status. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { withOrg } from "@/db/client";
import { insights } from "@/db/schema";
import { InsightStatusControls } from "@/components/app/insight-controls";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { DETECTOR_BY_KEY } from "@/insights/detectors";
import { CATEGORY_LABEL, SEVERITY_TONE, STATUS_LABEL, evidenceOf, impactText } from "@/insights/display";
import { savingsRealised } from "@/insights/engine";
import { DISMISS_REASONS, type Category, type Severity } from "@/insights/types";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { updateInsightStatusAction } from "../actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InsightPage({ params }: { params: Promise<{ org: string; id: string }> }) {
  const { org: slug, id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireOrg(slug);
  const i = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const [row] = await tx.select().from(insights).where(and(eq(insights.orgId, ctx.org.id), eq(insights.id, id))).limit(1);
    return row ?? null;
  });
  if (!i) notFound();

  const ev = evidenceOf(i);
  const base = `/${slug}`;
  const detector = DETECTOR_BY_KEY.get(i.detector);
  const realised = savingsRealised(i);
  const reasonCode = (i.statusReason ?? "").split(":")[0]!;
  const reasonLabel = DISMISS_REASONS.find((r) => r.code === reasonCode)?.label;
  const reasonText = reasonLabel ? `${reasonLabel}${i.statusReason!.includes(":") ? ` — ${i.statusReason!.slice(i.statusReason!.indexOf(":") + 1).trim()}` : ""}` : i.statusReason;
  const disabled = ctx.org.isDemo && !ctx.isOperator
    ? "The demo account is read-only: statuses cannot be changed here."
    : !can.updateInsight(ctx.role) ? "Viewers cannot change insights." : undefined;

  return (
    <>
      <Link href={`${base}/insights`} className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" aria-hidden />All insights</Link>
      <PageHeader
        title={i.title}
        description={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge tone={SEVERITY_TONE[i.severity as Severity] ?? "neutral"}>{i.severity}</Badge>
            <Badge>{CATEGORY_LABEL[i.category as Category] ?? i.category}</Badge>
            <Badge tone="brand">{STATUS_LABEL[i.status]}</Badge>
            {i.resolvedAt && <Badge tone="good">No longer found since {fmtDate(i.resolvedAt)}</Badge>}
            <span>{detector?.label ?? i.detector} · {i.confidence} confidence · data {fmtDate(ev.window.from)} to {fmtDate(ev.window.to)}</span>
          </span>
        }
      />

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardBody className="space-y-3">
              <p>{i.summary}</p>
              <div className="rounded-md bg-surface-2 p-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">What to do</p>
                <p className="mt-1">{i.action}</p>
              </div>
              <p className="text-xs text-muted">The product recommends; you decide. Nothing changes in your systems until you act.</p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Evidence" description={i.entityLabel ?? undefined} />
            <CardBody>
              <table className="w-full text-sm">
                <tbody>
                  {ev.facts.map((f) => (
                    <tr key={f.label} className="border-t border-border first:border-t-0">
                      <td className="py-1.5 pr-4 text-muted">{f.label}</td>
                      <td className="num py-1.5 pr-4 text-right font-medium">{f.value}</td>
                      <td className="py-1.5 text-right text-xs text-muted">{f.compare ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {ev.links.length > 0 && (
                <p className="mt-3 flex flex-wrap gap-4 text-sm">
                  {ev.links.map((l) => <Link key={l.path} href={`${base}${l.path}`} className="font-medium text-brand">{l.label} →</Link>)}
                </p>
              )}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Estimated impact" />
            <CardBody className="space-y-2 text-sm">
              <p className="num text-2xl font-semibold">{impactText(i)}</p>
              <p className="text-muted">{ev.basis}</p>
              {i.usesEstimatedCosts && <p><Badge tone="warn">Estimated costs</Badge> <span className="text-muted">Margins include fixed costs from the cost model; set your own under Settings → Cost model.</span></p>}
              {realised != null && <p className="text-good">Since marked done: {fmtMoney(realised)} a month saved ({fmtMoney(i.doneImpactCents)} then, {i.resolvedAt ? "no longer found" : fmtMoney(i.monthlyImpactCents)} now).</p>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Status" />
            <CardBody className="space-y-3 text-sm">
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt className="text-muted">First found</dt><dd>{fmtDateTime(i.firstSeenAt)}</dd>
                <dt className="text-muted">Last confirmed</dt><dd>{fmtDateTime(i.lastSeenAt)}</dd>
                {i.statusChangedAt && <><dt className="text-muted">{STATUS_LABEL[i.status]}</dt><dd>{fmtDateTime(i.statusChangedAt)}{i.statusChangedBy ? ` by ${i.statusChangedBy}` : ""}</dd></>}
                {reasonText && <><dt className="text-muted">Note</dt><dd>{reasonText}</dd></>}
              </dl>
              <InsightStatusControls action={updateInsightStatusAction.bind(null, slug, i.id)} status={i.status} disabled={disabled} />
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}
