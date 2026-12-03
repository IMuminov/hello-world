/**
 * Fuel and Idle (PLAN.md 5.8): idle hours and their cost by truck, fuel economy by model and truck, and the price
 * paid for diesel against the fleet's own purchases in the same week and region (and EIA retail when loaded), by
 * driver and by fuel-stop chain, with card anomalies. From src/metrics/operations.ts.
 */
import Link from "next/link";
import { withOrg } from "@/db/client";
import { NeedsData, OpsTabs, SortedTable, Stat, StatGrid, opsPeriodInput, type Col } from "@/components/app/ops";
import { PeriodPicker, hrefWith } from "@/components/app/period-picker";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { fmtDate, fmtDateTime, fmtMoney, fmtNum, fmtNum1, fmtPct } from "@/lib/format";
import { one, type SP } from "@/lib/search-params";
import { FeatureLocked } from "@/components/app/billing";
import { hasFeature } from "@/billing/plans";
import { orgAccess } from "@/billing/access";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { getCostModel } from "@/metrics/facts";
import {
  fuelByModel, fuelIdleByTruck, fuelPurchases, MIN_ELD_DAYS, operationsData, BENCHMARK_MIN_PURCHASES,
  type DriverFuel, type TruckFuelIdle,
} from "@/metrics/operations";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { FUEL_PREMIUM_CENTS, IDLE_MIN_POINTS, IDLE_RATIO, TRUCK_MPG_RATIO } from "@/insights/operations-detectors";

export const metadata = { title: "Fuel & Idle" };

const TABS: [string, string][] = [["idle", "Idle"], ["mpg", "Fuel economy"], ["purchases", "Fuel purchases"]];
const cpg = (c: number | null | undefined) => (c == null ? "—" : `$${(c / 100).toFixed(3)}`);
const cents = (c: number | null | undefined) => (c == null ? "—" : `${c < 0 ? "−" : "+"}${Math.abs(c).toFixed(1)}¢`);

