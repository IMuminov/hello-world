/**
 * Lane Intelligence (PLAN.md 5.4): what happens after a truck delivers in a market, the network of lanes, and the
 * load evaluator. Built on the repositioning columns of fact_load (see facts.ts) and queryMetrics.
 *
 * - Destination value: for each destination market, the days and empty miles until the truck's next load, what that
 *   cost, and the rate on the loads trucks took out of it.
 * - A "trap" market is one where that cost per delivery is well above the fleet's: trucks deliver there and then sit
 *   or leave empty. The extra cost is (its cost per delivery − the fleet's) × deliveries.
 * - The load evaluator prices a proposed load with the fleet's recent variable cost per mile, the cost model's fixed
 *   cost per truck-day, and the destination's typical cost after delivery, and compares it with the lane's history.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { fixedCentsPerDay, type CostModel } from "./cost-model";
import { laneNames, marketNames } from "./explorer";
import { addDays, type DateRange } from "./period";
import { queryMetrics, type MetricValues } from "./query";

const ORG = sql.raw("nullif(current_setting('app.org_id', true), '')::uuid");

export type Destination = {
  code: string; name: string; values: MetricValues;
  outboundRate: number | null; outboundLoads: number; nextOrigins: { code: string; name: string; share: number }[];
  trap: boolean; extraCost: number; reasons: string[];
};

/** Trap thresholds: cost per delivery at least 1.5× the fleet's, from at least `minLoads` deliveries. */
export const TRAP_COST_RATIO = 1.5;

export async function destinationValue(tx: Tx, range: DateRange, minLoads = 10): Promise<{ fleet: MetricValues; rows: Destination[] }> {
  const metrics = ["loads", "avg_days_to_next_load", "avg_next_empty_miles", "reposition_cost_per_load", "reposition_out", "revenue_per_loaded_mile", "margin_per_mile", "round_trip_margin_per_mile", "avg_delivery_dwell", "loads_next_estimated"];
  const [by, total, names] = await Promise.all([
    queryMetrics(tx, { metrics, dimensions: ["dest_market"], dateRange: range, minLoads }),
    queryMetrics(tx, { metrics, dateRange: range }),
    marketNames(tx),
  ]);
  // Where trucks went next, and the rate they earned on it.
  const out = (await tx.execute(sql`
    select f.dest_market as code, n.origin_market as next_origin, count(*)::int as n,
      sum(n.revenue_cents)::float8 as rev, sum(n.loaded_miles)::float8 as lm
    from fact_load f join fact_load n on n.load_id = f.next_load_id
    where f.org_id = ${ORG} and f.delivery_date between ${range.from}::date and ${range.to}::date and f.dest_market is not null
    group by 1, 2`)) as unknown as { code: string; next_origin: string | null; n: number; rev: number; lm: number }[];
  const outBy = new Map<string, typeof out>();
  for (const r of out) outBy.set(r.code, [...(outBy.get(r.code) ?? []), r]);

  const fleet = total.rows[0]?.values ?? {};
  const fleetCost = fleet.reposition_cost_per_load ?? null;
  const rows: Destination[] = by.rows.filter((r) => r.dims.dest_market).map((r) => {
    const code = r.dims.dest_market!;
    const v = r.values;
    const o = outBy.get(code) ?? [];
    const on = o.reduce((s, x) => s + x.n, 0);
    const lm = o.reduce((s, x) => s + Number(x.lm), 0);
    const nextOrigins = o.filter((x) => x.next_origin).sort((a, b) => b.n - a.n).slice(0, 3)
      .map((x) => ({ code: x.next_origin!, name: names.get(x.next_origin!) ?? x.next_origin!, share: on ? x.n / on : 0 }));
    const cost = v.reposition_cost_per_load ?? null;
    const trap = cost != null && fleetCost != null && fleetCost > 0 && cost >= fleetCost * TRAP_COST_RATIO;
    const reasons: string[] = [];
    if (trap) {
      if (v.avg_days_to_next_load != null && fleet.avg_days_to_next_load != null && v.avg_days_to_next_load >= fleet.avg_days_to_next_load * 1.3)
        reasons.push(`trucks wait ${v.avg_days_to_next_load.toFixed(1)} days for the next load (fleet ${fleet.avg_days_to_next_load.toFixed(1)})`);
      if (v.avg_next_empty_miles != null && fleet.avg_next_empty_miles != null && v.avg_next_empty_miles >= fleet.avg_next_empty_miles * 1.5)
        reasons.push(`then drive ${Math.round(v.avg_next_empty_miles)} empty miles to it (fleet ${Math.round(fleet.avg_next_empty_miles)})`);
    }
    return {
      code, name: names.get(code) ?? code, values: v,
      outboundRate: lm > 0 ? o.reduce((s, x) => s + Number(x.rev), 0) / lm : null, outboundLoads: on, nextOrigins,
      trap, extraCost: trap && cost != null && fleetCost != null ? (cost - fleetCost) * (v.loads ?? 0) : 0, reasons,
    };
  });
  rows.sort((a, b) => (b.values.reposition_cost_per_load ?? 0) - (a.values.reposition_cost_per_load ?? 0));
  return { fleet, rows };
}

