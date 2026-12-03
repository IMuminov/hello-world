/**
 * Detail page for one lane, customer, truck, driver or dispatcher (PLAN.md 5.3): headline numbers against the
 * previous period, what the explorer flagged, the margin waterfall, a twelve-month trend, a breakdown by the most
 * useful other dimension, the loads behind it and related insights.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, sql } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { withOrg } from "@/db/client";
import { insights } from "@/db/schema";
import { activeWhere, impactText } from "@/insights/display";
import { entityHref, FlagList } from "@/components/app/explorer-page";
import { Kpi } from "@/components/app/kpi";
import { LaneTabs } from "@/components/app/lane-tabs";
import { hrefWith, PeriodPicker } from "@/components/app/period-picker";
import { TrendChart, type TrendPoint } from "@/components/charts/trend-chart";
import { marginSteps, Waterfall } from "@/components/charts/waterfall";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { fmtCell } from "@/lib/explorer-format";
import { fmtDate, fmtMoney, fmtMonth, fmtNum, fmtNum1, fmtPerMile } from "@/lib/format";
import { fmtDelta, fmtMetric } from "@/lib/metric-format";
import { can } from "@/lib/permissions";
import { periodInput, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { getMetric, laneLabel } from "@/metrics/definitions";
import { entityInfo, EXPLORER, explore, laneNames, marketNames, type ExplorerDim } from "@/metrics/explorer";
import { periodParams, resolvePeriod, toIso } from "@/metrics/period";
import { dataCoverage, filterSql, queryMetrics } from "@/metrics/query";

const BREAKDOWN: Record<ExplorerDim, ExplorerDim> = { lane: "customer", customer: "lane", truck: "lane", driver: "lane", dispatcher: "truck" };
const TILES = ["loads", "revenue", "revenue_per_loaded_mile", "deadhead_pct", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day"];
const WATERFALL_METRICS = ["revenue", "fuel_cost", "driver_pay", "tolls", "maintenance", "variable_cost", "contribution", "fixed_cost", "net_margin", "reposition_in", "reposition_out", "total_miles", "loaded_miles", "next_empty_miles", "loads", "loads_fuel_actual", "loads_driver_pay_actual", "loads_maintenance_actual"];

export async function EntityPage({ slug, dim, rawId, searchParams }: { slug: string; dim: ExplorerDim; rawId: string; searchParams: SP }) {
  const ctx = await requireOrg(slug);
  const cfg = EXPLORER[dim];
  let id = rawId;
  try { id = decodeURIComponent(rawId); } catch { /* keep as given */ }
  const roundTrip = dim === "lane" || dim === "customer";
  const tiles = roundTrip ? [...TILES, "round_trip_margin_per_mile"] : [...TILES, "miles_per_truck_week"];

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const info = await entityInfo(tx, dim, id);
    if (!info) return null;
    const cov = await dataCoverage(tx);
    if (!cov.last) return { info, cov, period: null } as const;
    const period = resolvePeriod(periodInput(searchParams), cov.last);
    const filters = { [dim]: id };
    const end = new Date(`${period.range.to}T00:00:00Z`);
    const trendFrom = toIso(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
    const [kpis, waterfall, trend, breakdown, row, dest, recent] = await Promise.all([
      queryMetrics(tx, { metrics: tiles, dateRange: period.range, compareTo: period.previous, filters }),
      queryMetrics(tx, { metrics: [...WATERFALL_METRICS, "avg_pickup_dwell", "avg_delivery_dwell", "avg_days_to_next_load", "avg_next_empty_miles"], dateRange: period.range, filters }),
      queryMetrics(tx, { metrics: ["loads", "revenue_per_mile", "cost_per_mile", "margin_per_mile", "margin_per_day", "round_trip_margin_per_mile"], dimensions: ["month"], dateRange: { from: trendFrom, to: period.range.to }, filters }),
      queryMetrics(tx, { metrics: ["loads", "revenue", "revenue_per_loaded_mile", "margin_per_mile", "margin_per_day", "round_trip_margin_per_mile"], dimensions: [BREAKDOWN[dim]], dateRange: period.range, filters, orderBy: { metric: "loads" }, limit: 15 }),
      explore(tx, { dim, range: period.range, minLoads: 1 }).then((r) => ({ row: r.rows.find((x) => x.id === id) ?? null, fleet: r.fleet })),
      dim === "lane"
        ? queryMetrics(tx, { metrics: ["loads", "avg_days_to_next_load", "avg_next_empty_miles", "reposition_cost_per_load"], dateRange: period.range, filters: { dest_market: id.split(">")[1]! } })
        : Promise.resolve(null),
      tx.execute(sqlRecent(dim, id, period.range)) as unknown as Promise<RecentLoad[]>,
    ]);
    const names = BREAKDOWN[dim] === "lane" || dim === "lane" ? await marketNames(tx) : null;
    const related = await tx.select().from(insights)
      .where(and(activeWhere(ctx.org.id), eq(insights.entityType, dim), eq(insights.entityId, id)))
      .orderBy(sql`${insights.monthlyImpactCents} desc nulls last`).limit(5);
    return { info, cov, period, kpis: kpis.rows[0]!, wf: waterfall.rows[0]!.values, trend: trend.rows, breakdown: breakdown.rows, row: row.row, fleet: row.fleet, dest: dest?.rows[0]?.values ?? null, recent, names, related };
  });
  if (!data) notFound();
  const { info } = data;
  const base = `/${slug}/profitability/${cfg.path}`;
  if (!data.period) {
    return (<><PageHeader title={info.label} /><EmptyState title="No loads yet" /></>);
  }
  const { cov, period, kpis, wf, trend, breakdown, row, fleet, dest, recent, names, related } = data;
  const pp = periodParams(period.kind, period.range);
  const self = `${base}/${encodeURIComponent(id)}`;
  const loadsHref = hrefWith(`/${slug}/profitability/loads`, { ...pp, [dim]: id });
  const n = wf.loads ?? 0;
  const hideDriverPay = dim === "driver" && !can.viewDriverPay(ctx.role);
  const bdDim = BREAKDOWN[dim];
  const bdLabel = (r: (typeof breakdown)[number]) => {
    const v = r.dims[bdDim] ?? null;
    return bdDim === "lane" ? laneLabel(v) : (r.labels[bdDim] ?? v ?? "—");
  };

  const points: TrendPoint[] = trend.map((r) => ({
    week: r.dims.month!, label: fmtMonth(r.dims.month!),
    revenue: r.values.revenue_per_mile == null ? null : r.values.revenue_per_mile / 100,
    cost: r.values.cost_per_mile == null ? null : r.values.cost_per_mile / 100,
  }));

  return (
    <>
      <Link href={hrefWith(base, pp)} className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" aria-hidden />All {cfg.plural.toLowerCase()}</Link>
      <PageHeader
        title={info.label}
        description={<>{info.sublabel && <span className="block font-medium text-text">{info.sublabel}</span>}{cfg.noun} · {period.label}, compared with {period.previousLabel}. Loads through {fmtDate(cov.last)}.</>}
        actions={<PeriodPicker path={self} period={period} asOf={cov.last!} />}
      />
      {dim === "lane" && <LaneTabs slug={slug} active="lanes" query={pp} />}

      <dl className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {info.facts.map(([k, v]) => <div key={k}><dt className="inline text-muted">{k}: </dt><dd className="inline first-letter:uppercase">{v}</dd></div>)}
        {row?.extras.days_to_pay != null && <div><dt className="inline text-muted">Days to pay: </dt><dd className="inline">{Math.round(row.extras.days_to_pay)} <span className="text-muted" title={row.extraNotes.days_to_pay}>(last six months)</span></dd></div>}
        {row?.extras.rate_vs_lanes != null && <div><dt className="inline text-muted">Rate vs same lanes: </dt><dd className={cn("inline", row.extras.rate_vs_lanes < -0.05 && "text-bad")}>{fmtCell("rate_vs_lanes", row)}</dd></div>}
      </dl>
      {row && row.flags.length > 0 && <FlagList flags={row.flags} className="mb-4 text-sm" />}

      {n === 0 ? (
        <EmptyState title={`No loads in ${period.label}`}>Pick another period above; this {cfg.noun.toLowerCase()} has loads in other periods.</EmptyState>
      ) : (
        <>
          <section aria-label="Headline numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {tiles.map((k) => {
              const m = getMetric(k);
              const v = kpis.values[k], p = kpis.previous?.[k];
              return <Kpi key={k} title={m.label} value={signed(m.unit, v)} delta={fmtDelta(m.unit, m.better, v, p)} previous={`${signed(m.unit, p)} in ${period.previousLabel}; fleet ${signed(m.unit, fleet[k])}`} help={m.description} href={k === "loads" ? loadsHref : undefined} />;
            })}
          </section>

          <div className="mt-5 grid items-start gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title="Where the money goes" description={`${fmtNum(n)} loads, ${fmtNum(wf.total_miles)} miles in ${period.label}`} />
              <CardBody>
                <Waterfall
                  miles={wf.total_miles}
                  steps={marginSteps(wf, {
                    hideDriverPay, roundTrip,
                    estimated: { fuel: (wf.loads_fuel_actual ?? 0) < n, driver: (wf.loads_driver_pay_actual ?? 0) < n, maintenance: (wf.loads_maintenance_actual ?? 0) < n },
                  })}
                />
                {roundTrip && (
                  <p className="mt-3 text-xs text-muted">
                    Round-trip margin swaps the cost of reaching each load&apos;s pickup for the cost of getting the truck to its next load after delivery:
                    {" "}{fmtNum(wf.avg_next_empty_miles)} empty miles and {fmtNum1(wf.avg_days_to_next_load)} days per load on average.
                  </p>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Last twelve months" description="Revenue and cost per mile by month of delivery" />
              <CardBody>
                <TrendChart data={points} tooltipPrefix="" />
                <table className="num mt-3 w-full text-xs">
                  <thead className="text-left text-muted"><tr><th className="py-1 font-normal">Month</th><th className="py-1 text-right font-normal">Loads</th><th className="py-1 text-right font-normal">Margin / mi</th><th className="py-1 text-right font-normal">Margin / day</th>{roundTrip && <th className="py-1 text-right font-normal">Round-trip / mi</th>}</tr></thead>
                  <tbody>
                    {trend.slice().reverse().map((r) => (
                      <tr key={r.dims.month} className="border-t border-border">
                        <td className="py-1">{fmtMonth(r.dims.month!)}</td>
                        <td className="py-1 text-right">{fmtNum(r.values.loads)}</td>
                        <td className={cn("py-1 text-right", (r.values.margin_per_mile ?? 0) < 0 && "text-bad")}>{signed("cents_per_mile", r.values.margin_per_mile)}</td>
                        <td className={cn("py-1 text-right", (r.values.margin_per_day ?? 0) < 0 && "text-bad")}>{signed("cents_per_day", r.values.margin_per_day)}</td>
                        {roundTrip && <td className={cn("py-1 text-right", (r.values.round_trip_margin_per_mile ?? 0) < 0 && "text-bad")}>{signed("cents_per_mile", r.values.round_trip_margin_per_mile)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardBody>
            </Card>
          </div>

          {dim === "lane" && (
            <Card className="mt-4">
              <CardHeader title="At each end" description="Time at the stops of this lane, and what happens to trucks after delivering in the destination market (all lanes into it)"
                action={<Link href={hrefWith(`/${slug}/profitability/lanes/destinations`, pp)} className="text-xs font-medium text-brand">All destinations</Link>} />
              <CardBody>
                <dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-5">
                  <Stat k="Average time at pickup" v={wf.avg_pickup_dwell == null ? "—" : `${fmtNum1(wf.avg_pickup_dwell)} h`} />
                  <Stat k="Average time at delivery" v={wf.avg_delivery_dwell == null ? "—" : `${fmtNum1(wf.avg_delivery_dwell)} h`} />
                  <Stat k={`Days to next load after ${names?.get(id.split(">")[1]!) ?? "destination"}`} v={`${fmtNum1(dest?.avg_days_to_next_load)} days`} />
                  <Stat k="Empty miles to next load" v={fmtNum(dest?.avg_next_empty_miles)} />
                  <Stat k="Cost after each delivery" v={fmtMoney(dest?.reposition_cost_per_load)} />
                </dl>
              </CardBody>
            </Card>
          )}

          <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
            <Card className="overflow-x-auto">
              <CardHeader title={`By ${EXPLORER[bdDim].noun.toLowerCase()}`} description={`The ${Math.min(15, breakdown.length)} busiest in ${period.label}`} />
              <table className="num w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2 font-medium">{EXPLORER[bdDim].noun}</th><th className="px-2 py-2 text-right font-medium">Loads</th><th className="px-2 py-2 text-right font-medium">Rev / loaded mi</th><th className="px-2 py-2 text-right font-medium">Margin / mi</th><th className="px-4 py-2 text-right font-medium">Margin / day</th></tr></thead>
                <tbody>
                  {breakdown.map((r) => {
                    const v = r.dims[bdDim];
                    return (
                      <tr key={v ?? "none"} className="border-t border-border">
                        <td className="max-w-64 truncate px-4 py-1.5">
                          {v ? <Link href={hrefWith(entityHref(slug, bdDim, v), pp)} className="hover:text-brand hover:underline">{bdLabel(r)}</Link> : bdLabel(r)}
                          {bdDim === "lane" && names && <span className="block truncate text-xs text-muted">{laneNames(v ?? null, names)}</span>}
                        </td>
                        <td className="px-2 py-1.5 text-right">{fmtNum(r.values.loads)}</td>
                        <td className="px-2 py-1.5 text-right">{fmtPerMile(r.values.revenue_per_loaded_mile)}</td>
                        <td className={cn("px-2 py-1.5 text-right", (r.values.margin_per_mile ?? 0) < 0 && "text-bad")}>{signed("cents_per_mile", r.values.margin_per_mile)}</td>
                        <td className={cn("px-4 py-1.5 text-right", (r.values.margin_per_day ?? 0) < 0 && "text-bad")}>{signed("cents_per_day", r.values.margin_per_day)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>

            <Card className="overflow-x-auto">
              <CardHeader title="Loads" description="Most recent first" action={<Link href={loadsHref} className="text-xs font-medium text-brand">All {fmtNum(n)} loads</Link>} />
              <table className="num w-full text-sm">
                <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2 font-medium">Delivered</th><th className="px-2 py-2 font-medium">Load #</th><th className="px-2 py-2 font-medium">{dim === "lane" ? "Customer" : "Lane"}</th><th className="px-2 py-2 text-right font-medium">Revenue</th><th className="px-4 py-2 text-right font-medium">Net margin</th></tr></thead>
                <tbody>
                  {recent.map((l) => (
                    <tr key={l.load_id} className="border-t border-border">
                      <td className="whitespace-nowrap px-4 py-1.5">{fmtDate(l.delivery_date)}</td>
                      <td className="px-2 py-1.5"><Link href={`/${slug}/profitability/loads/${l.load_id}`} className="hover:text-brand hover:underline">{l.reference}</Link></td>
                      <td className="max-w-48 truncate px-2 py-1.5">{dim === "lane" ? (l.customer ?? "—") : laneLabel(l.lane)}</td>
                      <td className="px-2 py-1.5 text-right">{fmtMoney(l.revenue_cents)}</td>
                      <td className={cn("px-4 py-1.5 text-right", l.net_margin_cents < 0 && "text-bad")}>{signed("cents", l.net_margin_cents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </>
      )}

      <Card className="mt-4">
        <CardHeader title="Related insights" />
        <CardBody>
          {related.length === 0 ? (
            <p className="text-sm text-muted">No open findings about this {cfg.noun.toLowerCase()}. The Insight Engine lists problems here with their cost in dollars and a recommended action.</p>
          ) : (
            <ul className="divide-y divide-border">
              {related.map((i) => (
                <li key={i.id}>
                  <Link href={`/${slug}/insights/${i.id}`} className="flex justify-between gap-4 py-2 text-sm hover:text-brand">
                    <div><p className="font-medium">{i.title}</p><p className="text-muted">{i.action}</p></div>
                    <span className="num whitespace-nowrap font-medium">{impactText(i, true)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return <div><dt className="text-xs text-muted">{k}</dt><dd className="num text-lg font-semibold">{v}</dd></div>;
}

/** Metric value with a real minus sign for losses. */
function signed(unit: Parameters<typeof fmtMetric>[0], v: number | null | undefined) {
  if (v != null && v < 0 && (unit === "cents" || unit === "cents_per_mile" || unit === "cents_per_day")) return `−${fmtMetric(unit, -v)}`;
  return fmtMetric(unit, v);
}

type RecentLoad = { load_id: string; reference: string; delivery_date: string; customer: string | null; lane: string | null; revenue_cents: number; net_margin_cents: number };

function sqlRecent(dim: ExplorerDim, id: string, range: { from: string; to: string }) {
  return sql`
    select f.load_id, l.reference, f.delivery_date::text as delivery_date, c.name as customer, f.lane,
      f.revenue_cents::float8 as revenue_cents, f.net_margin_cents::float8 as net_margin_cents
    from fact_load f join loads l on l.id = f.load_id left join customers c on c.id = f.customer_id
    where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
      and f.delivery_date between ${range.from}::date and ${range.to}::date and ${sql.join(filterSql({ [dim]: id }), sql` and `)}
    order by f.delivery_date desc, l.reference desc limit 10`;
}
