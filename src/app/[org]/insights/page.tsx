/**
 * Insights inbox (PLAN.md 5.5): what the Insight Engine found, ranked by estimated monthly impact, with statuses.
 * Tabs: To do (open and acknowledged, still found), Done (with savings realised), Dismissed, No longer found.
 */
import Link from "next/link";
import { and, desc, eq, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { insights } from "@/db/schema";
import { ActionButton } from "@/components/app/insight-controls";
import { InsightItem } from "@/components/app/insight-item";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { DETECTORS } from "@/insights/detectors";
import { CATEGORY_LABEL, activeWhere } from "@/insights/display";
import { detectorThresholds, lastRun, savingsRealised } from "@/insights/engine";
import type { Category } from "@/insights/types";
import { fmtDate, fmtDateTime, fmtMoney, fmtNum } from "@/lib/format";
import { atLeast } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { runInsightsAction } from "./actions";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const TABS = [
  { key: "todo", label: "To do" },
  { key: "done", label: "Done" },
  { key: "dismissed", label: "Dismissed" },
  { key: "resolved", label: "No longer found" },
] as const;
type Tab = (typeof TABS)[number]["key"];

function tabWhere(orgId: string, tab: Tab): SQL {
  const org = eq(insights.orgId, orgId);
  if (tab === "done") return and(org, eq(insights.status, "done"))!;
  if (tab === "dismissed") return and(org, eq(insights.status, "dismissed"))!;
  if (tab === "resolved") return and(org, isNotNull(insights.resolvedAt), or(eq(insights.status, "open"), eq(insights.status, "acknowledged")))!;
  return activeWhere(orgId);
}

export default async function InsightsPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const tab = (TABS.find((t) => t.key === one(sp.tab))?.key ?? "todo") as Tab;
  const category = one(sp.category);
  const sort = one(sp.sort) === "newest" ? "newest" : "impact";

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const where = category && category in CATEGORY_LABEL ? and(tabWhere(ctx.org.id, tab), eq(insights.category, category))! : tabWhere(ctx.org.id, tab);
    const rows = await tx.select().from(insights).where(where)
      .orderBy(...(sort === "newest" ? [desc(insights.firstSeenAt)] : [sql`${insights.monthlyImpactCents} desc nulls last`, desc(insights.firstSeenAt)]));
    const counts = await tx.select({
      todo: sql<number>`count(*) filter (where resolved_at is null and status in ('open','acknowledged'))::int`,
      todoImpact: sql<number>`coalesce(sum(monthly_impact_cents) filter (where resolved_at is null and status in ('open','acknowledged') and not coalesce((evidence->>'oneOff')::boolean, false)), 0)::float8`,
      done: sql<number>`count(*) filter (where status = 'done')::int`,
      dismissed: sql<number>`count(*) filter (where status = 'dismissed')::int`,
      resolved: sql<number>`count(*) filter (where resolved_at is not null and status in ('open','acknowledged'))::int`,
    }).from(insights).where(eq(insights.orgId, ctx.org.id));
    const done = await tx.select().from(insights).where(and(eq(insights.orgId, ctx.org.id), eq(insights.status, "done"), isNull(sql`(evidence->>'oneOff')`)));
    const run = await lastRun(tx, ctx.org.id);
    const thresholds = await detectorThresholds(tx, ctx.org.id);
    return { rows, counts: counts[0]!, run, thresholds, realised: done.reduce((s, i) => s + Math.max(0, savingsRealised(i) ?? 0), 0) };
  });

  const { rows, counts, run, thresholds, realised } = data;
  const base = `/${slug}/insights`;
  const href = (p: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    const merged = { tab, category, sort, ...p };
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "tab" && v === "todo") && !(k === "sort" && v === "impact")) q.set(k, v);
    return q.toString() ? `${base}?${q}` : base;
  };
  const canRun = atLeast(ctx.role, "admin") && (!ctx.org.isDemo || ctx.isOperator);

  return (
    <>
      <PageHeader
        title="Insights"
        description={
          <>
            Problems found in the last 90 days of your data, ranked by what they cost you a month. Each one says how the figure was estimated and what to do.
            {run && <> Last checked {fmtDateTime(run.createdAt)}{run.asOf ? `, on loads through ${fmtDate(run.asOf)}` : ""}.</>}
          </>
        }
        actions={canRun ? <ActionButton action={runInsightsAction.bind(null, slug)} label="Check now" pendingLabel="Checking…" /> : undefined}
      />

      <section className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4" aria-label="Summary">
        <Stat label="To do" value={fmtNum(counts.todo)} />
        <Stat label="Their estimated cost" value={`${fmtMoney(counts.todoImpact)}/mo`} hint="Recurring findings only; one-month anomalies and risk flags are not added in." />
        <Stat label="Done" value={fmtNum(counts.done)} />
        <Stat label="Savings realised" value={`${fmtMoney(realised)}/mo`} hint="For insights marked done: the monthly cost when marked done minus the cost now." />
      </section>

      <nav className="mb-3 flex flex-wrap items-center gap-1 border-b border-border text-sm" aria-label="Insight status">
        {TABS.map((t) => {
          const n = counts[t.key];
          return (
            <Link key={t.key} href={href({ tab: t.key })} aria-current={tab === t.key ? "page" : undefined}
              className={cn("-mb-px border-b-2 px-3 py-2", tab === t.key ? "border-brand font-medium text-brand" : "border-transparent text-muted hover:text-text")}>
              {t.label} <span className="num text-xs">({fmtNum(n)})</span>
            </Link>
          );
        })}
        <span className="ml-auto flex items-center gap-2 py-2 text-xs text-muted">
          <span>Category:</span>
          <Link href={href({ category: undefined })} className={cn(!category && "font-medium text-brand")}>All</Link>
          {(Object.keys(CATEGORY_LABEL) as Category[]).map((c) => (
            <Link key={c} href={href({ category: c })} className={cn(category === c && "font-medium text-brand")}>{CATEGORY_LABEL[c]}</Link>
          ))}
          <span className="ml-2">Sort:</span>
          <Link href={href({ sort: "impact" })} className={cn(sort === "impact" && "font-medium text-brand")}>Impact</Link>
          <Link href={href({ sort: "newest" })} className={cn(sort === "newest" && "font-medium text-brand")}>Newest</Link>
        </span>
      </nav>

      {rows.length === 0 ? (
        <EmptyState title={tab === "todo" ? "Nothing to do" : `No ${TABS.find((t) => t.key === tab)!.label.toLowerCase()} insights`}>
          {tab === "todo"
            ? run ? "The latest check found no open problems above your thresholds." : "The Insight Engine runs every night once there are loads. Import a load export under Data → Imports to get started."
            : null}
        </EmptyState>
      ) : (
        <ul className="space-y-2">{rows.map((i) => <InsightItem key={i.id} i={i} href={`${base}/${i.id}`} />)}</ul>
      )}

      <Card className="mt-6">
        <CardHeader title="What the Insight Engine looks for" description="Detectors run every night on the last 90 days. Dismissing findings as too small or not a problem raises that detector's threshold." />
        <CardBody>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-1 font-normal">Detector</th><th className="py-1 font-normal">Looks for</th><th className="py-1 text-right font-normal">Raised from</th></tr></thead>
            <tbody>
              {DETECTORS.map((d) => {
                const t = thresholds.get(d.key);
                return (
                  <tr key={d.key} className="border-t border-border align-top">
                    <td className="py-2 pr-4 font-medium">{d.label}</td>
                    <td className="py-2 pr-4 text-muted">{d.description}</td>
                    <td className="num whitespace-nowrap py-2 text-right">
                      {d.minImpactCents === 0 ? "any size" : `${fmtMoney(t?.min ?? d.minImpactCents)}/mo`}
                      {t && t.dismissals > 0 && <span className="block text-xs text-muted">raised after {t.dismissals} dismissal{t.dismissals === 1 ? "" : "s"}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardBody>
      </Card>
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3" title={hint}>
      <p className="text-xs text-muted">{label}</p>
      <p className="num text-xl font-semibold">{value}</p>
    </div>
  );
}
