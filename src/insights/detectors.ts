/**
 * The detector library (PLAN.md section 9), first set: detectors that run on load data, invoices and the Data
 * Health Check, i.e. what a carrier has after importing a load export and a fuel-card file. Fuel, idle, MPG and
 * detention detectors need ELD and stop data and arrive with those modules (M6).
 *
 * Every detector reads through the metrics layer (queryMetrics and the M3 helpers built on it), so the figures in an
 * insight are the ones the Profitability and Lanes pages show for the same window. Rules shared by all:
 * - Minimum sample sizes (never rank a lane on three loads).
 * - Dollar impacts are per month: totals over the 90-day window × 30.4 / 90, and each insight says how it was
 *   estimated (evidence.basis).
 * - Margins include fixed costs from the cost model, so those detectors set usesEstimatedCosts.
 */
import { sql } from "drizzle-orm";
import { fmtMoney, fmtNum, fmtNum1, fmtPct, fmtPerMile } from "@/lib/format";
import { laneLabel } from "@/metrics/definitions";
import { customerPayments, laneNames, marketNames, rateVsSameLanes } from "@/metrics/explorer";
import { destinationValue } from "@/metrics/lanes";
import { addDays, rangeLabel, type DateRange } from "@/metrics/period";
import { queryMetrics } from "@/metrics/query";
import { confidenceFor, type Detector, type DetectorContext, type Finding } from "./types";

const ORG = sql.raw("nullif(current_setting('app.org_id', true), '')::uuid");

/** Organisation-relative link to a page, showing the given date range. */
export function pageLink(path: string, r: DateRange, extra: Record<string, string> = {}) {
  const qs = new URLSearchParams({ period: "custom", from: r.from, to: r.to, ...extra });
  return `${path}?${qs}`;
}
const windowText = (r: DateRange) => rangeLabel("custom", r);
const signedMoney = (c: number) => (c < 0 ? `−${fmtMoney(-c)}` : fmtMoney(c));
// Below half a cent a mile rounds to $0.00: no sign, so it never reads "−$0.00".
const signedPerMile = (c: number) => (c <= -0.5 ? `−${fmtPerMile(-c)}` : fmtPerMile(Math.max(0, c)));

// ---------------------------------------------------------------------------------------------------------------
// Lanes: losing money once the trip after delivery is counted (story 1)
// ---------------------------------------------------------------------------------------------------------------
export const LANE_MIN_LOADS = 20;