export type NetworkMarket = { code: string; name: string; lat: number; lon: number; inbound: number; outbound: number; trap: boolean };
export type NetworkLane = { lane: string; origin: string; dest: string; label: string; loads: number; marginPerMile: number | null; roundTripPerMile: number | null; marginPerDay: number | null };

/** Markets and lanes for the network map. Lanes with fewer than `minLoads` loads are left out. */
export async function networkData(tx: Tx, range: DateRange, minLoads: number) {
  const [lanes, inbound, outbound, dests, coords, names] = await Promise.all([
    queryMetrics(tx, { metrics: ["loads", "margin_per_mile", "round_trip_margin_per_mile", "margin_per_day"], dimensions: ["lane"], dateRange: range, minLoads }),
    queryMetrics(tx, { metrics: ["loads"], dimensions: ["dest_market"], dateRange: range }),
    queryMetrics(tx, { metrics: ["loads"], dimensions: ["origin_market"], dateRange: range }),
    destinationValue(tx, range),
    tx.execute(sql`select code, lat, lon from markets`) as unknown as Promise<{ code: string; lat: number; lon: number }[]>,
    marketNames(tx),
  ]);
  const ll = new Map(coords.map((c) => [c.code, c]));
  const traps = new Set(dests.rows.filter((d) => d.trap).map((d) => d.code));
  const markets = new Map<string, NetworkMarket>();
  const touch = (code: string) => {
    const c = ll.get(code);
    if (!c) return null;
    if (!markets.has(code)) markets.set(code, { code, name: names.get(code) ?? code, lat: c.lat, lon: c.lon, inbound: 0, outbound: 0, trap: traps.has(code) });
    return markets.get(code)!;
  };
  for (const r of inbound.rows) { const m = r.dims.dest_market && touch(r.dims.dest_market); if (m) m.inbound = r.values.loads ?? 0; }
  for (const r of outbound.rows) { const m = r.dims.origin_market && touch(r.dims.origin_market); if (m) m.outbound = r.values.loads ?? 0; }
  const out: NetworkLane[] = [];
  for (const r of lanes.rows) {
    const lane = r.dims.lane;
    if (!lane) continue;
    const [origin, dest] = lane.split(">") as [string, string];
    if (!ll.has(origin) || !ll.has(dest) || origin === dest) continue;
    out.push({ lane, origin, dest, label: laneNames(lane, names), loads: r.values.loads ?? 0, marginPerMile: r.values.margin_per_mile ?? null, roundTripPerMile: r.values.round_trip_margin_per_mile ?? null, marginPerDay: r.values.margin_per_day ?? null });
  }
  out.sort((a, b) => a.loads - b.loads); // busiest drawn last, on top
  return { markets: [...markets.values()], lanes: out, destinations: dests };
}

// --- Load evaluator ---------------------------------------------------------------------------------------------

export type EvaluatorInput = { origin: string; dest: string; rateCents: number; loadedMiles?: number | null; emptyMiles?: number | null };

/** Everything the evaluator needs from the data, for the 90 days to `asOf`. */
export type EvaluatorContext = {
  window: DateRange;
  variableCentsPerMile: number;
  fixedCentsPerDay: number;
  milesPerDay: number;
  estimatedLoadedMiles: number | null;
  dest: { deliveries: number; nextEmptyMiles: number; nextDays: number; costAfter: number; fromFleet: boolean };
  lane: MetricValues | null;
  fleet: MetricValues;
};

