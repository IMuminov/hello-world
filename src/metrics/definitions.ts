/**
 * Metric definitions (PLAN.md sections 6 and 8.4). Every KPI is defined here once and used by dashboards,
 * detectors and the copilot through queryMetrics().
 *
 * Two kinds:
 * - Base metrics are a SQL aggregate over fact_load (alias `f`). They add up across groups.
 * - Derived metrics are ratios of base metrics, computed after aggregation so that, for example, revenue per mile
 *   for a group is total revenue ÷ total miles, never an average of per-load ratios.
 *
 * Units: money is cents; "per mile" is cents per mile; ratios are 0..1.
 */

export type MetricUnit =
  | "cents" | "cents_per_mile" | "cents_per_day" | "miles" | "count" | "ratio" | "days" | "hours" | "gallons" | "mpg";

/** Which direction is good, for colouring changes. null when neither is better. */
export type Better = "higher" | "lower" | null;

type Common = { key: string; label: string; description: string; unit: MetricUnit; better: Better };
export type BaseMetric = Common & { kind: "base"; sql: string };
export type DerivedContext = { days: number };
export type DerivedMetric = Common & {
  kind: "derived";
  deps: string[];
  compute: (v: Record<string, number | null>, ctx: DerivedContext) => number | null;
};
export type MetricDef = BaseMetric | DerivedMetric;

const base = (key: string, label: string, unit: MetricUnit, sql: string, description: string, better: Better = null): BaseMetric =>
  ({ kind: "base", key, label, unit, sql, description, better });

const ratio = (a: number | null | undefined, b: number | null | undefined) => (a == null || b == null || b === 0 ? null : a / b);

const derived = (
  key: string, label: string, unit: MetricUnit, deps: string[], compute: DerivedMetric["compute"], description: string, better: Better = null,
): DerivedMetric => ({ kind: "derived", key, label, unit, deps, compute, description, better });

