/**
 * Data → Data Health (PLAN.md 5.1): the 0–100 score, what is wrong with the data and how to fix each problem, and
 * the unit numbers from fuel cards that still need to be linked to a truck.
 */
import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { AlertTriangle, CheckCircle2, Info, Lightbulb, XCircle } from "lucide-react";
import { withOrg } from "@/db/client";
import { trucks } from "@/db/schema";
import { ActionForm } from "@/components/app/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { latestHealth, unmatchedFuelUnits, type Finding } from "@/ingest/health";
import { fmtDate, fmtDateTime, fmtNum } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { linkUnitAction, runHealthAction } from "../actions";

export const metadata = { title: "Data Health" };

const CATEGORY: Record<string, string> = {
  completeness: "Missing values", duplicates: "Duplicates", impossible: "Impossible values", matching: "Matching", coverage: "Date coverage", tip: "Tip",
};

function grade(score: number) {
  if (score >= 90) return { label: "Good", cls: "text-good" };
  if (score >= 70) return { label: "Fair: worth fixing", cls: "text-warn" };
  return { label: "Needs attention", cls: "text-bad" };
}

export default async function HealthPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const canFix = can.importData(ctx.role) && (!ctx.org.isDemo || ctx.isOperator);
  const { run, unmatched, truckList } = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => ({
    run: await latestHealth(tx, ctx.org.id),
    unmatched: await unmatchedFuelUnits(tx, ctx.org.id),
    truckList: await tx.select({ id: trucks.id, unit: trucks.unitNumber }).from(trucks).where(eq(trucks.orgId, ctx.org.id)).orderBy(asc(trucks.unitNumber)),
  }));
  const rerun = canFix && (
    <form action={runHealthAction.bind(null, slug)}>
      <Button variant="secondary" size="sm">Run the check again</Button>
    </form>
  );

  if (!run) {
    return (
      <>
        <PageHeader title="Data Health" />
        <EmptyState title="Not checked yet" action={rerun || undefined}>
          The check runs after every import. Run it now to see completeness, duplicates, impossible values and coverage for the data you have.
        </EmptyState>
      </>
    );
  }

  const g = grade(run.score);
  const problems = run.findings.filter((f) => f.category !== "tip");
  const tips = run.findings.filter((f) => f.category === "tip");
  const s = run.summary;
  return (
    <>
      <PageHeader title="Data Health" description={<>Checked {fmtDateTime(run.checkedAt)}. The check runs after every import.</>} actions={rerun || undefined} />

      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <Card>
          <CardBody className="flex items-center gap-5">
            <div className={cn("num text-5xl font-semibold", g.cls)} aria-label={`Score ${run.score} out of 100`}>{run.score}</div>
            <div>
              <p className={cn("font-medium", g.cls)}>{g.label}</p>
              <p className="text-sm text-muted">out of 100 · {problems.length === 0 ? "no problems found" : `${problems.length} ${problems.length === 1 ? "problem" : "problems"} to look at`}</p>
            </div>
          </CardBody>
        </Card>
        {s && (
          <Card className="lg:col-span-2">
            <CardBody>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-muted">Loads</dt><dd className="num font-semibold">{fmtNum(s.loads)}</dd><dd className="text-xs text-muted">{s.loadsFrom ? `${fmtDate(s.loadsFrom)} – ${fmtDate(s.loadsTo)}` : "none"}</dd></div>
                <div><dt className="text-xs text-muted">Fuel purchases</dt><dd className="num font-semibold">{fmtNum(s.fuel)}</dd><dd className="text-xs text-muted">{s.fuelFrom ? `${fmtDate(s.fuelFrom)} – ${fmtDate(s.fuelTo)}` : "none"}</dd></div>
                <div><dt className="text-xs text-muted">Trucks · drivers · customers</dt><dd className="num font-semibold">{fmtNum(s.trucks)} · {fmtNum(s.drivers)} · {fmtNum(s.customers)}</dd></div>
              </dl>
            </CardBody>
          </Card>
        )}
      </div>

      {unmatched.length > 0 && (
        <Card className="mb-5">
          <CardHeader title="Fuel unit numbers to link" description="These unit numbers on fuel purchases match no truck. Pick the truck each one is; the choice is remembered for future imports." />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2 font-medium">Unit on card</th><th className="px-4 py-2 text-right font-medium">Purchases</th><th className="px-4 py-2 font-medium">Dates</th><th className="px-4 py-2 font-medium">Truck</th></tr></thead>
              <tbody>
                {unmatched.map((u) => (
                  <tr key={u.source + u.truck_ref} className="border-t border-border align-top">
                    <td className="px-4 py-2 font-medium">{u.truck_ref}</td>
                    <td className="num px-4 py-2 text-right">{fmtNum(u.rows)}</td>
                    <td className="px-4 py-2 text-muted">{fmtDate(u.first)} – {fmtDate(u.last)}</td>
                    <td className="px-4 py-2">
                      {canFix ? (
                        <ActionForm action={linkUnitAction.bind(null, slug)} submit="Link" pendingLabel="Linking…" className="flex flex-wrap items-start gap-2 [&>div]:mt-0">
                          <input type="hidden" name="source" value={u.source} />
                          <input type="hidden" name="ref" value={u.truck_ref} />
                          <Select name="truckId" defaultValue="" aria-label={`Truck for unit ${u.truck_ref}`} className="w-40">
                            <option value="" disabled>Choose a truck</option>
                            {truckList.map((t) => <option key={t.id} value={t.id}>{t.unit}</option>)}
                          </Select>
                        </ActionForm>
                      ) : <span className="text-muted">An admin can link this unit.</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="mb-5">
        <CardHeader title="Findings" description="Most serious first. Each one says what it affects and how to fix it at the source." />
        {problems.length === 0 ? (
          <CardBody><p className="flex items-center gap-2 text-sm text-good"><CheckCircle2 className="h-4 w-4" aria-hidden /> No problems found in the data.</p></CardBody>
        ) : (
          <ul className="divide-y divide-border">{problems.map((f) => <FindingRow key={f.key} f={f} />)}</ul>
        )}
      </Card>

      {tips.length > 0 && (
        <Card>
          <CardHeader title="More data, more accurate numbers" />
          <ul className="divide-y divide-border">{tips.map((f) => <FindingRow key={f.key} f={f} />)}</ul>
        </Card>
      )}

      <p className="mt-4 text-xs text-muted">
        Fix problems in the system the data comes from, then import the export again on the <Link href={`/${slug}/data/imports`} className="text-brand hover:underline">Imports</Link> page:
        rows already imported are updated, not duplicated.
      </p>
    </>
  );
}

function FindingRow({ f }: { f: Finding }) {
  const Icon = f.category === "tip" ? Lightbulb : f.severity === "critical" ? XCircle : f.severity === "warning" ? AlertTriangle : Info;
  const tone = f.category === "tip" ? "text-brand" : f.severity === "critical" ? "text-bad" : f.severity === "warning" ? "text-warn" : "text-muted";
  return (
    <li className="flex gap-3 px-4 py-3">
      <Icon className={cn("mt-0.5 h-4 w-4 shrink-0", tone)} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{f.title}</p>
          <Badge tone={f.category === "tip" ? "brand" : f.severity === "critical" ? "bad" : f.severity === "warning" ? "warn" : "neutral"}>
            {f.category === "tip" ? "Tip" : `${f.severity === "critical" ? "Serious" : f.severity === "warning" ? "Warning" : "Note"} · ${CATEGORY[f.category]}`}
          </Badge>
          {f.penalty > 0 && <span className="text-xs text-muted">−{f.penalty.toFixed(1)} points</span>}
        </div>
        <p className="mt-0.5 text-sm text-muted">{f.detail}</p>
        <p className="mt-1 text-sm"><span className="font-medium">Fix: </span>{f.fix}</p>
        {f.examples.length > 0 && <p className="mt-1 text-xs text-muted">For example: {f.examples.join(" · ")}</p>}
      </div>
    </li>
  );
}
