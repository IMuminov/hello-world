/**
 * Fleet Utilization (PLAN.md 5.7): how many days each truck moved, sat waiting, sat without a driver or was in the
 * shop; miles and revenue per truck per week; and HOS utilization (driving hours used against hours available on days
 * with a driver). From fact_truck_day (src/metrics/truck-days.ts).
 */
import Link from "next/link";
import { withOrg } from "@/db/client";
import { PeriodPicker, hrefWith } from "@/components/app/period-picker";
import { NeedsData, SortedTable, Stat, StatGrid, opsPeriodInput, type Col } from "@/components/app/ops";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { fmtDate, fmtMoney, fmtNum, fmtPct, fmtShortDate } from "@/lib/format";
import type { SP } from "@/lib/search-params";
import { FeatureLocked } from "@/components/app/billing";
import { hasFeature } from "@/billing/plans";
import { orgAccess } from "@/billing/access";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { median, operationsData, utilization, type UtilRow } from "@/metrics/operations";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { AVAILABLE_DRIVING_HOURS_PER_DAY } from "@/metrics/truck-days";

export const metadata = { title: "Utilization" };

export default async function UtilizationPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  if (!hasFeature(orgAccess(ctx), "operations")) return (<><PageHeader title="Utilization" /><FeatureLocked feature="operations" slug={slug} title="Utilization" /></>);
  const base = `/${slug}/operations/utilization`;
  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const has = await operationsData(tx);
    if (!has.last_day) return null;
    const period = resolvePeriod(opsPeriodInput(sp), has.last_day);
    return { has, period, ...(await utilization(tx, period.range)) };
  });
  if (!data) {
    return (<><PageHeader title="Utilization" />
      <NeedsData slug={slug} title="No truck activity yet">Utilization counts each truck&apos;s days moving, waiting, without a driver and in the shop. It works from loads alone, and is most accurate with daily ELD miles (Motive, Samsara or an ELD mileage report).</NeedsData></>);
  }
  const { has, period, fleet, trucks, dispatchers, weeks } = data;
  const pp = periodParams(period.kind, period.range);
  const medMiles = median(trucks.filter((t) => t.days >= 14).map((t) => t.milesPerWeek ?? 0));
  const low = (t: UtilRow) => medMiles != null && t.days >= 14 && (t.milesPerWeek ?? 0) < medMiles * 0.7;
  const pctOf = (x: number, d: number) => (d ? x / d : null);

  const cols: Col<UtilRow>[] = [
    { key: "label", label: "Truck", get: (t) => t.label, fmt: (t) => (<><Link href={hrefWith(`/${slug}/profitability/trucks/${t.id}`, pp)} className="font-medium hover:text-brand hover:underline">{t.label}</Link>{t.sub && <span className="ml-2 text-xs text-muted">{t.sub}</span>}</>) },
    { key: "miles_week", label: "Miles / week", get: (t) => t.milesPerWeek, fmt: (t) => fmtNum(t.milesPerWeek), tone: (t) => (low(t) ? "bad" : null), help: "Miles ÷ days in the period × 7." },
    { key: "rev_week", label: "Revenue / week", get: (t) => t.revenuePerWeek, fmt: (t) => fmtMoney(t.revenuePerWeek) },
    { key: "moving", label: "Moving", get: (t) => pctOf(t.moving, t.days), fmt: (t) => fmtPct(pctOf(t.moving, t.days), 0), help: "Share of days the truck drove at least 10 miles." },
    { key: "idle", label: "Idle days", get: (t) => t.idle, fmt: (t) => fmtNum(t.idle), help: "Days with a driver but no driving: waiting for a load, home time, weekends." },
    { key: "no_driver", label: "No driver", get: (t) => t.noDriver, fmt: (t) => fmtNum(t.noDriver), tone: (t) => (t.noDriver >= 7 ? "bad" : null), help: "Days after the truck's last driver left and before a new one took a load." },
    { key: "shop", label: "Shop", get: (t) => t.shop, fmt: (t) => fmtNum(t.shop), help: "Days with an unplanned repair recorded." },
    { key: "hos", label: "HOS used", get: (t) => t.hosUtil, fmt: (t) => fmtPct(t.hosUtil, 0), help: `Driving hours ÷ ${AVAILABLE_DRIVING_HOURS_PER_DAY.toFixed(2)} available hours per day with a driver (70 hours in 8 days).` },
  ];

  return (
    <>
      <PageHeader
        title="Utilization"
        description={<>Days each truck moved, waited, sat without a driver or was in the shop, {period.label}. {has.eld ? "Miles from ELD data." : "Miles from loads (connect an ELD for daily miles)."} Data through {fmtDate(has.last_day)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={has.last_day!} />}
      />
      <StatGrid>
        <Stat label="Miles per truck per week" value={fmtNum(fleet.milesPerWeek)} sub={`${fmtNum(fleet.trucks)} trucks`} />
        <Stat label="Revenue per truck per week" value={fmtMoney(fleet.revenuePerWeek)} />
        <Stat label="Truck-days moving" value={fmtPct(pctOf(fleet.moving, fleet.days), 0)} sub={`${fmtNum(fleet.idle)} idle days`} />
        <Stat label="Truck-days without a driver" value={fmtNum(fleet.noDriver)} tone={fleet.noDriver > 0 ? "bad" : undefined} sub={`${fmtPct(pctOf(fleet.noDriver, fleet.days), 1)} of truck-days`} help="Days after a driver left and before a new one took a load." />
        <Stat label="HOS hours used" value={fmtPct(fleet.hosUtil, 0)} sub={has.hos ? `${fmtNum(fleet.drivingHours)} driving hours` : "needs ELD hours of service"} help="Driving hours used against hours available on days with a driver." />
      </StatGrid>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <Card className="overflow-x-auto">
          <CardHeader title="By dispatcher" description="Utilization of the trucks each dispatcher manages, lowest miles first." />
          <table className="num w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted"><tr>
              <th className="px-3 py-2 font-medium">Dispatcher</th><th className="px-2 py-2 text-right font-medium">Trucks</th><th className="px-2 py-2 text-right font-medium">Miles / week</th>
              <th className="px-2 py-2 text-right font-medium">Moving</th><th className="px-2 py-2 text-right font-medium">No driver</th><th className="px-2 py-2 text-right font-medium">HOS used</th>
            </tr></thead>
            <tbody>{dispatchers.map((d) => (
              <tr key={d.id} className="border-b border-border last:border-0">
                <td className="px-3 py-1.5"><Link href={hrefWith(`/${slug}/profitability/dispatchers/${encodeURIComponent(d.id)}`, pp)} className="hover:text-brand hover:underline">{d.label}</Link></td>
                <td className="px-2 py-1.5 text-right">{fmtNum(d.trucks)}</td>
                <td className="px-2 py-1.5 text-right">{fmtNum(d.milesPerWeek)}</td>
                <td className="px-2 py-1.5 text-right">{fmtPct(pctOf(d.moving, d.days), 0)}</td>
                <td className="px-2 py-1.5 text-right">{fmtNum(d.noDriver)}</td>
                <td className="px-2 py-1.5 text-right">{fmtPct(d.hosUtil, 0)}</td>
              </tr>))}</tbody>
          </table>
        </Card>
        <Card className="overflow-x-auto">
          <CardHeader title="By week" description="Trucks with activity, share of their days moving, average miles per truck, and trucks without a driver for 5 or more days." />
          <table className="num w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted"><tr>
              <th className="px-3 py-2 font-medium">Week of</th><th className="px-2 py-2 text-right font-medium">Trucks</th><th className="px-2 py-2 text-right font-medium">Moving</th>
              <th className="px-2 py-2 text-right font-medium">Miles / truck</th><th className="px-2 py-2 text-right font-medium">Without driver</th>
            </tr></thead>
            <tbody>{weeks.slice(-14).map((w) => (
              <tr key={w.week} className="border-b border-border last:border-0">
                <td className="px-3 py-1.5">{fmtShortDate(w.week)}</td>
                <td className="px-2 py-1.5 text-right">{fmtNum(w.trucks)}</td>
                <td className="px-2 py-1.5 text-right">{fmtPct(w.movingShare, 0)}</td>
                <td className="px-2 py-1.5 text-right">{fmtNum(w.milesPerTruck)}</td>
                <td className={cn("px-2 py-1.5 text-right", w.noDriverTrucks > 0 && "text-bad")}>{fmtNum(w.noDriverTrucks)}</td>
              </tr>))}</tbody>
          </table>
        </Card>
      </div>

      <h2 className="mb-2 text-sm font-semibold">Trucks</h2>
      <SortedTable rows={trucks} cols={cols} sp={sp} base={base} keep={pp} rowKey={(t) => t.id} defaultSort="miles_week" highlight={low} />
      <p className="mt-2 text-xs text-muted">
        Highlighted: trucks with at least two weeks of data running under 70% of the fleet&apos;s median miles per week ({fmtNum(medMiles)}). A day counts as moving at 10 or more ELD miles
        (or, without an ELD, between a load&apos;s pickup and delivery). The seated driver is the driver of the truck&apos;s latest load.
      </p>
    </>
  );
}