export default async function FuelPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  if (!hasFeature(orgAccess(ctx), "operations")) return (<><PageHeader title="Fuel & Idle" /><FeatureLocked feature="operations" slug={slug} title="Fuel & Idle" /></>);
  const tab = TABS.some(([k]) => k === one(sp.tab)) ? one(sp.tab)! : "idle";
  const base = `/${slug}/operations/fuel`;

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const has = await operationsData(tx);
    if (!has.last_day || (!has.eld && !has.fuel)) return { has, view: null };
    const period = resolvePeriod(opsPeriodInput(sp), has.last_day);
    const model = await getCostModel(tx, ctx.org.id);
    const r = period.range;
    if (tab === "purchases") return { has, period, model, view: { kind: "purchases" as const, fp: await fuelPurchases(tx, r) } };
    const fi = await fuelIdleByTruck(tx, r, model);
    if (tab === "mpg") return { has, period, model, view: { kind: "mpg" as const, fi, models: await fuelByModel(tx, r, model) } };
    return { has, period, model, view: { kind: "idle" as const, fi } };
  });
  if (!data.view || !("period" in data)) {
    return (<><PageHeader title="Fuel & Idle" />
      <NeedsData slug={slug} title="No ELD or fuel-card data yet">Idle and fuel economy need daily engine hours, idle hours and fuel used from an ELD (Motive, Samsara or an idle report). Price analysis needs fuel-card transactions.</NeedsData></>);
  }
  const { has, period, model, view } = data;
  const pp = periodParams(period.kind, period.range);
  const keep = { ...pp, tab };

  return (
    <>
      <PageHeader
        title="Fuel & Idle"
        description={<>Idle, fuel economy and the price paid for diesel, {period.label}. Data through {fmtDate(has.last_day)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={has.last_day!} keep={{ tab }} />}
      />
      <OpsTabs base={base} tabs={TABS} active={tab} query={pp} />

      {view.kind === "idle" && (() => {
        const { fi } = view;
        const f = fi.fleet;
        const med = f.medianIdlePct;
        const outlier = (t: TruckFuelIdle) => med != null && t.eldDays >= MIN_ELD_DAYS && t.idlePct != null && t.idlePct >= med * IDLE_RATIO && t.idlePct - med >= IDLE_MIN_POINTS;
        const cols: Col<TruckFuelIdle>[] = [
          { key: "unit", label: "Truck", get: (t) => t.unit, fmt: (t) => (<><Link href={hrefWith(`/${slug}/profitability/trucks/${t.truckId}`, pp)} className="font-medium hover:text-brand hover:underline">{t.unit}</Link><span className="ml-2 text-xs text-muted">{[t.model, t.driver].filter(Boolean).join(" · ")}</span></>) },
          { key: "days", label: "ELD days", get: (t) => t.eldDays, fmt: (t) => fmtNum(t.eldDays) },
          { key: "engine", label: "Engine hours", get: (t) => t.engineHours, fmt: (t) => fmtNum(t.engineHours) },
          { key: "idle", label: "Idle hours", get: (t) => t.idleHours, fmt: (t) => fmtNum(t.idleHours) },
          { key: "idle_pct", label: "Idle %", get: (t) => t.idlePct, fmt: (t) => fmtPct(t.idlePct, 0), tone: (t) => (outlier(t) ? "bad" : null), help: "Idle hours ÷ engine hours." },
          { key: "cost", label: "Idle cost", get: (t) => t.idleCostCents, fmt: (t) => fmtMoney(t.idleCostCents), help: `Idle hours × ${model.idleGallonsPerHour} gal/h × the price the truck paid.` },
          { key: "excess", label: "Above median", get: (t) => t.excessIdleCents, fmt: (t) => (t.excessIdleCents > 0 ? fmtMoney(t.excessIdleCents) : "—"), tone: (t) => (outlier(t) ? "bad" : null), help: "Idle hours beyond the fleet's median idle share, in dollars." },
        ];
        return (
          <>
            <StatGrid>
              <Stat label="Idle share of engine hours" value={fmtPct(f.idlePct, 0)} sub={`median truck ${fmtPct(med, 0)}`} />
              <Stat label="Idle hours" value={fmtNum(f.idleHours)} sub={`${fmtNum(f.idleHours * f.idleGallonsPerHour)} gallons`} />
              <Stat label="Idle cost" value={fmtMoney(f.idleCostCents)} sub={`at ${model.idleGallonsPerHour} gal/h`} />
              <Stat label="Idle above the median" value={fmtMoney(f.excessIdleCents)} tone={f.excessIdleCents > 0 ? "bad" : undefined} sub="what trucks above the median idle share cost beyond it" />
              <Stat label="Diesel price paid" value={cpg(f.ppg)} sub="per gallon" />
            </StatGrid>
            {!has.eld ? <NeedsData slug={slug} title="No ELD data">Idle needs daily engine and idle hours from an ELD.</NeedsData> : (
              <>
                <SortedTable rows={fi.trucks} cols={cols} sp={sp} base={base} keep={keep} rowKey={(t) => t.truckId} defaultSort="excess" highlight={outlier} />
                <p className="mt-2 text-xs text-muted">Highlighted: at least {MIN_ELD_DAYS} ELD days and an idle share {IDLE_RATIO}× the fleet median and {IDLE_MIN_POINTS * 100} points above it (the Insight Engine raises these). The burn rate per idle hour is set in Settings → Cost model.</p>
              </>
            )}
          </>
        );
      })()}

      {view.kind === "mpg" && (() => {
        const { fi, models } = view;
        const below = (t: TruckFuelIdle) => t.drivingMpg != null && t.peerMpg != null && t.eldDays >= MIN_ELD_DAYS && t.drivingMpg <= t.peerMpg * TRUCK_MPG_RATIO;
        const cols: Col<TruckFuelIdle>[] = [
          { key: "unit", label: "Truck", get: (t) => t.unit, fmt: (t) => (<><Link href={hrefWith(`/${slug}/profitability/trucks/${t.truckId}`, pp)} className="font-medium hover:text-brand hover:underline">{t.unit}</Link><span className="ml-2 text-xs text-muted">{[t.make, t.model, t.year].filter(Boolean).join(" ")}</span></>) },
          { key: "miles", label: "Miles", get: (t) => t.miles, fmt: (t) => fmtNum(t.miles) },
          { key: "gallons", label: "Gallons", get: (t) => t.gallons, fmt: (t) => fmtNum(t.gallons) },
          { key: "mpg", label: "MPG", get: (t) => t.mpg, fmt: (t) => fmtNum1(t.mpg), help: "ELD miles ÷ fuel used, idle included." },
          { key: "driving", label: "Driving MPG", get: (t) => t.drivingMpg, fmt: (t) => fmtNum1(t.drivingMpg), tone: (t) => (below(t) ? "bad" : null), help: "Idle fuel taken out, so idling does not read as poor economy." },
          { key: "peer", label: "Same model", get: (t) => t.peerMpg, fmt: (t) => fmtNum1(t.peerMpg), help: "Median driving MPG of the other trucks of the same make and model." },
        ];
        const rest = models.reduce((s, m) => s + m.gallons, 0);
        return (
          <>
            <Card className="mb-4 overflow-x-auto">
              <CardHeader title="By truck model" description="Fuel economy and repair cost per mile against the rest of the fleet. Repairs are from maintenance records in the period." />
              <table className="num w-full min-w-[900px] text-sm">
                <thead className="border-b border-border text-left text-xs text-muted"><tr>
                  <th className="px-3 py-2 font-medium">Model</th><th className="px-2 py-2 text-right font-medium">Trucks</th><th className="px-2 py-2 text-right font-medium">Avg year</th>
                  <th className="px-2 py-2 text-right font-medium">Miles</th><th className="px-2 py-2 text-right font-medium">MPG</th><th className="px-2 py-2 text-right font-medium">Rest of fleet</th>
                  <th className="px-2 py-2 text-right font-medium">Extra fuel</th><th className="px-2 py-2 text-right font-medium">Repairs / mi</th><th className="px-2 py-2 text-right font-medium">Rest of fleet</th><th className="px-2 py-2 text-right font-medium">Repairs / mi, 1st → 2nd half</th>
                </tr></thead>
                <tbody>{models.map((m) => {
                  const bad = m.mpg != null && m.restMpg != null && m.mpg <= m.restMpg * 0.92;
                  return (
                    <tr key={m.label} className={cn("border-b border-border last:border-0", bad && "bg-bad/5")}>
                      <td className="px-3 py-1.5 font-medium">{m.label}</td>
                      <td className="px-2 py-1.5 text-right">{fmtNum(m.trucks)}</td>
                      <td className="px-2 py-1.5 text-right">{m.avgYear ? Math.round(m.avgYear) : "—"}</td>
                      <td className="px-2 py-1.5 text-right">{fmtNum(m.miles)}</td>
                      <td className={cn("px-2 py-1.5 text-right", bad && "font-medium text-bad")}>{fmtNum1(m.mpg)}</td>
                      <td className="px-2 py-1.5 text-right">{fmtNum1(m.restMpg)}</td>
                      <td className="px-2 py-1.5 text-right">{m.extraFuelCents > 0 ? fmtMoney(m.extraFuelCents) : "—"}</td>
                      <td className="px-2 py-1.5 text-right">{cpg(m.maintPerMile)}</td>
                      <td className="px-2 py-1.5 text-right">{cpg(m.restMaintPerMile)}</td>
                      <td className="px-2 py-1.5 text-right">{cpg(m.maintPerMileEarly)} → {cpg(m.maintPerMileLate)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </Card>
            {rest === 0 ? <NeedsData slug={slug} title="No ELD fuel data">Fuel economy needs fuel used per day from an ELD.</NeedsData> : (
              <>
                <h2 className="mb-2 text-sm font-semibold">Trucks</h2>
                <SortedTable rows={fi.trucks.filter((t) => t.gallons)} cols={cols} sp={sp} base={base} keep={keep} rowKey={(t) => t.truckId} defaultSort="driving" highlight={below} minWidth={760} />
                <p className="mt-2 text-xs text-muted">Highlighted: driving MPG at or below {TRUCK_MPG_RATIO * 100}% of the same model&apos;s median. A whole model running at or below 92% of the rest of the fleet is raised as an insight instead.</p>
              </>
            )}
          </>
        );
      })()}

      {view.kind === "purchases" && (() => {
        const { fp } = view;
        const t = fp.totals;
        const premium = (d: DriverFuel) => d.purchases >= 10 && (d.vsBenchmark ?? 0) >= FUEL_PREMIUM_CENTS;
        const cols: Col<DriverFuel>[] = [
          { key: "name", label: "Driver", get: (d) => d.name, fmt: (d) => <Link href={hrefWith(`/${slug}/profitability/drivers/${d.driverId}`, pp)} className="font-medium hover:text-brand hover:underline">{d.name}</Link> },
          { key: "purchases", label: "Purchases", get: (d) => d.purchases, fmt: (d) => fmtNum(d.purchases) },
          { key: "gallons", label: "Gallons", get: (d) => d.gallons, fmt: (d) => fmtNum(d.gallons) },
          { key: "ppg", label: "Price / gal", get: (d) => d.ppg, fmt: (d) => cpg(d.ppg) },
          { key: "vs", label: "vs fleet", get: (d) => d.vsBenchmark, fmt: (d) => cents(d.vsBenchmark), tone: (d) => (premium(d) ? "bad" : (d.vsBenchmark ?? 0) < 0 ? "good" : null), help: "Average cents per gallon above or below the fleet's median price the same week in the same region." },
          { key: "premium", label: "At premium stops", get: (d) => d.premiumShare, fmt: (d) => fmtPct(d.premiumShare, 0), help: `Share of gallons bought ${FUEL_PREMIUM_CENTS}¢ or more above the fleet's price.` },
          { key: "over", label: "Paid above fleet", get: (d) => d.overpaidCents, fmt: (d) => (d.overpaidCents > 0 ? fmtMoney(d.overpaidCents) : "—"), tone: (d) => (premium(d) ? "bad" : null) },
          { key: "stops", label: "Main stops", get: (d) => d.topStops.join(", "), fmt: (d) => <span className="text-xs text-muted">{d.topStops.join(" · ")}</span>, right: false },
        ];
        return (
          <>
            <StatGrid>
              <Stat label="Diesel bought" value={`${fmtNum(t.gallons)} gal`} sub={`${fmtNum(t.purchases)} purchases`} />
              <Stat label="Average price paid" value={cpg(t.ppg)} sub={fp.retail ? `EIA retail ${cpg(fp.retail.ppg)} the same weeks` : "EIA retail prices not loaded"} />
              <Stat label="Paid above the fleet's price" value={fmtMoney(Math.max(0, t.overpaidCents))} sub="net, against each week's regional median" />
              <Stat label="Compared" value={fmtPct(t.purchases ? t.benchmarked / t.purchases : null, 0)} sub={`weeks and regions with ${BENCHMARK_MIN_PURCHASES}+ purchases`} />
              <Stat label="Card anomalies" value={fmtNum(fp.anomalies.length)} tone={fp.anomalies.length ? "bad" : undefined} sub="over tank size or two fills in 3 hours" />
            </StatGrid>
            {!has.fuel ? <NeedsData slug={slug} title="No fuel-card data">Import a fuel-card transaction report, or connect the card provider.</NeedsData> : (
              <>
                <h2 className="mb-2 text-sm font-semibold">By driver</h2>
                <SortedTable rows={fp.drivers} cols={cols} sp={sp} base={base} keep={keep} rowKey={(d) => d.driverId} defaultSort="over" highlight={premium} minWidth={1000} limit={40} />
                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <Card className="overflow-x-auto">
                    <CardHeader title="By fuel-stop chain" description="Price against the fleet's median the same week in the same region." />
                    <table className="num w-full text-sm">
                      <thead className="border-b border-border text-left text-xs text-muted"><tr>
                        <th className="px-3 py-2 font-medium">Chain</th><th className="px-2 py-2 text-right font-medium">Gallons</th><th className="px-2 py-2 text-right font-medium">Price / gal</th><th className="px-2 py-2 text-right font-medium">vs fleet</th>
                      </tr></thead>
                      <tbody>{fp.stops.slice(0, 15).map((s) => (
                        <tr key={s.chain} className="border-b border-border last:border-0">
                          <td className="px-3 py-1.5">{s.chain}</td><td className="px-2 py-1.5 text-right">{fmtNum(s.gallons)}</td><td className="px-2 py-1.5 text-right">{cpg(s.ppg)}</td>
                          <td className={cn("px-2 py-1.5 text-right", (s.vsBenchmark ?? 0) >= FUEL_PREMIUM_CENTS && "font-medium text-bad", (s.vsBenchmark ?? 0) < 0 && "text-good")}>{cents(s.vsBenchmark)}</td>
                        </tr>))}</tbody>
                    </table>
                  </Card>
                  <Card className="overflow-x-auto">
                    <CardHeader title="Card anomalies" description="Purchases larger than the truck's tank, and second fills within three hours. Check them against receipts." />
                    {fp.anomalies.length === 0 ? <p className="p-4 text-sm text-muted">None in {period.label}.</p> : (
                      <table className="w-full text-sm">
                        <tbody>{fp.anomalies.slice(0, 20).map((a) => (
                          <tr key={a.id + a.kind} className="border-b border-border last:border-0">
                            <td className="num px-3 py-1.5 text-xs text-muted">{fmtDateTime(a.at)}</td>
                            <td className="px-2 py-1.5">Truck {a.unit ?? "?"}{a.driver ? `, ${a.driver}` : ""}</td>
                            <td className="px-2 py-1.5 text-bad">{a.detail}</td>
                          </tr>))}</tbody>
                      </table>
                    )}
                  </Card>
                </div>
                <p className="mt-2 text-xs text-muted">Each purchase is compared with the median price your fleet paid the same week in the same EIA region (PADD), so regional price differences are not counted as overpayment. Purchases over tank size are left out of the comparison.</p>
              </>
            )}
          </>
        );
      })()}
    </>
  );
}
