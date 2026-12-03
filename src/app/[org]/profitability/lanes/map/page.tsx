/**
 * Network map (PLAN.md 5.4): the period's lanes between markets, coloured by round-trip or load margin per mile,
 * with trap markets ringed, and the same lanes as a table underneath.
 */
import Link from "next/link";
import { withOrg } from "@/db/client";
import { entityHref } from "@/components/app/explorer-page";
import { LaneTabs } from "@/components/app/lane-tabs";
import { hrefWith, PeriodPicker } from "@/components/app/period-picker";
import { NetworkMap } from "@/components/charts/network-map";
import { Button } from "@/components/ui/button";
import { Card, CardBody, EmptyState, PageHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { fmtDate, fmtMoney, fmtNum, fmtPerMile } from "@/lib/format";
import { one, periodInput, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { laneLabel } from "@/metrics/definitions";
import { networkData } from "@/metrics/lanes";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { dataCoverage } from "@/metrics/query";

export const metadata = { title: "Network map" };

const signed = (c: number | null) => (c == null ? "—" : c < 0 ? `−${fmtPerMile(-c)}` : fmtPerMile(c));

export default async function MapPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const by = one(sp.by) === "load" ? "load" : "round_trip";
  const minRaw = Number(one(sp.min));

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    const period = resolvePeriod({ ...periodInput(sp), period: one(sp.period) ?? "quarter" }, cov.last);
    // Default threshold scales with the period: about four loads a month.
    const days = (Date.parse(period.range.to) - Date.parse(period.range.from)) / 86_400_000 + 1;
    const min = Number.isFinite(minRaw) && minRaw > 0 ? minRaw : Math.max(3, Math.round((days / 30) * 4));
    return { cov, period, min, ...(await networkData(tx, period.range, min)) };
  });
  const base = `/${slug}/profitability/lanes/map`;
  if (!data) return (<><PageHeader title="Network map" /><LaneTabs slug={slug} active="map" /><EmptyState title="No loads yet" /></>);
  const { cov, period, min, markets, lanes, destinations } = data;
  const pp = periodParams(period.kind, period.range);
  const traps = destinations.rows.filter((d) => d.trap);
  const table = lanes.slice().sort((a, b) => b.loads - a.loads);

  return (
    <>
      <PageHeader
        title="Network map"
        description={<>Lanes with at least {min} loads delivered {period.kind === "month" || period.kind === "quarter" ? "in " : ""}{period.label}. Line width is loads; colour is {by === "round_trip" ? "round-trip margin per mile (counting the trip to the next load)" : "margin per mile of the loads themselves"}. Loads through {fmtDate(cov.last)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={cov.last!} keep={{ by, min: Number.isFinite(minRaw) && minRaw > 0 ? String(minRaw) : undefined }} />}
      />
      <LaneTabs slug={slug} active="map" query={pp} />

      <form method="get" action={base} className="mb-3 flex flex-wrap items-end gap-2 text-sm">
        {Object.entries(pp).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="text-xs text-muted"><span className="mb-1 block">Colour by</span>
          <Select name="by" defaultValue={by}><option value="round_trip">Round-trip margin</option><option value="load">Load margin</option></Select>
        </label>
        <label className="text-xs text-muted"><span className="mb-1 block">Lanes with at least</span>
          <Select name="min" defaultValue={String(min)}>{[...new Set([3, 5, 10, 20, 40, min])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} loads</option>)}</Select>
        </label>
        <Button type="submit" variant="secondary">Apply</Button>
      </form>

      <Card>
        <CardBody>
          <NetworkMap
            markets={markets.filter((m) => lanes.some((l) => l.origin === m.code || l.dest === m.code) || m.trap)}
            lanes={lanes} by={by}
            laneHref={(lane) => hrefWith(entityHref(slug, "lane", lane), pp)}
            marketHref={(code) => hrefWith(`/${slug}/profitability/lanes`, { ...pp, q: code, min: "1" })}
          />
          <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted" aria-label="Legend">
            <li className="flex items-center gap-1.5"><span className="inline-block h-1 w-6 rounded bg-good" aria-hidden />Makes money (over 5¢/mi)</li>
            <li className="flex items-center gap-1.5"><span className="inline-block h-0 w-6 border-t-2 border-dashed border-bad" aria-hidden />Loses money (dashed)</li>
            <li className="flex items-center gap-1.5"><span className="inline-block h-1 w-6 rounded bg-muted" aria-hidden />About break-even</li>
            <li className="flex items-center gap-1.5"><span className="inline-block h-3 w-3 rounded-full border-2 border-bad" aria-hidden />Costly to leave: trucks wait or drive far empty after delivering</li>
          </ul>
        </CardBody>
      </Card>

      {traps.length > 0 && (
        <p className="mt-3 text-sm">
          <span className="font-medium text-bad">Costly to leave: </span>
          {traps.map((t, i) => (
            <span key={t.code}>{i > 0 && "; "}{t.name} ({fmtMoney(t.values.reposition_cost_per_load)} per delivery to reach the next load, {fmtMoney(t.extraCost)} above the fleet average in {period.label})</span>
          ))}.{" "}
          <Link href={hrefWith(`/${slug}/profitability/lanes/destinations`, pp)} className="text-brand hover:underline">See destinations</Link>
        </p>
      )}

      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium">Show the {fmtNum(lanes.length)} lanes as a table</summary>
        <Card className="mt-2 overflow-x-auto">
          <table className="num w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="px-3 py-2 font-medium">Lane</th><th className="px-2 py-2 text-right font-medium">Loads</th><th className="px-2 py-2 text-right font-medium">Margin / mi</th><th className="px-2 py-2 text-right font-medium">Round-trip / mi</th><th className="px-3 py-2 text-right font-medium">Margin / day</th></tr></thead>
            <tbody>
              {table.map((l) => (
                <tr key={l.lane} className="border-t border-border">
                  <td className="px-3 py-1.5"><Link href={hrefWith(entityHref(slug, "lane", l.lane), pp)} className="hover:text-brand hover:underline">{laneLabel(l.lane)}</Link> <span className="text-xs text-muted">{l.label}</span></td>
                  <td className="px-2 py-1.5 text-right">{fmtNum(l.loads)}</td>
                  <td className={cn("px-2 py-1.5 text-right", (l.marginPerMile ?? 0) < 0 && "text-bad")}>{signed(l.marginPerMile)}</td>
                  <td className={cn("px-2 py-1.5 text-right", (l.roundTripPerMile ?? 0) < 0 && "text-bad", by === "round_trip" && "font-medium")}>{signed(l.roundTripPerMile)}</td>
                  <td className={cn("px-3 py-1.5 text-right", (l.marginPerDay ?? 0) < 0 && "text-bad")}>{l.marginPerDay == null ? "—" : `${l.marginPerDay < 0 ? "−" : ""}${fmtMoney(Math.abs(l.marginPerDay))}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </details>
      <p className="mt-2 text-xs text-muted">Hover a line or market for its numbers; click to open it.</p>
    </>
  );
}