export const METRICS: MetricDef[] = [
  // --- Volume -----------------------------------------------------------------------------------------------
  base("loads", "Loads", "count", "count(*)", "Number of loads delivered in the period.", "higher"),
  base("loaded_miles", "Loaded miles", "miles", "sum(f.loaded_miles)", "Miles driven with freight.", "higher"),
  base("empty_miles", "Empty miles", "miles", "sum(f.empty_miles)", "Miles driven empty to reach a pickup (deadhead).", "lower"),
  base("total_miles", "Total miles", "miles", "sum(f.total_miles)", "Loaded plus empty miles.", "higher"),
  base("truck_days", "Truck-days", "days", "sum(f.truck_days)", "Days the loads occupied trucks, including waiting and driving empty to them.", null),
  base("active_trucks", "Active trucks", "count", "count(distinct f.truck_id)", "Trucks that delivered at least one load in the period.", "higher"),
  base("active_drivers", "Active drivers", "count", "count(distinct f.driver_id)", "Drivers who delivered at least one load in the period.", null),

  // --- Revenue ----------------------------------------------------------------------------------------------
  base("revenue", "Revenue", "cents", "sum(f.revenue_cents)", "Linehaul + fuel surcharge + accessorials, by delivery date.", "higher"),
  base("linehaul", "Linehaul", "cents", "sum(f.linehaul_cents)", "Linehaul revenue.", "higher"),
  base("fuel_surcharge", "Fuel surcharge", "cents", "sum(f.fsc_cents)", "Fuel surcharge revenue.", "higher"),
  base("accessorials", "Accessorials", "cents", "sum(f.accessorial_cents)", "Detention, lumper and other accessorial revenue.", "higher"),

  // --- Costs ------------------------------------------------------------------------------------------------
  base("fuel_cost", "Fuel", "cents", "sum(f.fuel_cents)", "Fuel used by the loads: miles ÷ the truck's MPG × the price it paid.", "lower"),
  base("fuel_gallons", "Fuel gallons", "gallons", "sum(f.fuel_gallons)", "Gallons used by the loads.", "lower"),
  base("driver_pay", "Driver pay", "cents", "sum(f.driver_pay_cents)", "Driver pay including benefits and payroll taxes.", "lower"),
  base("tolls", "Tolls", "cents", "sum(f.tolls_cents)", "Tolls.", "lower"),
  base("maintenance", "Maintenance and tires", "cents", "sum(f.maintenance_cents + f.tires_cents)", "Repair, maintenance and tires.", "lower"),
  base("variable_cost", "Variable cost", "cents", "sum(f.variable_cost_cents)", "Fuel + driver pay + tolls + maintenance + tires.", "lower"),
  base("fixed_cost", "Fixed cost", "cents", "sum(f.fixed_cost_cents)", "Truck and trailer payments, insurance, permits and overhead, charged per truck-day.", "lower"),
  base("total_cost", "Total cost", "cents", "sum(f.variable_cost_cents + f.fixed_cost_cents)", "Variable plus fixed cost.", "lower"),

  // --- Margin -----------------------------------------------------------------------------------------------
  base("contribution", "Contribution margin", "cents", "sum(f.contribution_cents)", "Revenue − variable cost.", "higher"),
  base("net_margin", "Net margin", "cents", "sum(f.net_margin_cents)", "Contribution − fixed cost.", "higher"),

  // --- Service and detention --------------------------------------------------------------------------------
  base("appt_stops", "Stops with appointment", "count", "sum(f.appt_stops)", "Stops that had an appointment window.", null),
  base("on_time_stops", "On-time stops", "count", "sum(f.on_time_stops)", "Stops arrived by the end of the appointment window.", "higher"),
  base("detention_hours", "Detention hours", "hours", "sum(f.detention_hours)", "Hours at stops beyond the customer's free time.", "lower"),
  base("detention_potential", "Detention earned", "cents", "sum(f.detention_potential_cents)", "Detention hours × the customer's detention rate.", null),
  base("detention_billed", "Detention billed", "cents", "sum(f.detention_billed_cents)", "Detention charges on the loads.", "higher"),

  base("pickup_dwell_hours", "Hours at pickups", "hours", "sum(f.pickup_dwell_hours)", "Hours between arrival and departure at pickup stops with both times recorded.", "lower"),
  base("pickup_dwell_stops", "Timed pickups", "count", "sum(f.pickup_dwell_stops)", "Pickup stops with arrival and departure times.", null),
  base("delivery_dwell_hours", "Hours at deliveries", "hours", "sum(f.delivery_dwell_hours)", "Hours between arrival and departure at delivery stops with both times recorded.", "lower"),
  base("delivery_dwell_stops", "Timed deliveries", "count", "sum(f.delivery_dwell_stops)", "Delivery stops with arrival and departure times.", null),

  // --- Repositioning (what happens after delivery; PLAN.md 5.4) ---------------------------------------------
  base("run_days", "Days loaded", "days", "sum(f.run_days)", "Days from pickup to delivery.", null),
  base("reposition_in", "Cost to reach pickup", "cents", "sum(f.reposition_in_cents)", "Cost of the empty miles and waiting before each load's pickup (part of its net margin).", "lower"),
  base("reposition_out", "Cost after delivery", "cents", "sum(f.reposition_out_cents)", "Cost of the empty miles and waiting before the truck's next load after each delivery.", "lower"),
  base("next_empty_miles", "Empty miles after delivery", "miles", "sum(f.next_empty_miles)", "Empty miles the truck drove to its next pickup after each delivery.", "lower"),
  base("next_days", "Days to next load", "days", "sum(f.next_days)", "Days from each delivery to the truck's next pickup (waiting and driving empty).", "lower"),
  base("loads_next_estimated", "Loads without a next load yet", "count", "count(*) filter (where f.next_is_estimated)", "Loads whose truck has no later load yet; what follows them is estimated from the destination's average.", null),

  // --- Data quality of the figures --------------------------------------------------------------------------
  base("loads_miles_estimated", "Loads with estimated miles", "count", "count(*) filter (where f.miles_estimated)", "Loads whose loaded or empty miles were missing and were estimated.", "lower"),
  base("loads_driver_pay_actual", "Loads with recorded driver pay", "count", "count(*) filter (where f.driver_pay_is_actual)", "Loads whose driver pay came from the data rather than the cost model.", "higher"),
  base("loads_fuel_actual", "Loads with fuel from data", "count", "count(*) filter (where f.fuel_is_actual)", "Loads whose fuel cost used the truck's own MPG and prices paid.", "higher"),
  base("loads_maintenance_actual", "Loads with maintenance from records", "count", "count(*) filter (where f.maintenance_is_actual)", "Loads whose maintenance cost came from maintenance records.", "higher"),

  // --- Derived ----------------------------------------------------------------------------------------------
  derived("deadhead_pct", "Empty miles %", "ratio", ["empty_miles", "total_miles"], (v) => ratio(v.empty_miles, v.total_miles), "Empty miles ÷ total miles.", "lower"),
  derived("revenue_per_mile", "Revenue per mile", "cents_per_mile", ["revenue", "total_miles"], (v) => ratio(v.revenue, v.total_miles), "Revenue ÷ all miles (loaded and empty).", "higher"),
  derived("revenue_per_loaded_mile", "Revenue per loaded mile", "cents_per_mile", ["revenue", "loaded_miles"], (v) => ratio(v.revenue, v.loaded_miles), "Revenue ÷ loaded miles.", "higher"),
  derived("variable_cost_per_mile", "Variable cost per mile", "cents_per_mile", ["variable_cost", "total_miles"], (v) => ratio(v.variable_cost, v.total_miles), "Variable cost ÷ total miles.", "lower"),
  derived("cost_per_mile", "Cost per mile", "cents_per_mile", ["total_cost", "total_miles"], (v) => ratio(v.total_cost, v.total_miles), "Variable plus fixed cost ÷ total miles.", "lower"),
  derived("fixed_cost_per_truck_day", "Fixed cost per truck-day", "cents_per_day", ["fixed_cost", "truck_days"], (v) => ratio(v.fixed_cost, v.truck_days), "Fixed cost ÷ truck-days.", "lower"),
  derived("margin_per_mile", "Margin per mile", "cents_per_mile", ["net_margin", "total_miles"], (v) => ratio(v.net_margin, v.total_miles), "Net margin ÷ total miles.", "higher"),
  derived("margin_per_day", "Margin per truck-day", "cents_per_day", ["net_margin", "truck_days"], (v) => ratio(v.net_margin, v.truck_days), "Net margin ÷ truck-days the loads occupied.", "higher"),
  derived("contribution_per_mile", "Contribution per mile", "cents_per_mile", ["contribution", "total_miles"], (v) => ratio(v.contribution, v.total_miles), "Contribution margin ÷ total miles.", "higher"),
  derived("net_margin_pct", "Net margin %", "ratio", ["net_margin", "revenue"], (v) => ratio(v.net_margin, v.revenue), "Net margin ÷ revenue.", "higher"),
  derived("operating_ratio", "Operating ratio", "ratio", ["total_cost", "revenue"], (v) => ratio(v.total_cost, v.revenue), "Operating expenses ÷ revenue. Below 100% is profitable.", "lower"),
  derived("revenue_per_truck_week", "Revenue per truck per week", "cents", ["revenue", "active_trucks"], (v, c) => ratio(v.revenue, v.active_trucks == null ? null : v.active_trucks * (c.days / 7)), "Revenue ÷ active trucks ÷ weeks in the period.", "higher"),
  derived("miles_per_truck_week", "Miles per truck per week", "miles", ["total_miles", "active_trucks"], (v, c) => ratio(v.total_miles, v.active_trucks == null ? null : v.active_trucks * (c.days / 7)), "Total miles ÷ active trucks ÷ weeks in the period.", "higher"),
  derived("avg_length_of_haul", "Average length of haul", "miles", ["loaded_miles", "loads"], (v) => ratio(v.loaded_miles, v.loads), "Loaded miles ÷ loads.", null),
  derived("mpg", "Fuel economy", "mpg", ["total_miles", "fuel_gallons"], (v) => ratio(v.total_miles, v.fuel_gallons), "Miles ÷ gallons used (including idle).", "higher"),
  derived("on_time_pct", "On-time %", "ratio", ["on_time_stops", "appt_stops"], (v) => ratio(v.on_time_stops, v.appt_stops), "Stops arrived by the end of the appointment window ÷ stops with an appointment.", "higher"),
  derived("revenue_per_load", "Revenue per load", "cents", ["revenue", "loads"], (v) => ratio(v.revenue, v.loads), "Revenue ÷ loads.", "higher"),
  derived("margin_per_load", "Net margin per load", "cents", ["net_margin", "loads"], (v) => ratio(v.net_margin, v.loads), "Net margin ÷ loads.", "higher"),
  derived("avg_truck_days", "Truck-days per load", "days", ["truck_days", "loads"], (v) => ratio(v.truck_days, v.loads), "Truck-days ÷ loads.", null),
  derived("avg_pickup_dwell", "Average time at pickup", "hours", ["pickup_dwell_hours", "pickup_dwell_stops"], (v) => ratio(v.pickup_dwell_hours, v.pickup_dwell_stops), "Hours from arrival to departure, per timed pickup stop.", "lower"),
  derived("avg_delivery_dwell", "Average time at delivery", "hours", ["delivery_dwell_hours", "delivery_dwell_stops"], (v) => ratio(v.delivery_dwell_hours, v.delivery_dwell_stops), "Hours from arrival to departure, per timed delivery stop.", "lower"),
  derived(
    "round_trip_margin", "Round-trip margin", "cents", ["net_margin", "reposition_in", "reposition_out"],
    (v) => (v.net_margin == null ? null : v.net_margin + (v.reposition_in ?? 0) - (v.reposition_out ?? 0)),
    "Net margin if each load pays for getting the truck to its next load (empty miles and waiting after delivery) instead of for reaching its own pickup. Shows lanes that look profitable until the trip back is counted.",
    "higher",
  ),
  derived(
    "round_trip_margin_per_mile", "Round-trip margin per mile", "cents_per_mile", ["net_margin", "reposition_in", "reposition_out", "loaded_miles", "next_empty_miles"],
    (v) => (v.net_margin == null ? null : ratio(v.net_margin + (v.reposition_in ?? 0) - (v.reposition_out ?? 0), (v.loaded_miles ?? 0) + (v.next_empty_miles ?? 0))),
    "Round-trip margin ÷ (loaded miles + empty miles to the next load after delivery).", "higher",
  ),
  derived(
    "round_trip_margin_per_day", "Round-trip margin per day", "cents_per_day", ["net_margin", "reposition_in", "reposition_out", "run_days", "next_days"],
    (v) => (v.net_margin == null ? null : ratio(v.net_margin + (v.reposition_in ?? 0) - (v.reposition_out ?? 0), (v.run_days ?? 0) + (v.next_days ?? 0))),
    "Round-trip margin ÷ (days loaded + days until the next load after delivery).", "higher",
  ),
  derived("avg_next_empty_miles", "Empty miles to next load", "miles", ["next_empty_miles", "loads"], (v) => ratio(v.next_empty_miles, v.loads), "Average empty miles from each delivery to the truck's next pickup.", "lower"),
  derived("avg_days_to_next_load", "Days to next load", "days", ["next_days", "loads"], (v) => ratio(v.next_days, v.loads), "Average days from each delivery to the truck's next pickup.", "lower"),
  derived("reposition_cost_per_load", "Cost after delivery per load", "cents", ["reposition_out", "loads"], (v) => ratio(v.reposition_out, v.loads), "Average cost of the empty miles and waiting before the next load, per delivery.", "lower"),
  derived("unbilled_detention", "Unbilled detention", "cents", ["detention_potential", "detention_billed"], (v) => (v.detention_potential == null ? null : Math.max(0, v.detention_potential - (v.detention_billed ?? 0))), "Detention earned − detention billed.", "lower"),
];

