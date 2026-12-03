/**
 * Detention and Dwell (PLAN.md 5.9): time on site by facility or customer, detention earned under each customer's
 * terms, and how much of it was billed. The unbilled figure is usually the quickest dollar finding for a new customer.
 * From src/metrics/operations.ts (the same rule as fact_load, so totals match the profitability views).
 */
import { withOrg } from "@/db/client";
import { NeedsData, OpsTabs, SortedTable, Stat, StatGrid, opsPeriodInput, type Col } from "@/components/app/ops";
import { PeriodPicker } from "@/components/app/period-picker";
import { PageHeader } from "@/components/ui/card";
import { fmtDate, fmtMoney, fmtNum, fmtNum1, fmtPct } from "@/lib/format";
import { one, type SP } from "@/lib/search-params";
import { FeatureLocked } from "@/components/app/billing";
import { hasFeature } from "@/billing/plans";
import { orgAccess } from "@/billing/access";
import { requireOrg } from "@/lib/tenant";
import { getCostModel } from "@/metrics/facts";
import { detention, operationsData, type DetentionRow } from "@/metrics/operations";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { DETENTION_HOURS_PER_STOP, DETENTION_MAX_BILLED_SHARE, DETENTION_MIN_STOPS } from "@/insights/operations-detectors";

export const metadata = { title: "Detention" };

const TABS: [string, string][] = [["facility", "By facility"], ["customer", "By customer"]];

export default async function DetentionPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  if (!hasFeature(orgAccess(ctx), "operations")) return (<><PageHeader title="Detention" /><FeatureLocked feature="operations" slug={slug} title="Detention" /></>);
  const tab = (one(sp.tab) === "customer" ? "customer" : "facility") as "facility" | "customer";
  const base = `/${slug}/operations/detention`;
  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const has = await operationsData(tx);
    if (!has.last_day || !has.stops) return { has, d: null };
    const period = resolvePeriod(opsPeriodInput(sp), has.last_day);
    const model = await getCostModel(tx, ctx.org.id);
    return { has, period, model, d: await detention(tx, period.range, model, tab) };
  });
  if (!data.d || !("period" in data)) {
    return (<><PageHeader title="Detention" />
      <NeedsData slug={slug} title="No stop times yet">Detention needs arrival and departure times at pickups and deliveries: from your TMS stop report, or from ELD geofences once connected. Add each customer&apos;s free time and detention rate on the customer, or the defaults in Settings → Cost model.</NeedsData></>);
  }
  const { has, period, model, d } = data;
  const pp = periodParams(period.kind, period.range);
  const t = d.totals;
  const chronic = (r: DetentionRow) => tab === "facility" && r.stops >= DETENTION_MIN_STOPS && r.detentionHours / r.stops >= DETENTION_HOURS_PER_STOP && (r.billedShare ?? 0) < DETENTION_MAX_BILLED_SHARE;
  const cols: Col<DetentionRow>[] = [
    { key: "name", label: tab === "facility" ? "Facility" : "Customer", get: (r) => r.name, fmt: (r) => (<><span className="font-medium">{r.name}</span>{r.sub && <span className="ml-2 text-xs text-muted">{r.sub}</span>}</>) },
    { key: "stops", label: "Timed stops", get: (r) => r.stops, fmt: (r) => fmtNum(r.stops) },
    { key: "dwell", label: "Avg time on site", get: (r) => r.avgDwell, fmt: (r) => (r.avgDwell == null ? "—" : `${fmtNum1(r.avgDwell)} h`), tone: (r) => ((r.avgDwell ?? 0) >= 4 ? "bad" : null) },
    { key: "det_stops", label: "Stops with detention", get: (r) => (r.stops ? r.detentionStops / r.stops : null), fmt: (r) => fmtPct(r.stops ? r.detentionStops / r.stops : null, 0) },
    { key: "hours", label: "Detention hours", get: (r) => r.detentionHours, fmt: (r) => fmtNum1(r.detentionHours) },
    { key: "earned", label: "Earned", get: (r) => r.earnedCents, fmt: (r) => fmtMoney(r.earnedCents), help: "Hours beyond free time × the customer's detention rate." },
    { key: "billed", label: "Billed", get: (r) => r.billedCents, fmt: (r) => fmtMoney(r.billedCents) },
    { key: "share", label: "Billed %", get: (r) => r.billedShare, fmt: (r) => fmtPct(r.billedShare, 0), tone: (r) => (r.earnedCents > 10_000 && (r.billedShare ?? 0) < DETENTION_MAX_BILLED_SHARE ? "bad" : null) },
    { key: "unbilled", label: "Unbilled", get: (r) => r.unbilledCents, fmt: (r) => fmtMoney(r.unbilledCents), tone: (r) => (chronic(r) ? "bad" : null) },
    { key: "related", label: tab === "facility" ? "Customers" : "Facilities", get: (r) => r.related.join(", "), fmt: (r) => <span className="text-xs text-muted">{r.related.join(" · ")}</span>, right: false },
  ];
  return (
    <>
      <PageHeader
        title="Detention"
        description={<>Time trucks spent at pickups and deliveries on loads delivered {period.kind === "month" || period.kind === "quarter" ? "in " : ""}{period.label}, the detention that earned and what was billed. Data through {fmtDate(has.last_day)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={has.last_day!} keep={{ tab }} />}
      />
      <StatGrid>
        <Stat label="Average time on site" value={t.avgDwell == null ? "—" : `${fmtNum1(t.avgDwell)} h`} sub={`${fmtNum(t.stops)} timed stops`} />
        <Stat label="Stops with detention" value={fmtPct(t.stops ? t.detentionStops / t.stops : null, 0)} sub={`${fmtNum(t.detentionHours)} hours beyond free time`} />
        <Stat label="Detention earned" value={fmtMoney(t.earnedCents)} sub="at your customers' rates" />
        <Stat label="Detention billed" value={fmtMoney(t.billedCents + t.unallocatedBilledCents)} sub={fmtPct(t.earnedCents ? (t.billedCents + t.unallocatedBilledCents) / t.earnedCents : null, 0) + " of earned"} />
        <Stat label="Unbilled detention" value={fmtMoney(Math.max(0, t.earnedCents - t.billedCents - t.unallocatedBilledCents))} tone="bad" sub="claim it, or price it into the rate" />
      </StatGrid>
      <OpsTabs base={base} tabs={TABS} active={tab} query={pp} />
      <SortedTable rows={d.rows} cols={cols} sp={sp} base={base} keep={{ ...pp, tab }} rowKey={(r) => r.id || "none"} defaultSort="unbilled" highlight={chronic} minWidth={1100} limit={40} />
      <p className="mt-2 text-xs text-muted">
        The detention clock starts at arrival, or at the appointment when the truck arrived early. Free time and rate are each customer&apos;s, or the defaults
        ({model.detentionFreeHours} h free, {fmtMoney(model.detentionCentsPerHour)}/h) in Settings → Cost model. Detention billed on a load is split over its stops by their detention hours.
        {tab === "facility" && <> Highlighted: at least {DETENTION_MIN_STOPS} stops averaging {DETENTION_HOURS_PER_STOP} hours or more of detention with under {DETENTION_MAX_BILLED_SHARE * 100}% billed.</>}
      </p>
    </>
  );
}