export async function evaluatorContext(tx: Tx, asOf: string, origin: string, dest: string, model: CostModel): Promise<EvaluatorContext> {
  const window = { from: addDays(asOf, -89), to: asOf };
  const m = ["loads", "variable_cost_per_mile", "loaded_miles", "run_days", "avg_next_empty_miles", "avg_days_to_next_load", "reposition_cost_per_load", "revenue_per_loaded_mile", "margin_per_mile", "margin_per_day", "round_trip_margin_per_mile", "round_trip_margin_per_day", "avg_length_of_haul"];
  const [fleetR, laneR, destR, dist] = await Promise.all([
    queryMetrics(tx, { metrics: m, dateRange: window }),
    queryMetrics(tx, { metrics: m, dateRange: window, filters: { lane: `${origin}>${dest}` } }),
    queryMetrics(tx, { metrics: m, dateRange: window, filters: { dest_market: dest } }),
    tx.execute(sql`
      select round((2 * 3958.8 * asin(sqrt(power(sin(radians(d.lat - o.lat) / 2), 2) + cos(radians(o.lat)) * cos(radians(d.lat)) * power(sin(radians(d.lon - o.lon) / 2), 2)))) * 1.17 + 4)::float8 as miles
      from markets o, markets d where o.code = ${origin} and d.code = ${dest}`) as unknown as Promise<{ miles: number }[]>,
  ]);
  const fleet = fleetR.rows[0]!.values;
  const lane = laneR.rows[0]!.values;
  const d = destR.rows[0]!.values;
  const destOk = (d.loads ?? 0) >= 5;
  const laneOk = (lane.loads ?? 0) >= 3;
  const mpd = (v: MetricValues) => (v.loaded_miles && v.run_days ? v.loaded_miles / v.run_days : null);
  return {
    window,
    variableCentsPerMile: fleet.variable_cost_per_mile ?? (model.driverPayCentsPerMile * (1 + model.driverBenefitsPercent / 100) + (model.defaultDieselCentsPerGallon / model.defaultMpg) + model.maintenanceCentsPerMile + model.tiresCentsPerMile + model.tollsCentsPerMile),
    fixedCentsPerDay: fixedCentsPerDay(model),
    milesPerDay: (laneOk ? mpd(lane) : null) ?? mpd(fleet) ?? 450,
    estimatedLoadedMiles: laneOk && lane.avg_length_of_haul ? Math.round(lane.avg_length_of_haul) : (dist[0]?.miles ?? null),
    dest: destOk
      ? { deliveries: d.loads ?? 0, nextEmptyMiles: d.avg_next_empty_miles ?? 0, nextDays: d.avg_days_to_next_load ?? 0, costAfter: d.reposition_cost_per_load ?? 0, fromFleet: false }
      : { deliveries: d.loads ?? 0, nextEmptyMiles: fleet.avg_next_empty_miles ?? 0, nextDays: fleet.avg_days_to_next_load ?? 0, costAfter: fleet.reposition_cost_per_load ?? 0, fromFleet: true },
    lane: laneOk ? lane : null,
    fleet,
  };
}

export type Evaluation = {
  loadedMiles: number; emptyMiles: number; totalMiles: number; days: number;
  revenuePerLoadedMile: number; variableCost: number; fixedCost: number; netMargin: number; marginPerMile: number; marginPerDay: number;
  costAfter: number; roundTripMargin: number; roundTripPerMile: number; roundTripPerDay: number;
  verdict: "better" | "similar" | "worse"; verdictText: string;
};

/** Price a proposed load. Pure, so it is unit-tested directly. */
export function evaluateLoad(input: EvaluatorInput, c: EvaluatorContext): Evaluation | null {
  const loadedMiles = input.loadedMiles && input.loadedMiles > 0 ? input.loadedMiles : c.estimatedLoadedMiles;
  if (!loadedMiles || input.rateCents <= 0) return null;
  const emptyMiles = Math.max(0, input.emptyMiles ?? 0);
  const totalMiles = loadedMiles + emptyMiles;
  const runDays = Math.max(0.25, loadedMiles / c.milesPerDay);
  const emptyDays = emptyMiles / c.milesPerDay;
  const days = runDays + emptyDays;
  const variableCost = c.variableCentsPerMile * totalMiles;
  const fixedCost = c.fixedCentsPerDay * days;
  const netMargin = input.rateCents - variableCost - fixedCost;
  // Same swap as round_trip_margin: drop the cost of reaching this pickup, add the destination's typical cost after delivery.
  const costBefore = c.variableCentsPerMile * emptyMiles + c.fixedCentsPerDay * emptyDays;
  const roundTripMargin = netMargin + costBefore - c.dest.costAfter;
  const roundTripPerDay = roundTripMargin / (runDays + c.dest.nextDays);
  const roundTripPerMile = roundTripMargin / (loadedMiles + c.dest.nextEmptyMiles);
  const benchmark = c.fleet.round_trip_margin_per_day ?? c.fleet.margin_per_day ?? 0;
  const gap = roundTripPerDay - benchmark;
  const band = Math.max(1500, Math.abs(benchmark) * 0.15); // within $15 a day, or 15%, counts as similar
  const verdict = gap > band ? "better" : gap < -band ? "worse" : "similar";
  const dollars = (x: number) => `${x < 0 ? "−" : ""}$${Math.abs(x / 100).toFixed(0)}`;
  const verdictText = verdict === "better"
    ? `Earns ${dollars(roundTripPerDay)} per truck-day including the trip after delivery, ${dollars(gap)} a day more than your average load in the last 90 days.`
    : verdict === "worse"
      ? `Earns ${dollars(roundTripPerDay)} per truck-day including the trip after delivery, ${dollars(-gap)} a day less than your average load in the last 90 days.`
      : `Earns ${dollars(roundTripPerDay)} per truck-day including the trip after delivery, about the same as your average load in the last 90 days (${dollars(benchmark)}).`;
  return {
    loadedMiles, emptyMiles, totalMiles, days, revenuePerLoadedMile: input.rateCents / loadedMiles, variableCost, fixedCost, netMargin,
    marginPerMile: netMargin / totalMiles, marginPerDay: netMargin / days, costAfter: c.dest.costAfter, roundTripMargin, roundTripPerMile, roundTripPerDay,
    verdict, verdictText,
  };
}
