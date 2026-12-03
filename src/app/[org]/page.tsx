/**
 * Overview (PLAN.md 5.2): the owner's one screen. Headline KPIs for the period against the period before, the
 * weekly trend of revenue against cost per mile, the biggest movers, and the top open insights. Every tile and
 * mover opens the loads behind it.
 */
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Info } from "lucide-react";
import { withOrg } from "@/db/client";
import { insights } from "@/db/schema";
import { hrefWith, PeriodPicker } from "@/components/app/period-picker";
import { TrendChart, type TrendPoint } from "@/components/charts/trend-chart";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { fmtDate, fmtMoney, fmtNum, fmtPerMile, fmtShortDate } from "@/lib/format";
import { fmtDelta, fmtMetric, type Delta } from "@/lib/metric-format";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { getMetric, laneLabel } from "@/metrics/definitions";
import { addDays, periodParams, resolvePeriod, type Period } from "@/metrics/period";
import { dataCoverage, queryMetrics, type MetricRow } from "@/metrics/query";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const TILES: { metric: string; title?: string; sort?: string }[] = [
  { metric: "revenue" },
  { metric: "total_miles" },
  { metric: "revenue_per_mile" },
  { metric: "cost_per_mile", sort: "cost_per_mile" },
  { metric: "margin_per_mile", sort: "margin_per_mile" },
  { metric: "operating_ratio", sort: "margin_per_mile" },
  { metric: "deadhead_pct", sort: "empty_miles" },
  { metric: "revenue_per_truck_week", title: "Revenue per truck per week" },
  { metric: "active_trucks" },
];

const MOVER_DIMS = [
  { dim: "lane", noun: "Lane", minLoads: 8 },
  { dim: "customer", noun: "Customer", minLoads: 8 },
  { dim: "dispatcher", noun: "Dispatcher", minLoads: 20 },
] as const;

type Mover = { dim: string; noun: string; id: string; label: string; delta: number; row: MetricRow };

async function load(orgId: string, userId: string, sp: SP) {
  return withOrg({ orgId, userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    const period = resolvePeriod({ period: one(sp.period), from: one(sp.from), to: one(sp.to), end: one(sp.end) }, cov.last);
    const kpis = await queryMetrics(tx, {
      metrics: [...TILES.map((t) => t.metric), "loads", "net_margin", "loads_driver_pay_actual", "loads_fuel_actual", "loads_maintenance_actual", "loads_miles_estimated"],
      dateRange: period.range,
      compareTo: period.previous,
    });
    // 26 weeks of trend ending with the period.
    const trendFrom = addDays(period.range.to, -7 * 26 + 1);
    const trend = await queryMetrics(tx, { metrics: ["revenue_per_mile", "cost_per_mile"], dimensions: ["week"], dateRange: { from: trendFrom, to: period.range.to } });

    const movers: Mover[] = [];
    for (const m of MOVER_DIMS) {
      const r = await queryMetrics(tx, {
        metrics: ["net_margin", "margin_per_mile", "loads", "revenue_per_loaded_mile", "deadhead_pct"],
        dimensions: [m.dim], dateRange: period.range, compareTo: period.previous, minLoads: m.minLoads,
      });
      for (const row of r.rows) {
        if (row.previous?.loads == null || row.previous.loads < m.minLoads / 2) continue;
        const id = row.dims[m.dim];
        if (!id) continue;
        const label = m.dim === "lane" ? laneLabel(id) : (row.labels[m.dim] ?? id);
        movers.push({ dim: m.dim, noun: m.noun, id, label, delta: (row.values.net_margin ?? 0) - (row.previous.net_margin ?? 0), row });
      }
    }
    // The biggest mover of each kind, so large groups (dispatchers) do not crowd out lanes and customers.
    movers.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    const topByKind = MOVER_DIMS.map((m) => movers.find((x) => x.dim === m.dim)).filter((x): x is Mover => Boolean(x));
    topByKind.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

    const open = await tx
      .select()
      .from(insights)
      .where(and(eq(insights.orgId, orgId), eq(insights.status, "open")))
      .orderBy(desc(insights.monthlyImpactCents))
      .limit(5);

    return { cov, period, kpis: kpis.rows[0]!, trend: trend.rows, movers: topByKind, open };
  });
}