export const METRIC_BY_KEY = new Map(METRICS.map((m) => [m.key, m]));

export function getMetric(key: string): MetricDef {
  const m = METRIC_BY_KEY.get(key);
  if (!m) throw new Error(`Unknown metric "${key}"`);
  return m;
}

/**
 * Dimensions metrics can be grouped and filtered by. `sql` is the grouping expression over fact_load `f`;
 * `label` optionally joins a readable name. Time dimensions are buckets of the delivery date.
 */
export type Dimension = {
  key: string; label: string; sql: string; time?: "day" | "week" | "month" | "quarter";
  join?: string; labelSql?: string;
};

export const DIMENSIONS: Dimension[] = [
  { key: "day", label: "Day", sql: "f.delivery_date", time: "day" },
  { key: "week", label: "Week", sql: "f.week_start", time: "week" },
  { key: "month", label: "Month", sql: "f.month_start", time: "month" },
  { key: "quarter", label: "Quarter", sql: "date_trunc('quarter', f.delivery_date)::date", time: "quarter" },
  { key: "truck", label: "Truck", sql: "f.truck_id", join: "left join trucks d_truck on d_truck.id = f.truck_id", labelSql: "d_truck.unit_number" },
  { key: "driver", label: "Driver", sql: "f.driver_id", join: "left join drivers d_driver on d_driver.id = f.driver_id", labelSql: "d_driver.name" },
  { key: "customer", label: "Customer", sql: "f.customer_id", join: "left join customers d_customer on d_customer.id = f.customer_id", labelSql: "d_customer.name" },
  { key: "lane", label: "Lane", sql: "f.lane" },
  { key: "origin_market", label: "Origin market", sql: "f.origin_market", join: "left join markets d_om on d_om.code = f.origin_market", labelSql: "d_om.name" },
  { key: "dest_market", label: "Destination market", sql: "f.dest_market", join: "left join markets d_dm on d_dm.code = f.dest_market", labelSql: "d_dm.name" },
  { key: "dispatcher", label: "Dispatcher", sql: "f.dispatcher" },
  { key: "equipment_type", label: "Equipment", sql: "f.equipment_type" },
];

export const DIMENSION_BY_KEY = new Map(DIMENSIONS.map((d) => [d.key, d]));

export function getDimension(key: string): Dimension {
  const d = DIMENSION_BY_KEY.get(key);
  if (!d) throw new Error(`Unknown dimension "${key}"`);
  return d;
}

/** Lane keys are stored as "ORIGIN>DEST"; shown as "ORIGIN → DEST". */
export const laneLabel = (lane: string | null) => (lane ? lane.replace(">", " → ") : "Unknown");