const laneRoundTrip: Detector = {
  key: "lane_round_trip",
  label: "Unprofitable lane",
  category: "lanes",
  description: `Lanes with at least ${LANE_MIN_LOADS} loads in 90 days that lose money, or whose margin collapses once the empty miles and waiting after delivery are counted (round-trip margin).`,
  minImpactCents: 50_000,
  async run(ctx) {
    const { tx, window, fleet, monthly } = ctx;
    const r = await queryMetrics(tx, {
      metrics: ["loads", "revenue", "net_margin", "margin_per_mile", "round_trip_margin", "round_trip_margin_per_mile", "loaded_miles", "next_empty_miles", "revenue_per_loaded_mile", "avg_days_to_next_load", "avg_next_empty_miles"],
      dimensions: ["lane"], dateRange: window, minLoads: LANE_MIN_LOADS,
    });
    const fleetRt = fleet.round_trip_margin_per_mile;
    if (fleetRt == null) return [];
    const names = await marketNames(tx);
    const out: Finding[] = [];
    for (const row of r.rows) {
      const lane = row.dims.lane;
      const v = row.values;
      if (!lane || v.round_trip_margin_per_mile == null || v.margin_per_mile == null) continue;
      const rt = v.round_trip_margin_per_mile, mpm = v.margin_per_mile;
      // Losing money round trip, or a profitable-looking lane whose margin falls by more than 30¢/mi once the trip
      // after delivery is counted and ends below the fleet's round-trip margin.
      const losing = rt < 0;
      const collapses = mpm > 0 && rt < mpm - 30 && rt < fleetRt;
      if (!losing && !collapses) continue;
      const rtMiles = (v.loaded_miles ?? 0) + (v.next_empty_miles ?? 0);
      const gap = fleetRt - rt;
      if (gap <= 0 || rtMiles <= 0) continue;
      const impact = monthly(gap * rtMiles);
      const [, dest] = lane.split(">");
      const destName = names.get(dest!) ?? dest!;
      const label = laneLabel(lane);
      const raisePerLoadedMile = (gap * rtMiles) / (v.loaded_miles || 1);
      const hidden = mpm > 0 && rt < mpm;
      out.push({
        detector: "lane_round_trip", key: lane, category: "lanes",
        entityType: "lane", entityId: lane, entityLabel: laneNames(lane, names),
        title: mpm > 0 && losing
          ? `${label} looks profitable but loses money round trip`
          : mpm > 0 ? `${label} earns little once the trip after delivery is counted` : `${label} loses money`,
        summary: hidden
          ? `${fmtNum(v.loads)} loads earned ${signedPerMile(mpm)} per mile, but after delivering in ${destName} trucks waited ${fmtNum1(v.avg_days_to_next_load)} days and drove ${fmtNum(v.avg_next_empty_miles)} empty miles to their next load. Counting that, the lane earns ${signedPerMile(rt)} per mile against ${signedPerMile(fleetRt)} for the fleet.`
          : `${fmtNum(v.loads)} loads earned ${signedPerMile(mpm)} per mile (${signedPerMile(rt)} round trip) against ${signedPerMile(fleetRt)} round trip for the fleet.`,
        action: `Quote this lane about ${fmtPerMile(raisePerLoadedMile)} per loaded mile higher, or only accept it with a reload already lined up out of ${destName}. Use the load evaluator to check offers.`,
        evidence: {
          facts: [
            { label: "Loads", value: fmtNum(v.loads) },
            { label: "Margin per mile", value: signedPerMile(mpm), compare: `fleet ${signedPerMile(fleet.margin_per_mile ?? 0)}` },
            { label: "Round-trip margin per mile", value: signedPerMile(rt), compare: `fleet ${signedPerMile(fleetRt)}` },
            { label: "Days to next load after delivery", value: fmtNum1(v.avg_days_to_next_load), compare: `fleet ${fmtNum1(fleet.avg_days_to_next_load)}` },
            { label: "Empty miles to next load", value: fmtNum(v.avg_next_empty_miles), compare: `fleet ${fmtNum(fleet.avg_next_empty_miles)}` },
            { label: "Rate per loaded mile", value: fmtPerMile(v.revenue_per_loaded_mile) },
          ],
          basis: `(Fleet round-trip margin per mile − this lane's) × the lane's loaded and after-delivery empty miles, ${windowText(window)}, per month.`,
          window, loads: v.loads ?? 0,
          links: [
            { label: "Lane detail", path: pageLink(`/profitability/lanes/${encodeURIComponent(lane)}`, window) },
            { label: "Load evaluator", path: `/profitability/lanes/evaluate?origin=${encodeURIComponent(lane.split(">")[0]!)}&dest=${encodeURIComponent(dest!)}` },
          ],
          raw: { loads: v.loads, margin_per_mile: mpm, round_trip_margin_per_mile: rt, fleet_round_trip_margin_per_mile: fleetRt, round_trip_miles: rtMiles, round_trip_margin: v.round_trip_margin },
        },
        monthlyImpactCents: Math.round(impact),
        confidence: confidenceFor(v.loads ?? 0, { min: 20, good: 50 }),
        usesEstimatedCosts: true,
      });
    }
    // The worst few: a long tail of small lanes is a pricing review, not a list of separate problems.
    return out.sort((a, b) => b.monthlyImpactCents! - a.monthlyImpactCents!).slice(0, 5);
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Trap markets (story 2): reuses Lanes → Destinations
// ---------------------------------------------------------------------------------------------------------------
const trapMarket: Detector = {
  key: "trap_market",
  label: "Trap market",
  category: "lanes",
  description: "Destination markets where trucks wait long or drive far empty after delivering: cost per delivery at least 1.5× the fleet's, from at least 10 deliveries in 90 days.",
  minImpactCents: 50_000,
  async run(ctx) {
    const { tx, window, monthly } = ctx;
    const d = await destinationValue(tx, window, 10);
    const f = d.fleet;
    return d.rows.filter((x) => x.trap && x.extraCost > 0).map((x): Finding => {
      const v = x.values;
      const next = x.nextOrigins.map((o) => `${o.name} (${fmtPct(o.share, 0)})`).join(", ");
      return {
        detector: "trap_market", key: x.code, category: "lanes",
        entityType: "market", entityId: x.code, entityLabel: x.name,
        title: `Trucks get stuck after delivering in ${x.name}`,
        summary: `After ${fmtNum(v.loads)} deliveries in ${x.name}, ${x.reasons.length ? x.reasons.join(", and ") : "the next load cost far more to reach than usual"}. Each delivery there cost ${fmtMoney(v.reposition_cost_per_load)} in waiting and empty miles before the next load, against ${fmtMoney(f.reposition_cost_per_load)} for the fleet.`,
        action: `Price loads into ${x.name} to cover about ${fmtMoney((v.reposition_cost_per_load ?? 0) - (f.reposition_cost_per_load ?? 0))} more per load, or book the reload out of ${x.name} before accepting the load in.${next ? ` Trucks usually reload in ${next}.` : ""}`,
        evidence: {
          facts: [
            { label: "Deliveries", value: fmtNum(v.loads) },
            { label: "Days to next load", value: fmtNum1(v.avg_days_to_next_load), compare: `fleet ${fmtNum1(f.avg_days_to_next_load)}` },
            { label: "Empty miles to next load", value: fmtNum(v.avg_next_empty_miles), compare: `fleet ${fmtNum(f.avg_next_empty_miles)}` },
            { label: "Cost after delivery, per load", value: fmtMoney(v.reposition_cost_per_load), compare: `fleet ${fmtMoney(f.reposition_cost_per_load)}` },
            { label: "Rate on loads out", value: x.outboundRate == null ? "—" : `${fmtPerMile(x.outboundRate)}/loaded mi` },
          ],
          basis: `(Cost after delivery per load − the fleet's) × deliveries, ${windowText(window)}, per month.`,
          window, loads: v.loads ?? 0,
          links: [{ label: "Destinations", path: pageLink("/profitability/lanes/destinations", window) }],
          raw: { deliveries: v.loads, reposition_cost_per_load: v.reposition_cost_per_load, fleet_reposition_cost_per_load: f.reposition_cost_per_load, extra_cost: x.extraCost },
        },
        monthlyImpactCents: Math.round(monthly(x.extraCost)),
        confidence: confidenceFor(v.loads ?? 0, { min: 10, good: 40 }),
        usesEstimatedCosts: true,
      };
    });
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Customers (story 3): pays below others on the same lanes; pays late; concentration
// ---------------------------------------------------------------------------------------------------------------
const CUSTOMER_MIN_LOADS = 20;

async function customersInWindow(ctx: DetectorContext, minLoads: number) {
  const r = await queryMetrics(ctx.tx, { metrics: ["loads", "revenue", "loaded_miles", "revenue_per_loaded_mile"], dimensions: ["customer"], dateRange: ctx.window, minLoads });
  return r.rows.filter((x) => x.dims.customer);
}

const underpricedCustomer: Detector = {
  key: "underpriced_customer",
  label: "Underpriced customer",
  category: "customers",
  description: `Customers with at least ${CUSTOMER_MIN_LOADS} loads in 90 days paying more than 5% less per loaded mile than your other customers on the same lanes.`,
  minImpactCents: 50_000,
  async run(ctx) {
    const { tx, window, monthly } = ctx;
    const [rows, rate] = await Promise.all([customersInWindow(ctx, CUSTOMER_MIN_LOADS), rateVsSameLanes(tx, "customer", window)]);
    const out: Finding[] = [];
    for (const row of rows) {
      const id = row.dims.customer!;
      const x = rate.get(id);
      if (!x || x.index == null || x.coverage < 0.3 || x.index >= -0.05) continue;
      const v = row.values;
      // Revenue on the comparable lanes, and what the same miles would have paid at the other customers' rates.
      const compared = (v.revenue ?? 0) * x.coverage;
      const gap = compared * (-x.index) / (1 + x.index);
      const name = row.labels.customer ?? "Customer";
      out.push({
        detector: "underpriced_customer", key: id, category: "customers",
        entityType: "customer", entityId: id, entityLabel: name,
        title: `${name} pays ${fmtPct(-x.index, 0)} less than your other customers on the same lanes`,
        summary: `On the lanes it shares with other customers, ${name} paid ${fmtPct(-x.index, 0)} less per loaded mile over ${fmtNum(v.loads)} loads (${fmtMoney(v.revenue)} of revenue). At the other customers' rates the same loads would have paid about ${fmtMoney(monthly(gap))} more a month.`,
        action: `Use the lane-by-lane comparison to ask ${name} for a rate increase at the next review, starting with the lanes furthest below your other customers.`,
        evidence: {
          facts: [
            { label: "Loads", value: fmtNum(v.loads) },
            { label: "Revenue", value: fmtMoney(v.revenue) },
            { label: "Rate per loaded mile", value: fmtPerMile(v.revenue_per_loaded_mile) },
            { label: "Rate vs other customers on the same lanes", value: `−${fmtPct(-x.index)}` },
            { label: "Share of its miles that could be compared", value: fmtPct(x.coverage, 0) },
          ],
          basis: `Revenue on comparable lanes × the rate gap, ${windowText(window)}, per month. Lanes no other customer ran are left out.`,
          window, loads: v.loads ?? 0,
          links: [{ label: "Customer detail", path: pageLink(`/profitability/customers/${id}`, window) }],
          raw: { loads: v.loads, revenue: v.revenue, rate_index: x.index, coverage: x.coverage, gap },
        },
        monthlyImpactCents: Math.round(monthly(gap)),
        confidence: confidenceFor(v.loads ?? 0, { min: 20, good: 80 }),
        usesEstimatedCosts: false,
      });
    }
    return out;
  },
};

/** Annual cost of carrying receivables, used to put a dollar figure on late payment. */
export const COST_OF_CAPITAL = 0.1;
export const SLOW_PAYER_DAYS_LATE = 15;

const slowPayer: Detector = {
  key: "slow_payer",
  label: "Slow payer",
  category: "customers",
  description: `Customers whose average days to pay, over invoices paid in the last six months, run at least ${SLOW_PAYER_DAYS_LATE} days past their terms and are not improving.`,
  minImpactCents: 25_000,
  async run(ctx) {
    const { tx, asOf, window } = ctx;
    const [pay, rows] = await Promise.all([customerPayments(tx, asOf), customersInWindow(ctx, 5)]);
    const out: Finding[] = [];
    for (const row of rows) {
      const id = row.dims.customer!;
      const p = pay.get(id);
      if (!p || p.days == null || p.terms == null || p.n < 5) continue;
      const late = p.days - p.terms;
      if (late < SLOW_PAYER_DAYS_LATE) continue;
      if (p.prevDays != null && p.days < p.prevDays - 2) continue; // improving
      const v = row.values;
      const perDay = (v.revenue ?? 0) / 90;
      const carried = perDay * late; // extra receivables outstanding because of the delay
      const impact = (carried * COST_OF_CAPITAL) / 12;
      const name = row.labels.customer ?? "Customer";
      const worse = p.prevDays != null && p.days > p.prevDays + 2;
      out.push({
        detector: "slow_payer", key: id, category: "customers",
        entityType: "customer", entityId: id, entityLabel: name,
        title: `${name} pays in ${fmtNum(p.days)} days on ${p.terms}-day terms`,
        summary: `${name}'s last ${fmtNum(p.n)} paid invoices took ${fmtNum(p.days)} days on average, ${fmtNum(late)} days past terms${worse ? `, up from ${fmtNum(p.prevDays)} days in the six months before` : ""}. That keeps about ${fmtMoney(carried)} more of your money tied up in receivables.`,
        action: `Raise the late payments with ${name}: ask for payment on terms, a quick-pay discount or a factoring arrangement, and check its credit before taking more loads.`,
        evidence: {
          facts: [
            { label: "Average days to pay", value: fmtNum(p.days), compare: p.prevDays != null ? `${fmtNum(p.prevDays)} in the six months before` : undefined },
            { label: "Payment terms", value: `${p.terms} days` },
            { label: "Invoices paid", value: fmtNum(p.n) },
            { label: "Revenue in 90 days", value: fmtMoney(v.revenue) },
            { label: "Extra receivables outstanding", value: fmtMoney(carried) },
          ],
          basis: `Revenue per day × days past terms = extra receivables; × ${COST_OF_CAPITAL * 100}% a year cost of capital, per month.`,
          window: { from: addDays(asOf, -181), to: asOf }, loads: v.loads ?? 0,
          links: [{ label: "Customer detail", path: pageLink(`/profitability/customers/${id}`, window) }],
          raw: { days_to_pay: p.days, terms: p.terms, prev_days: p.prevDays, invoices: p.n, carried },
        },
        monthlyImpactCents: Math.round(impact),
        confidence: p.n >= 20 ? "high" : "medium",
        usesEstimatedCosts: false,
      });
    }
    return out;
  },
};

export const CONCENTRATION_SHARE = 0.25;

const customerConcentration: Detector = {
  key: "customer_concentration",
  label: "Customer concentration",
  category: "customers",
  description: `One customer providing more than ${CONCENTRATION_SHARE * 100}% of revenue in 90 days. A risk flag with no dollar figure.`,
  minImpactCents: 0,
  async run(ctx) {
    const { window, fleet } = ctx;
    const rows = await customersInWindow(ctx, 1);
    const total = fleet.revenue ?? 0;
    if (total <= 0 || rows.length < 3) return [];
    return rows.filter((r) => (r.values.revenue ?? 0) / total > CONCENTRATION_SHARE).map((r): Finding => {
      const id = r.dims.customer!, name = r.labels.customer ?? "Customer";
      const share = (r.values.revenue ?? 0) / total;
      return {
        detector: "customer_concentration", key: id, category: "customers",
        entityType: "customer", entityId: id, entityLabel: name,
        title: `${name} is ${fmtPct(share, 0)} of your revenue`,
        summary: `${name} paid ${fmtMoney(r.values.revenue)} of ${fmtMoney(total)} revenue in ${windowText(window)}. Losing it, or a rate cut from it, would hit the whole fleet.`,
        action: `Grow other customers on the lanes ${name} gives you, so that no customer is more than about ${CONCENTRATION_SHARE * 100}% of revenue.`,
        evidence: {
          facts: [{ label: "Share of revenue", value: fmtPct(share) }, { label: "Revenue", value: fmtMoney(r.values.revenue) }, { label: "Loads", value: fmtNum(r.values.loads) }],
          basis: "Risk flag: no dollar estimate.", window, loads: r.values.loads ?? 0,
          links: [{ label: "Customer detail", path: pageLink(`/profitability/customers/${id}`, window) }],
          raw: { share, revenue: r.values.revenue },
        },
        monthlyImpactCents: null, confidence: "high", usesEstimatedCosts: false,
      };
    });
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Empty miles (story 8): dispatchers, then trucks the dispatcher does not explain
// ---------------------------------------------------------------------------------------------------------------
const deadheadOutlier: Detector = {
  key: "deadhead_outlier",
  label: "Empty miles outlier",
  category: "utilization",
  description: "Dispatchers (at least 100 loads) and trucks (at least 15 loads) running empty-mile shares well above the fleet's in 90 days. Trucks are only raised when their dispatcher is not already flagged.",
  minImpactCents: 50_000,
  async run(ctx) {
    const { tx, window, fleet, monthly } = ctx;
    const f = fleet.deadhead_pct, vcpm = fleet.variable_cost_per_mile;
    if (f == null || vcpm == null || f <= 0) return [];
    const metrics = ["loads", "loaded_miles", "empty_miles", "total_miles", "deadhead_pct", "active_trucks", "margin_per_mile"];
    const [disp, trucks, truckDisp] = await Promise.all([
      queryMetrics(tx, { metrics, dimensions: ["dispatcher"], dateRange: window, minLoads: 100 }),
      queryMetrics(tx, { metrics, dimensions: ["truck"], dateRange: window, minLoads: 15 }),
      queryMetrics(tx, { metrics: ["loads"], dimensions: ["truck", "dispatcher"], dateRange: window }),
    ]);
    // Empty miles beyond what the fleet's share would give for the same loaded miles, and what they cost.
    const excess = (loaded: number, empty: number) => Math.max(0, empty - (loaded * f) / (1 - f));
    const out: Finding[] = [];
    const flaggedDispatchers = new Set<string>();
    for (const r of disp.rows) {
      const name = r.dims.dispatcher, v = r.values;
      if (!name || v.deadhead_pct == null || v.deadhead_pct < f * 1.35 || v.deadhead_pct - f < 0.04) continue;
      flaggedDispatchers.add(name);
      const miles = excess(v.loaded_miles ?? 0, v.empty_miles ?? 0);
      out.push({
        detector: "deadhead_outlier", key: `dispatcher:${name}`, category: "utilization",
        entityType: "dispatcher", entityId: name, entityLabel: name,
        title: `${name}'s trucks run ${fmtPct(v.deadhead_pct, 0)} empty miles against ${fmtPct(f, 0)} for the fleet`,
        summary: `Across ${fmtNum(v.active_trucks)} trucks and ${fmtNum(v.loads)} loads, ${name}'s plans drove ${fmtNum(miles)} more empty miles than the fleet's rate would give, at ${fmtPerMile(vcpm)} a mile in fuel, pay and wear.`,
        action: `Review ${name}'s load planning: look for reloads closer to each delivery, and compare with how other dispatchers cover the same lanes.`,
        evidence: {
          facts: [
            { label: "Empty miles %", value: fmtPct(v.deadhead_pct), compare: `fleet ${fmtPct(f)}` },
            { label: "Excess empty miles", value: fmtNum(miles) },
            { label: "Trucks", value: fmtNum(v.active_trucks) },
            { label: "Loads", value: fmtNum(v.loads) },
            { label: "Margin per mile", value: signedPerMile(v.margin_per_mile ?? 0), compare: `fleet ${signedPerMile(fleet.margin_per_mile ?? 0)}` },
          ],
          basis: `Empty miles beyond the fleet's share for the same loaded miles × the fleet's variable cost per mile, ${windowText(window)}, per month.`,
          window, loads: v.loads ?? 0,
          links: [{ label: "Dispatcher detail", path: pageLink(`/profitability/dispatchers/${encodeURIComponent(name)}`, window) }],
          raw: { deadhead_pct: v.deadhead_pct, fleet_deadhead_pct: f, excess_miles: miles, variable_cost_per_mile: vcpm },
        },
        monthlyImpactCents: Math.round(monthly(miles * vcpm)),
        confidence: confidenceFor(v.loads ?? 0, { min: 100, good: 300 }),
        usesEstimatedCosts: true,
      });
    }
    // Each truck's main dispatcher in the window.
    const mainDisp = new Map<string, { name: string | null; loads: number }>();
    for (const r of truckDisp.rows) {
      const t = r.dims.truck;
      if (!t) continue;
      const cur = mainDisp.get(t);
      if (!cur || (r.values.loads ?? 0) > cur.loads) mainDisp.set(t, { name: r.dims.dispatcher ?? null, loads: r.values.loads ?? 0 });
    }
    const truckFindings: Finding[] = [];
    for (const r of trucks.rows) {
      const id = r.dims.truck, v = r.values;
      if (!id || v.deadhead_pct == null || v.deadhead_pct < f * 1.6 || v.deadhead_pct - f < 0.06) continue;
      const d = mainDisp.get(id)?.name;
      if (d && flaggedDispatchers.has(d)) continue;
      const miles = excess(v.loaded_miles ?? 0, v.empty_miles ?? 0);
      const unit = r.labels.truck ?? "truck";
      truckFindings.push({
        detector: "deadhead_outlier", key: `truck:${id}`, category: "utilization",
        entityType: "truck", entityId: id, entityLabel: `Truck ${unit}`,
        title: `Truck ${unit} runs ${fmtPct(v.deadhead_pct, 0)} empty miles against ${fmtPct(f, 0)} for the fleet`,
        summary: `Over ${fmtNum(v.loads)} loads, truck ${unit} drove ${fmtNum(miles)} more empty miles than the fleet's rate would give${d ? ` (dispatched mostly by ${d})` : ""}.`,
        action: `Check where truck ${unit} is being sent: a home-time location far from freight, or one dispatcher's planning, are the usual causes.`,
        evidence: {
          facts: [
            { label: "Empty miles %", value: fmtPct(v.deadhead_pct), compare: `fleet ${fmtPct(f)}` },
            { label: "Excess empty miles", value: fmtNum(miles) },
            { label: "Loads", value: fmtNum(v.loads) },
          ],
          basis: `Empty miles beyond the fleet's share for the same loaded miles × the fleet's variable cost per mile, ${windowText(window)}, per month.`,
          window, loads: v.loads ?? 0,
          links: [{ label: "Truck detail", path: pageLink(`/profitability/trucks/${id}`, window) }],
          raw: { deadhead_pct: v.deadhead_pct, fleet_deadhead_pct: f, excess_miles: miles },
        },
        monthlyImpactCents: Math.round(monthly(miles * vcpm)),
        confidence: confidenceFor(v.loads ?? 0, { min: 15, good: 40 }),
        usesEstimatedCosts: true,
      });
    }
    truckFindings.sort((a, b) => b.monthlyImpactCents! - a.monthlyImpactCents!);
    return [...out, ...truckFindings.slice(0, 5)];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// KPI anomaly (story 9): a month whose cost per mile, revenue per mile or empty miles is far from the others
// ---------------------------------------------------------------------------------------------------------------
type AnomalyRule = { metric: string; label: string; adverse: "up" | "down"; minRelative?: number; minAbsolute?: number };
export const ANOMALY_RULES: AnomalyRule[] = [
  { metric: "cost_per_mile", label: "Cost per mile", adverse: "up", minRelative: 0.06 },
  { metric: "revenue_per_mile", label: "Revenue per mile", adverse: "down", minRelative: 0.06 },
  { metric: "deadhead_pct", label: "Empty miles %", adverse: "up", minAbsolute: 0.03 },
];
/** Months compared, and how far back an anomaly still carries a dollar figure. */
export const ANOMALY_MONTHS = 12;
export const ANOMALY_RECENT_MONTHS = 3;

export function median(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/**
 * Robust outlier test: the value against the median of the other months, needing both a material change
 * (minRelative / minAbsolute) and more than three scaled median absolute deviations.
 */
export function isAnomaly(value: number, others: number[], rule: AnomalyRule) {
  if (others.length < 4) return null;
  const med = median(others);
  const mad = median(others.map((x) => Math.abs(x - med))) * 1.4826;
  const diff = rule.adverse === "up" ? value - med : med - value;
  const material = rule.minAbsolute != null ? diff >= rule.minAbsolute : diff >= Math.abs(med) * (rule.minRelative ?? 0.05);
  return material && diff > 3 * mad ? { baseline: med, diff } : null;
}

const COST_PARTS = [
  { key: "fuel_cost", label: "fuel" }, { key: "maintenance", label: "maintenance" },
  { key: "driver_pay", label: "driver pay" }, { key: "tolls", label: "tolls" }, { key: "fixed_cost", label: "fixed costs" },
];

const kpiAnomaly: Detector = {
  key: "kpi_anomaly",
  label: "KPI anomaly",
  category: "profitability",
  description: `A month in the last ${ANOMALY_MONTHS} whose cost per mile, revenue per mile or empty-mile share is far outside the other months (median and median absolute deviation). Dollar figures only for the last ${ANOMALY_RECENT_MONTHS} months.`,
  minImpactCents: 0,
  async run(ctx) {
    const { tx, asOf } = ctx;
    // Whole months only: the last month counts if the data reaches its last day.
    const end = new Date(`${asOf}T00:00:00Z`);
    const lastFull = addDays(asOf, 1).slice(8, 10) === "01" ? asOf : new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0)).toISOString().slice(0, 10);
    const lf = new Date(`${lastFull}T00:00:00Z`);
    const from = new Date(Date.UTC(lf.getUTCFullYear(), lf.getUTCMonth() - ANOMALY_MONTHS + 1, 1)).toISOString().slice(0, 10);
    const r = await queryMetrics(tx, {
      metrics: ["loads", "total_miles", "cost_per_mile", "revenue_per_mile", "deadhead_pct", ...COST_PARTS.map((p) => p.key)],
      dimensions: ["month"], dateRange: { from, to: lastFull },
    });
    // Ignore thin months (the start of the history, or a carrier still loading data).
    const maxLoads = Math.max(0, ...r.rows.map((x) => x.values.loads ?? 0));
    const months = r.rows.filter((x) => x.dims.month && (x.values.loads ?? 0) >= Math.max(30, maxLoads * 0.5));
    const recent = new Set(months.slice(-ANOMALY_RECENT_MONTHS).map((m) => m.dims.month));
    const out: Finding[] = [];
    for (const rule of ANOMALY_RULES) {
      for (const m of months) {
        const v = m.values[rule.metric];
        if (v == null) continue;
        const others = months.filter((x) => x !== m).map((x) => x.values[rule.metric]).filter((x): x is number => x != null);
        const hit = isAnomaly(v, others, rule);
        if (!hit) continue;
        const month = m.dims.month!;
        const range = { from: month, to: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) };
        const label = rangeLabel("month", range);
        const miles = m.values.total_miles ?? 0;
        const fmt = (x: number) => (rule.metric === "deadhead_pct" ? fmtPct(x) : fmtPerMile(x));
        const change = rule.metric === "deadhead_pct" ? `${(hit.diff * 100).toFixed(1)} points` : fmtPct(hit.diff / hit.baseline, 0);
        const cost = rule.metric === "deadhead_pct" ? 0 : hit.diff * miles;
        let causes = "", causeNames = "";
        const facts = [
          { label: rule.label, value: fmt(v), compare: `typical month ${fmt(hit.baseline)}` },
          { label: "Loads", value: fmtNum(m.values.loads) },
        ];
        if (rule.metric === "cost_per_mile") {
          // Which cost lines moved: each line's per-mile figure against its median in the other months.
          const parts = COST_PARTS.map((p) => {
            const per = (x: typeof m) => (x.values.total_miles ? (x.values[p.key] ?? 0) / x.values.total_miles : 0);
            const base = median(months.filter((x) => x !== m).map(per));
            return { ...p, now: per(m), base, up: per(m) - base };
          }).filter((p) => p.up > 0.5).sort((a, b) => b.up - a.up);
          causes = parts.slice(0, 2).map((p) => `${p.label} up ${fmtPerMile(p.up)} a mile`).join(" and ");
          causeNames = parts.slice(0, 2).map((p) => p.label).join(" and ");
          for (const p of parts.slice(0, 3)) facts.push({ label: `${p.label[0]!.toUpperCase()}${p.label.slice(1)} per mile`, value: fmtPerMile(p.now), compare: `typical ${fmtPerMile(p.base)}` });
        }
        const isRecent = recent.has(month);
        const adverseWord = rule.adverse === "up" ? "rose" : "fell";
        const title = `${rule.label} ${adverseWord} ${change} in ${label}`;
        const summary = rule.metric === "deadhead_pct"
          ? `Empty miles were ${fmtPct(v)} of all miles in ${label}, against ${fmtPct(hit.baseline)} in a typical month of the last year.`
          : `${rule.label} was ${fmtPerMile(v)} in ${label}, against ${fmtPerMile(hit.baseline)} in a typical month of the last year${causes ? `, mainly ${causes}` : ""}. Over ${fmtNum(miles)} miles that is ${fmtMoney(cost)} ${rule.metric === "cost_per_mile" ? "of extra cost" : "of revenue lost"}.`;
        out.push({
          detector: "kpi_anomaly", key: `${rule.metric}:${month}`, category: "profitability",
          entityType: "fleet", entityId: month, entityLabel: label,
          severity: isRecent ? undefined : "low",
          title, summary,
          action: rule.metric === "cost_per_mile"
            ? (isRecent
              ? `Check whether ${causeNames || "the cost lines that rose"} costs are still running high, and price new freight for them (fuel surcharge table, maintenance plan).`
              : `Find out what drove the rise in ${causeNames || "costs"}, and whether it can return: a fuel surcharge table that lags diesel prices, or deferred maintenance, are common causes.`)
            : rule.metric === "revenue_per_mile"
              ? "Compare rates by lane and customer for that month on the Lanes and Customers pages to see whether rates fell or the freight mix changed."
              : "Look at that month's dispatcher and lane views to see where the extra empty miles came from.",
          evidence: {
            facts,
            basis: isRecent
              ? `(${rule.label} − the median of the other months) × that month's miles, as a one-month figure.`
              : `One-off in an earlier month: no monthly dollar figure. The difference was ${fmtMoney(cost)} that month.`,
            window: range, loads: m.values.loads ?? 0,
            links: [{ label: "Loads that month", path: pageLink("/profitability/loads", range) }, { label: "Overview for that month", path: `?period=month&end=${range.to}` }],
            raw: { value: v, baseline: hit.baseline, miles, one_month_cents: cost },
            oneOff: true,
          },
          monthlyImpactCents: isRecent && cost > 0 ? Math.round(cost) : null,
          confidence: months.length >= 9 ? "high" : "medium",
          usesEstimatedCosts: rule.metric === "cost_per_mile",
        });
      }
    }
    return out;
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Data gaps (story 10): serious Data Health findings, as one risk flag
// ---------------------------------------------------------------------------------------------------------------
type HealthFinding = { key: string; severity: string; title: string; category: string; count: number; total: number };

const dataHealth: Detector = {
  key: "data_health",
  label: "Data gap",
  category: "data",
  description: "Serious problems from the latest Data Health Check (duplicates, missing miles, unmatched units) that make the numbers less reliable. A risk flag with no dollar figure.",
  minImpactCents: 0,
  async run(ctx) {
    const rows = (await ctx.tx.execute(sql`select score, findings, created_at::text as at from data_quality_runs where org_id = ${ORG} order by created_at desc limit 1`)) as unknown as
      { score: number; findings: HealthFinding[]; at: string }[];
    const run = rows[0];
    if (!run) return [];
    // runHealthCheck stores the whole report ([{ summary, findings }]); accept a plain list of findings too.
    const list: HealthFinding[] = run.findings.flatMap((x) => ("findings" in (x as object) ? (x as unknown as { findings: HealthFinding[] }).findings : [x]));
    const serious = list.filter((f) => f.category !== "tip" && (f.severity === "critical" || (f.severity === "warning" && f.total > 0 && f.count / f.total >= 0.01)));
    if (!serious.length) return [];
    return [{
      detector: "data_health", key: "health", category: "data",
      entityType: "fleet", entityId: "data", entityLabel: "Your data",
      title: `${serious.length} data problem${serious.length === 1 ? " affects" : "s affect"} your numbers (Data Health ${run.score}/100)`,
      summary: `${serious.slice(0, 3).map((f) => f.title).join("; ")}${serious.length > 3 ? `; and ${serious.length - 3} more` : ""}. Figures that depend on these records are less reliable until they are fixed.`,
      action: "Open Data Health and work through the fixes, starting with the critical ones; most are fixed in the source system and re-imported.",
      evidence: {
        facts: serious.slice(0, 6).map((f) => ({ label: f.title, value: f.severity })),
        basis: "Risk flag: no dollar estimate.",
        window: ctx.window,
        links: [{ label: "Data Health", path: "/data/health" }],
        raw: { score: run.score, problems: serious.length },
      },
      monthlyImpactCents: null, confidence: "high", usesEstimatedCosts: false,
    }];
  },
};

export const DETECTORS: Detector[] = [laneRoundTrip, trapMarket, underpricedCustomer, slowPayer, deadheadOutlier, kpiAnomaly, customerConcentration, dataHealth];
export const DETECTOR_BY_KEY = new Map(DETECTORS.map((d) => [d.key, d]));