export default async function Overview({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const data = await load(ctx.org.id, ctx.userId, await searchParams);

  if (!data) {
    return (
      <>
        <PageHeader title="Overview" description={ctx.org.name} />
        <EmptyState title="No loads yet" action={<div className="flex justify-center gap-4"><Link href={`/${slug}/data/imports`} className="text-sm font-medium text-brand underline">Import a load export</Link><Link href="/app?demo=1" className="text-sm font-medium text-brand underline">Explore the demo fleet</Link></div>}>
          The Overview fills in as soon as there are loads. Upload a load (trip) export from your dispatch system under Data → Imports,
          or ask us to set it up for you. In the meantime, the demo fleet shows what you will see.
        </EmptyState>
      </>
    );
  }

  const { cov, period, kpis, trend, movers, open } = data;
  const base = `/${slug}`;
  const loadsHref = (extra: Record<string, string | undefined> = {}) =>
    hrefWith(`${base}/profitability/loads`, { ...periodParams(period.kind, period.range), ...extra });
  const n = kpis.values.loads ?? 0;
  const share = (k: string) => (n ? Math.round(((kpis.values[k] ?? 0) / n) * 100) : 0);

  const points: TrendPoint[] = trend.map((r) => ({
    week: r.dims.week!, label: fmtShortDate(r.dims.week!),
    revenue: r.values.revenue_per_mile == null ? null : r.values.revenue_per_mile / 100,
    cost: r.values.cost_per_mile == null ? null : r.values.cost_per_mile / 100,
  }));

  return (
    <>
      <PageHeader
        title="Overview"
        description={
          <>
            {fmtNum(n)} loads delivered {period.kind === "month" || period.kind === "quarter" ? "in " : ""}{period.label}, compared with {period.previousLabel}.{" "}
            <span className="whitespace-nowrap">Loads through {fmtDate(cov.last)}.</span>
          </>
        }
        actions={<PeriodPicker path={base} period={period} asOf={cov.last!} />}
      />

      <section aria-label="Headline numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {TILES.map((t) => {
          const m = getMetric(t.metric);
          const v = kpis.values[t.metric];
          const p = kpis.previous?.[t.metric];
          return (
            <Kpi
              key={t.metric}
              title={t.title ?? m.label}
              value={fmtMetric(m.unit, v)}
              delta={fmtDelta(m.unit, m.better, v, p)}
              previous={`${fmtMetric(m.unit, p)} in ${period.previousLabel}`}
              help={m.description}
              href={loadsHref({ sort: t.sort })}
            />
          );
        })}
        <Kpi
          title="Net margin"
          value={fmtMoney(kpis.values.net_margin)}
          delta={fmtDelta("cents", "higher", kpis.values.net_margin, kpis.previous?.net_margin)}
          previous={`${fmtMoney(kpis.previous?.net_margin)} in ${period.previousLabel}`}
          help={getMetric("net_margin").description}
          href={loadsHref({ sort: "margin", dir: "asc" })}
        />
      </section>

      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>
          Costs: driver pay recorded on {share("loads_driver_pay_actual")}% of loads; fuel from your fuel economy and prices paid on {share("loads_fuel_actual")}%;
          {" "}maintenance {share("loads_maintenance_actual") > 0 ? `from your maintenance records on ${share("loads_maintenance_actual")}%` : "from the cost model"};
          {" "}fixed costs (truck payments, insurance, overhead) <Badge tone="warn" className="py-0">estimated</Badge> from the cost model until accounting is connected.
          {(kpis.values.loads_miles_estimated ?? 0) > 0 && <> Miles estimated on {fmtNum(kpis.values.loads_miles_estimated)} loads with missing miles.</>}
        </span>
      </p>

      <div className="mt-5 grid items-start gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Revenue and cost per mile, by week" description={`26 weeks to ${fmtDate(period.range.to)}. The gap between the lines is the margin per mile.`} />
          <CardBody>
            <TrendChart data={points} />
            <details className="mt-2 text-xs">
              <summary className="cursor-pointer text-muted">Show as table</summary>
              <table className="mt-2 w-full num">
                <thead className="text-left text-muted"><tr><th className="py-1 font-normal">Week of</th><th className="py-1 text-right font-normal">Revenue / mi</th><th className="py-1 text-right font-normal">Cost / mi</th><th className="py-1 text-right font-normal">Margin / mi</th></tr></thead>
                <tbody>
                  {trend.map((r) => (
                    <tr key={r.dims.week} className="border-t border-border">
                      <td className="py-1">{fmtShortDate(r.dims.week!)}</td>
                      <td className="py-1 text-right">{fmtPerMile(r.values.revenue_per_mile)}</td>
                      <td className="py-1 text-right">{fmtPerMile(r.values.cost_per_mile)}</td>
                      <td className="py-1 text-right">{r.values.revenue_per_mile == null || r.values.cost_per_mile == null ? "—" : fmtPerMile(r.values.revenue_per_mile - r.values.cost_per_mile)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="What changed" description={`Biggest changes in net margin against ${period.previousLabel}`} />
          <CardBody className="space-y-3">
            {movers.length === 0 && <p className="text-sm text-muted">Not enough loads in both periods to compare lanes, customers or dispatchers.</p>}
            {movers.map((m) => <MoverItem key={`${m.dim}:${m.id}`} m={m} period={period} href={loadsHref({ [m.dim]: m.id, sort: "margin", dir: m.delta < 0 ? "asc" : "desc" })} />)}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Top open insights" description="Findings ranked by estimated monthly impact" action={<Link href={`${base}/insights`} className="text-xs font-medium text-brand">All insights</Link>} />
        <CardBody>
          {open.length === 0 ? (
            <p className="text-sm text-muted">
              No open insights yet. The Insight Engine will look for unprofitable lanes, underpriced customers, empty miles and fuel
              overspend, and list each finding here with its cost in dollars and a recommended action.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {open.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-4 py-2 text-sm">
                  <div>
                    <p className="font-medium">{i.title}</p>
                    <p className="text-muted">{i.action}</p>
                  </div>
                  <span className="num whitespace-nowrap font-medium">{i.monthlyImpactCents ? `${fmtMoney(i.monthlyImpactCents)}/mo` : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </>
  );
}

function DeltaText({ d }: { d: Delta | null }) {
  if (!d) return <span className="text-muted">No comparison</span>;
  const Icon = d.direction === "up" ? ArrowUpRight : d.direction === "down" ? ArrowDownRight : ArrowRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", d.tone === "good" ? "text-good" : d.tone === "bad" ? "text-bad" : "text-muted")}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {d.text}
      <span className="sr-only">{d.tone === "good" ? " (better)" : d.tone === "bad" ? " (worse)" : ""}</span>
    </span>
  );
}

function Kpi({ title, value, delta, previous, help, href }: { title: string; value: string; delta: Delta | null; previous: string; help: string; href: string }) {
  return (
    <Link href={href} className="group rounded-lg border border-border bg-surface p-3 transition-colors hover:border-brand/50" title={help}>
      <p className="text-xs text-muted">{title}</p>
      <p className="num mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs"><DeltaText d={delta} /></p>
      <p className="num mt-0.5 text-[11px] text-muted">{previous}</p>
    </Link>
  );
}

function MoverItem({ m, period, href }: { m: Mover; period: Period; href: string }) {
  const v = m.row.values, p = m.row.previous!;
  const down = m.delta < 0;
  return (
    <Link href={href} className="block rounded-md border border-border p-3 hover:border-brand/50">
      <p className="text-xs text-muted">{m.noun}</p>
      <p className="font-medium">{m.label}</p>
      <p className={cn("mt-1 inline-flex items-center gap-1 text-sm font-medium", down ? "text-bad" : "text-good")}>
        {down ? <ArrowDownRight className="h-4 w-4" aria-hidden /> : <ArrowUpRight className="h-4 w-4" aria-hidden />}
        Net margin {down ? "down" : "up"} {fmtMoney(Math.abs(m.delta))}
      </p>
      <p className="num mt-1 text-xs text-muted">
        {fmtPerMile(v.margin_per_mile)}/mi on {fmtNum(v.loads)} loads, was {fmtPerMile(p.margin_per_mile)}/mi on {fmtNum(p.loads)} in {period.previousLabel}.
        {" "}Rate {fmtPerMile(v.revenue_per_loaded_mile)} per loaded mile (was {fmtPerMile(p.revenue_per_loaded_mile)}); empty miles {fmtMetric("ratio", v.deadhead_pct)} (was {fmtMetric("ratio", p.deadhead_pct)}).
      </p>
    </Link>
  );
}

