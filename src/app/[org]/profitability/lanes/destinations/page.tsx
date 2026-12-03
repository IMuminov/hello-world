/**
 * Destination value (PLAN.md 5.4): "what happens after we deliver there". For each destination market, how long
 * trucks waited and how far they drove empty to their next load, what that cost, and the rate on the loads they took
 * out. Trap markets, where that cost is well above the fleet's, are called out first with their extra cost.
 */
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { withOrg } from "@/db/client";
import { LaneTabs } from "@/components/app/lane-tabs";
import { hrefWith, PeriodPicker } from "@/components/app/period-picker";
import { SortHeader } from "@/components/app/sort-header";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { fmtDate, fmtMoney, fmtNum, fmtNum1, fmtPct, fmtPerMile } from "@/lib/format";
import { one, periodInput, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { destinationValue, TRAP_COST_RATIO, type Destination } from "@/metrics/lanes";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { dataCoverage } from "@/metrics/query";

export const metadata = { title: "Destinations" };

const COLS: { key: string; label: string; get: (d: Destination) => number | null; help: string }[] = [
  { key: "loads", label: "Deliveries", get: (d) => d.values.loads ?? null, help: "Loads delivered in this market in the period." },
  { key: "days", label: "Days to next load", get: (d) => d.values.avg_days_to_next_load ?? null, help: "Average days from delivery to the truck's next pickup." },
  { key: "empty", label: "Empty miles to next", get: (d) => d.values.avg_next_empty_miles ?? null, help: "Average empty miles from delivery to the next pickup." },
  { key: "cost", label: "Cost after delivery", get: (d) => d.values.reposition_cost_per_load ?? null, help: "Cost of those empty miles and days, per delivery." },
  { key: "rate_in", label: "Rate in", get: (d) => d.values.revenue_per_loaded_mile ?? null, help: "Revenue per loaded mile on loads delivered here." },
  { key: "rate_out", label: "Rate out", get: (d) => d.outboundRate, help: "Revenue per loaded mile on the trucks' next loads." },
  { key: "margin", label: "Margin / mi", get: (d) => d.values.margin_per_mile ?? null, help: "Net margin per mile of the loads delivered here." },
  { key: "round_trip", label: "Round-trip / mi", get: (d) => d.values.round_trip_margin_per_mile ?? null, help: "Margin per mile once the trip to the next load is counted." },
  { key: "dwell", label: "Time at delivery", get: (d) => d.values.avg_delivery_dwell ?? null, help: "Average hours on site at delivery stops." },
];

const signed = (c: number | null | undefined, f: (x: number) => string) => (c == null ? "—" : c < 0 ? `−${f(-c)}` : f(c));

export default async function DestinationsPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const minRaw = Number(one(sp.min));
  const min = Number.isFinite(minRaw) && minRaw > 0 ? minRaw : 10;
  const sort = COLS.some((c) => c.key === one(sp.sort)) ? one(sp.sort)! : "cost";
  const dir = one(sp.dir) === "asc" ? "asc" : "desc";

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    const period = resolvePeriod(periodInput(sp), cov.last);
    return { cov, period, ...(await destinationValue(tx, period.range, min)) };
  });
  const base = `/${slug}/profitability/lanes/destinations`;
  if (!data) return (<><PageHeader title="Destinations" /><LaneTabs slug={slug} active="destinations" /><EmptyState title="No loads yet" /></>);
  const { cov, period, fleet, rows } = data;
  const pp = periodParams(period.kind, period.range);
  const col = COLS.find((c) => c.key === sort)!;
  const sorted = rows.slice().sort((a, b) => {
    const x = col.get(a), y = col.get(b);
    if (x == null) return 1;
    if (y == null) return -1;
    return dir === "asc" ? x - y : y - x;
  });
  const traps = rows.filter((r) => r.trap).sort((a, b) => b.extraCost - a.extraCost);
  const state = { ...pp, min: String(min), sort, dir };
  const sortHref = (k: string) => hrefWith(base, { ...state, sort: k, dir: sort === k && dir === "desc" ? "asc" : "desc" });
  const marketLanesHref = (code: string) => hrefWith(`/${slug}/profitability/lanes`, { ...pp, q: code, min: "1", sort: "loads" });

  return (
    <>
      <PageHeader
        title="Destinations"
        description={<>What happens after a truck delivers in each market: how long until its next load, how far it drives empty to reach it, and what that costs. Delivered {period.kind === "month" || period.kind === "quarter" ? "in " : ""}{period.label}; loads through {fmtDate(cov.last)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={cov.last!} keep={{ min: String(min), sort, dir }} />}
      />
      <LaneTabs slug={slug} active="destinations" query={pp} />

      <Card className="mb-4">
        <CardHeader title="Markets that are costly to leave" description={`After a delivery here, getting the truck to its next load cost at least ${TRAP_COST_RATIO}× the fleet average of ${fmtMoney(fleet.reposition_cost_per_load)} (${fmtNum1(fleet.avg_days_to_next_load)} days, ${fmtNum(fleet.avg_next_empty_miles)} empty miles).`} />
        <CardBody>
          {traps.length === 0 ? (
            <p className="text-sm text-muted">No destination with at least {min} deliveries stands out in {period.label}.</p>
          ) : (
            <ul className="grid gap-3 md:grid-cols-2">
              {traps.map((t) => (
                <li key={t.code} className="rounded-md border border-bad/40 p-3">
                  <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4 text-bad" aria-hidden />{t.name}</p>
                  <p className="mt-1 text-sm">After {fmtNum(t.values.loads)} deliveries, {t.reasons.join(", ") || "the trip to the next load cost far more than usual"}.</p>
                  <p className="num mt-1 text-sm">
                    <span className="font-medium text-bad">{fmtMoney(t.values.reposition_cost_per_load)}</span> per delivery against {fmtMoney(fleet.reposition_cost_per_load)} for the fleet:
                    {" "}<span className="font-medium text-bad">{fmtMoney(t.extraCost)} extra</span> in {period.label}.
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Next loads usually picked up in {t.nextOrigins.map((o) => `${o.name} (${fmtPct(o.share, 0)})`).join(", ") || "—"}.
                    {" "}Price loads into {t.name} for the trip back, or pair them with a reload. <Link href={marketLanesHref(t.code)} className="text-brand hover:underline">Lanes into and out of {t.code}</Link>
                  </p>
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>

      <form method="get" action={base} className="mb-3 flex items-end gap-2 text-sm">
        {Object.entries({ ...pp, sort, dir }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="text-xs text-muted"><span className="mb-1 block">At least</span>
          <Select name="min" defaultValue={String(min)}>{[3, 5, 10, 20, 50].map((n) => <option key={n} value={n}>{n} deliveries</option>)}</Select>
        </label>
        <Button type="submit" variant="secondary">Apply</Button>
      </form>

      <Card className="overflow-x-auto">
        <table className="num w-full min-w-[1050px] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted">
            <tr>
              <th className="px-3 py-2 font-medium">Destination market</th>
              {COLS.map((c) => <SortHeader key={c.key} active={sort === c.key} dir={dir} href={sortHref(c.key)} title={c.help} right>{c.label}</SortHeader>)}
              <th className="px-3 py-2 font-medium">Next pickups in</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border bg-surface-2/60 font-medium">
              <td className="px-3 py-1.5">All markets</td>
              <td className="px-2 py-1.5 text-right">{fmtNum(fleet.loads)}</td>
              <td className="px-2 py-1.5 text-right">{fmtNum1(fleet.avg_days_to_next_load)}</td>
              <td className="px-2 py-1.5 text-right">{fmtNum(fleet.avg_next_empty_miles)}</td>
              <td className="px-2 py-1.5 text-right">{fmtMoney(fleet.reposition_cost_per_load)}</td>
              <td className="px-2 py-1.5 text-right">{fmtPerMile(fleet.revenue_per_loaded_mile)}</td>
              <td className="px-2 py-1.5 text-right" />
              <td className="px-2 py-1.5 text-right">{signed(fleet.margin_per_mile, fmtPerMile)}</td>
              <td className="px-2 py-1.5 text-right">{signed(fleet.round_trip_margin_per_mile, fmtPerMile)}</td>
              <td className="px-2 py-1.5 text-right">{fleet.avg_delivery_dwell == null ? "—" : `${fmtNum1(fleet.avg_delivery_dwell)} h`}</td>
              <td />
            </tr>
            {sorted.map((d) => {
              const v = d.values;
              return (
                <tr key={d.code} className={cn("border-b border-border last:border-0 hover:bg-surface-2", d.trap && "bg-bad/5")}>
                  <td className="px-3 py-1.5">
                    <Link href={marketLanesHref(d.code)} className="font-medium hover:text-brand hover:underline">{d.name}</Link>
                    {d.trap && <span className="ml-1.5 inline-flex items-center gap-0.5 text-xs text-bad"><AlertTriangle className="h-3 w-3" aria-hidden />costly to leave</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right">{fmtNum(v.loads)}</td>
                  <td className={cn("px-2 py-1.5 text-right", d.trap && (v.avg_days_to_next_load ?? 0) >= (fleet.avg_days_to_next_load ?? 0) * 1.3 && "font-medium text-bad")}>{fmtNum1(v.avg_days_to_next_load)}</td>
                  <td className={cn("px-2 py-1.5 text-right", d.trap && (v.avg_next_empty_miles ?? 0) >= (fleet.avg_next_empty_miles ?? 0) * 1.5 && "font-medium text-bad")}>{fmtNum(v.avg_next_empty_miles)}</td>
                  <td className={cn("px-2 py-1.5 text-right", d.trap && "font-medium text-bad")}>{fmtMoney(v.reposition_cost_per_load)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtPerMile(v.revenue_per_loaded_mile)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtPerMile(d.outboundRate)}</td>
                  <td className={cn("px-2 py-1.5 text-right", (v.margin_per_mile ?? 0) < 0 && "text-bad")}>{signed(v.margin_per_mile, fmtPerMile)}</td>
                  <td className={cn("px-2 py-1.5 text-right", (v.round_trip_margin_per_mile ?? 0) < 0 && "text-bad")}>{signed(v.round_trip_margin_per_mile, fmtPerMile)}</td>
                  <td className="px-2 py-1.5 text-right">{v.avg_delivery_dwell == null ? "—" : `${fmtNum1(v.avg_delivery_dwell)} h`}</td>
                  <td className="max-w-56 truncate px-3 py-1.5 text-xs text-muted">{d.nextOrigins.map((o) => `${o.code} ${fmtPct(o.share, 0)}`).join(" · ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">
        From your own loads: each delivery is followed to the same truck&apos;s next load. Deliveries with no next load yet use the market&apos;s average.
        Markets with fewer than {min} deliveries in the period are left out. <Link href={hrefWith(`/${slug}/profitability/lanes`, pp)} className="text-brand hover:underline">Back to lanes</Link>
      </p>
    </>
  );
}
