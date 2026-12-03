/**
 * Operations modules (PLAN.md 5.7–5.9, M6): Fleet Utilization, Fuel and Idle, Detention and Dwell. These read ELD days
 * (fact_truck_day, built from telematics_daily), fuel purchases and stop times, which fact_load does not carry, so they
 * live here rather than in the metric definitions. Pages and detectors call the same functions, so an insight's figures
 * are the ones its page shows for the same window. Everything runs inside withOrg (row-level security applies), and
 * every query also filters on the current organisation.
 *
 * Money is cents, prices are cents per gallon, ratios are 0..1.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { paddSql } from "@/lib/padd";
import type { CostModel } from "./cost-model";
import { addDays, daysInRange, type DateRange } from "./period";
import { AVAILABLE_DRIVING_HOURS_PER_DAY } from "./truck-days";

const ORG = sql.raw("nullif(current_setting('app.org_id', true), '')::uuid");
const TZ = sql.raw("(select coalesce(time_zone, 'America/Chicago') from organizations where id = nullif(current_setting('app.org_id', true), '')::uuid)");

type Row = Record<string, unknown>;
const n = (v: unknown) => (v == null ? null : Number(v));
const z = (v: unknown) => (v == null ? 0 : Number(v));
const div = (a: number | null, b: number | null) => (a == null || b == null || b === 0 ? null : a / b);

export function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Does the organisation have the data each module needs? Pages show what to connect when it does not. */
export async function operationsData(tx: Tx) {
  const [r] = (await tx.execute(sql`
    select
      exists (select 1 from telematics_daily where org_id = ${ORG}) as eld,
      exists (select 1 from hos_daily where org_id = ${ORG}) as hos,
      exists (select 1 from fuel_transactions where org_id = ${ORG}) as fuel,
      exists (select 1 from load_stops where org_id = ${ORG} and arrived_at is not null and departed_at is not null) as stops,
      (select max(day)::text from fact_truck_day where org_id = ${ORG}) as last_day
  `)) as unknown as { eld: boolean; hos: boolean; fuel: boolean; stops: boolean; last_day: string | null }[];
  return r!;
}

/** Diesel price paid, cents per gallon, over the range (fleet, then the cost-model default). */
export async function fleetDieselPrice(tx: Tx, range: DateRange, model: CostModel): Promise<number> {
  const [r] = (await tx.execute(sql`
    select sum(amount_cents)::float8 / nullif(sum(gallons), 0) as ppg from fuel_transactions
    where org_id = ${ORG} and coalesce(product, 'diesel') = 'diesel'
      and (txn_at at time zone ${TZ})::date between ${range.from}::date and ${range.to}::date
  `)) as unknown as { ppg: number | null }[];
  return r?.ppg ?? model.defaultDieselCentsPerGallon;
}

// ---------------------------------------------------------------------------------------------------------------
// Fuel and Idle (5.8): MPG and idle by truck, MPG by model
// ---------------------------------------------------------------------------------------------------------------
export type TruckFuelIdle = {
  truckId: string; unit: string; make: string | null; model: string | null; year: number | null; driver: string | null;
  eldDays: number; miles: number; engineHours: number; idleHours: number; idlePct: number | null; gallons: number | null; mpg: number | null;
  /** MPG with idle fuel (idle hours × the cost model's burn rate) taken out, so idling does not read as poor economy. */
  drivingMpg: number | null;
  /** Median driving MPG of the other trucks of the same make and model (null with fewer than two of them). */
  peerMpg: number | null;
  /** Price this truck paid for diesel (cents/gal), else the fleet's. */
  ppg: number;
  idleCostCents: number;
  /** Idle hours beyond the fleet's median idle share for the same engine hours, and their cost. */
  excessIdleHours: number; excessIdleCents: number;
};
export type FleetFuelIdle = {
  trucks: number; miles: number; engineHours: number; idleHours: number; idlePct: number | null; medianIdlePct: number | null;
  gallons: number; mpg: number | null; ppg: number; idleCostCents: number; excessIdleCents: number; idleGallonsPerHour: number;
};

/** Trucks need this many ELD days in the range to be compared. */
export const MIN_ELD_DAYS = 20;

export async function fuelIdleByTruck(tx: Tx, range: DateRange, model: CostModel): Promise<{ trucks: TruckFuelIdle[]; fleet: FleetFuelIdle }> {
  const rows = (await tx.execute(sql`
    with d as (
      select truck_id, count(*) filter (where engine_hours > 0) as days, sum(eld_miles) as miles, sum(engine_hours) as engine,
        sum(idle_hours) as idle, sum(fuel_used_gallons) as gal
      from fact_truck_day where org_id = ${ORG} and has_eld and day between ${range.from}::date and ${range.to}::date group by 1
    ),
    drv as (
      select distinct on (truck_id) truck_id, driver_id from fact_truck_day
      where org_id = ${ORG} and driver_id is not null and day between ${range.from}::date and ${range.to}::date
      group by truck_id, driver_id order by truck_id, count(*) desc
    ),
    price as (
      select truck_id, sum(amount_cents)::float8 / nullif(sum(gallons), 0) as ppg from fuel_transactions
      where org_id = ${ORG} and truck_id is not null and coalesce(product, 'diesel') = 'diesel'
        and (txn_at at time zone ${TZ})::date between ${range.from}::date and ${range.to}::date group by 1
    )
    select d.*, t.unit_number, t.make, t.model, t.year, dr.name as driver, p.ppg
    from d join trucks t on t.id = d.truck_id
    left join drv on drv.truck_id = d.truck_id left join drivers dr on dr.id = drv.driver_id
    left join price p on p.truck_id = d.truck_id
    order by t.unit_number
  `)) as unknown as Row[];
  const fleetPpg = await fleetDieselPrice(tx, range, model);
  const gph = model.idleGallonsPerHour;
  const trucks: TruckFuelIdle[] = rows.map((r) => {
    const engine = z(r.engine), idle = z(r.idle), gal = n(r.gal), miles = z(r.miles);
    const ppg = n(r.ppg) ?? fleetPpg;
    return {
      truckId: String(r.truck_id), unit: String(r.unit_number), make: (r.make as string) ?? null, model: (r.model as string) ?? null, year: n(r.year),
      driver: (r.driver as string) ?? null, eldDays: z(r.days), miles, engineHours: engine, idleHours: idle, idlePct: div(idle, engine),
      gallons: gal, mpg: gal && gal > 0 ? miles / gal : null,
      drivingMpg: gal && gal - idle * gph > 0 ? miles / (gal - idle * gph) : null, peerMpg: null, ppg, idleCostCents: Math.round(idle * gph * ppg),
      excessIdleHours: 0, excessIdleCents: 0,
    };
  });
  const compared = trucks.filter((t) => t.eldDays >= MIN_ELD_DAYS && t.idlePct != null);
  const medIdle = median(compared.map((t) => t.idlePct!));
  for (const t of trucks) {
    if (medIdle != null && t.eldDays >= MIN_ELD_DAYS) {
      t.excessIdleHours = Math.max(0, t.idleHours - medIdle * t.engineHours);
      t.excessIdleCents = Math.round(t.excessIdleHours * gph * t.ppg);
    }
    const peers = trucks.filter((x) => x !== t && x.make === t.make && x.model === t.model && x.eldDays >= MIN_ELD_DAYS && x.drivingMpg != null);
    t.peerMpg = peers.length >= 2 ? median(peers.map((x) => x.drivingMpg!)) : null;
  }
  const sum = (f: (t: TruckFuelIdle) => number) => trucks.reduce((s, t) => s + f(t), 0);
  const miles = sum((t) => t.miles), gallons = sum((t) => t.gallons ?? 0), engineHours = sum((t) => t.engineHours), idleHours = sum((t) => t.idleHours);
  return {
    trucks,
    fleet: {
      trucks: trucks.length, miles, engineHours, idleHours, idlePct: div(idleHours, engineHours), medianIdlePct: medIdle,
      gallons, mpg: div(miles, gallons), ppg: fleetPpg, idleCostCents: sum((t) => t.idleCostCents), excessIdleCents: sum((t) => t.excessIdleCents),
      idleGallonsPerHour: gph,
    },
  };
}

export type ModelFuel = {
  make: string; model: string; label: string; trucks: number; avgYear: number | null; miles: number; gallons: number; mpg: number | null;
  /** The rest of the fleet (all other models). */
  restMpg: number | null;
  /** Gallons beyond what the same miles would have used at the rest of the fleet's MPG, and their cost. */
  extraGallons: number; extraFuelCents: number;
  maintenanceCents: number; maintPerMile: number | null; restMaintPerMile: number | null;
  /** Maintenance per mile in the first and second half of the range: is it rising? */
  maintPerMileEarly: number | null; maintPerMileLate: number | null;
  truckIds: string[];
};

/** Fuel economy and maintenance by make and model (story 5): MPG from ELD miles and fuel used. */
export async function fuelByModel(tx: Tx, range: DateRange, model: CostModel): Promise<ModelFuel[]> {
  const mid = addDays(range.from, Math.floor(daysInRange(range) / 2));
  const rows = (await tx.execute(sql`
    with d as (
      select f.truck_id, sum(f.eld_miles) as miles, sum(f.fuel_used_gallons) as gal,
        sum(f.eld_miles) filter (where f.day < ${mid}::date) as miles_early, sum(f.eld_miles) filter (where f.day >= ${mid}::date) as miles_late
      from fact_truck_day f where f.org_id = ${ORG} and f.has_eld and f.day between ${range.from}::date and ${range.to}::date group by 1
    ),
    m as (
      select truck_id, sum(parts_cents + labor_cents) as spend,
        sum(parts_cents + labor_cents) filter (where service_date < ${mid}::date) as early,
        sum(parts_cents + labor_cents) filter (where service_date >= ${mid}::date) as late
      from maintenance_events where org_id = ${ORG} and truck_id is not null and service_date between ${range.from}::date and ${range.to}::date group by 1
    )
    select coalesce(t.make, '') as make, coalesce(t.model, '') as model, count(*)::int as trucks, avg(t.year)::float8 as year,
      sum(d.miles)::float8 as miles, sum(d.gal)::float8 as gal, sum(coalesce(m.spend, 0))::float8 as spend,
      sum(coalesce(m.early, 0))::float8 as early, sum(coalesce(m.late, 0))::float8 as late,
      sum(d.miles_early)::float8 as miles_early, sum(d.miles_late)::float8 as miles_late,
      array_agg(t.id::text) as ids
    from d join trucks t on t.id = d.truck_id left join m on m.truck_id = d.truck_id
    group by 1, 2 order by 1, 2
  `)) as unknown as Row[];
  const ppg = await fleetDieselPrice(tx, range, model);
  const tot = { miles: 0, gal: 0, spend: 0 };
  for (const r of rows) { tot.miles += z(r.miles); tot.gal += z(r.gal); tot.spend += z(r.spend); }
  return rows.map((r) => {
    const miles = z(r.miles), gal = z(r.gal), spend = z(r.spend);
    const restMpg = div(tot.miles - miles, tot.gal - gal);
    const extraGallons = restMpg && gal > 0 ? Math.max(0, gal - miles / restMpg) : 0;
    return {
      make: String(r.make), model: String(r.model), label: `${r.make} ${r.model}`.trim() || "Unknown model",
      trucks: z(r.trucks), avgYear: n(r.year), miles, gallons: gal, mpg: div(miles, gal), restMpg,
      extraGallons, extraFuelCents: Math.round(extraGallons * ppg),
      maintenanceCents: spend, maintPerMile: div(spend, miles), restMaintPerMile: div(tot.spend - spend, tot.miles - miles),
      maintPerMileEarly: div(z(r.early), n(r.miles_early)), maintPerMileLate: div(z(r.late), n(r.miles_late)),
      truckIds: (r.ids as string[]) ?? [],
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Fuel purchases (5.8): price paid against the fleet's own purchases in the same week and region
// ---------------------------------------------------------------------------------------------------------------
/** A week-and-region benchmark needs at least this many purchases. */
export const BENCHMARK_MIN_PURCHASES = 5;

export type DriverFuel = {
  driverId: string; name: string; purchases: number; gallons: number; ppg: number | null;
  /** Average cents per gallon above (or below) the benchmark, gallon-weighted. */
  vsBenchmark: number | null;
  /** (Price − benchmark) × gallons, summed: what the driver paid beyond the fleet's typical price. */
  overpaidCents: number;
  /** Share of gallons bought at least 15¢ above the benchmark. */
  premiumShare: number | null;
  topStops: string[];
};
export type StopFuel = { chain: string; purchases: number; gallons: number; ppg: number | null; vsBenchmark: number | null; overpaidCents: number };
export type FuelAnomaly = { kind: "over_tank" | "double_fill"; id: string; at: string; unit: string | null; driver: string | null; gallons: number; detail: string };
export type FuelPurchases = {
  totals: { purchases: number; gallons: number; amountCents: number; ppg: number | null; benchmarked: number; overpaidCents: number };
  /** EIA weekly retail average for the same weeks and regions, when that reference data is loaded. */
  retail: { ppg: number; gallons: number } | null;
  drivers: DriverFuel[];
  stops: StopFuel[];
  anomalies: FuelAnomaly[];
};

/**
 * Each diesel purchase is compared with the median price the fleet paid in the same week (local date, Monday start) and
 * EIA region (PADD). Purchases over the truck's tank size are left out of the price analysis and listed as anomalies,
 * together with two purchases by the same truck within three hours.
 */
export async function fuelPurchases(tx: Tx, range: DateRange): Promise<FuelPurchases> {
  const rows = (await tx.execute(sql`
    with p as (
      select f.id, f.truck_id, f.driver_id, f.txn_at, f.gallons, f.amount_cents, f.price_per_gallon_milli / 10.0 as ppg, f.stop_name, f.state,
        date_trunc('week', (f.txn_at at time zone ${TZ})::date)::date as wk,
        ${sql.raw(paddSql("f.state"))} as padd,
        coalesce(t.tank_gallons, 250) as tank,
        f.gallons > coalesce(t.tank_gallons, 250) as over_tank
      from fuel_transactions f left join trucks t on t.id = f.truck_id
      where f.org_id = ${ORG} and coalesce(f.product, 'diesel') = 'diesel'
        and (f.txn_at at time zone ${TZ})::date between ${range.from}::date and ${range.to}::date
    ),
    bench as (
      select wk, padd, percentile_cont(0.5) within group (order by ppg) as med, count(*) as n
      from p where not over_tank and padd is not null group by 1, 2
    ),
    eia as (
      select week, region, price_milli / 10.0 as ppg from diesel_prices
    )
    select p.id::text, p.driver_id::text, p.truck_id::text, p.txn_at::text as at, p.gallons, p.amount_cents, p.ppg, p.over_tank, p.tank,
      regexp_replace(coalesce(p.stop_name, 'Unknown stop'), '\\s*#\\s*\\d+$', '') as chain,
      case when b.n >= ${BENCHMARK_MIN_PURCHASES} then b.med end as bench,
      e.ppg as retail,
      d.name as driver, t.unit_number as unit,
      extract(epoch from (p.txn_at - lag(p.txn_at) over (partition by p.truck_id order by p.txn_at))) / 3600 as hours_since_prev
    from p
    left join bench b on b.wk = p.wk and b.padd = p.padd
    left join eia e on e.week = p.wk and e.region = p.padd
    left join drivers d on d.id = p.driver_id
    left join trucks t on t.id = p.truck_id
    order by p.txn_at
  `)) as unknown as Row[];

  const totals = { purchases: 0, gallons: 0, amountCents: 0, ppg: null as number | null, benchmarked: 0, overpaidCents: 0 };
  let retailGal = 0, retailAmt = 0, retailPaid = 0;
  const drivers = new Map<string, { name: string; purchases: number; gallons: number; amt: number; bGal: number; over: number; premGal: number; stops: Map<string, number> }>();
  const stops = new Map<string, { purchases: number; gallons: number; amt: number; bGal: number; over: number }>();
  const anomalies: FuelAnomaly[] = [];
  for (const r of rows) {
    const gal = z(r.gallons), amt = z(r.amount_cents), ppg = z(r.ppg);
    totals.purchases++; totals.gallons += gal; totals.amountCents += amt;
    if (r.over_tank) {
      anomalies.push({ kind: "over_tank", id: String(r.id), at: String(r.at), unit: (r.unit as string) ?? null, driver: (r.driver as string) ?? null, gallons: gal, detail: `${gal.toFixed(1)} gallons into a ${z(r.tank)}-gallon tank` });
      continue;
    }
    const h = n(r.hours_since_prev);
    if (h != null && h < 3 && r.truck_id) {
      anomalies.push({ kind: "double_fill", id: String(r.id), at: String(r.at), unit: (r.unit as string) ?? null, driver: (r.driver as string) ?? null, gallons: gal, detail: `second fill ${h < 1 ? `${Math.round(h * 60)} minutes` : `${h.toFixed(1)} hours`} after the previous one` });
    }
    const bench = n(r.bench);
    const diff = bench == null ? null : ppg - bench;
    if (diff != null) { totals.benchmarked++; totals.overpaidCents += diff * gal; }
    const retail = n(r.retail);
    if (retail != null) { retailGal += gal; retailAmt += retail * gal; retailPaid += amt; }
    const chain = String(r.chain);
    const s = stops.get(chain) ?? { purchases: 0, gallons: 0, amt: 0, bGal: 0, over: 0 };
    s.purchases++; s.gallons += gal; s.amt += amt;
    if (diff != null) { s.bGal += gal; s.over += diff * gal; }
    stops.set(chain, s);
    if (r.driver_id) {
      const id = String(r.driver_id);
      const d = drivers.get(id) ?? { name: String(r.driver ?? "Unknown"), purchases: 0, gallons: 0, amt: 0, bGal: 0, over: 0, premGal: 0, stops: new Map() };
      d.purchases++; d.gallons += gal; d.amt += amt;
      if (diff != null) { d.bGal += gal; d.over += diff * gal; if (diff >= 15) d.premGal += gal; }
      d.stops.set(chain, (d.stops.get(chain) ?? 0) + gal);
      drivers.set(id, d);
    }
  }
  totals.ppg = div(totals.amountCents, totals.gallons);
  totals.overpaidCents = Math.round(totals.overpaidCents);
  void retailPaid;
  return {
    totals,
    retail: retailGal > 0 ? { ppg: retailAmt / retailGal, gallons: retailGal } : null,
    drivers: [...drivers.entries()].map(([driverId, d]) => ({
      driverId, name: d.name, purchases: d.purchases, gallons: d.gallons, ppg: div(d.amt, d.gallons),
      vsBenchmark: div(d.over, d.bGal), overpaidCents: Math.round(d.over), premiumShare: div(d.premGal, d.bGal),
      topStops: [...d.stops.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c),
    })).sort((a, b) => b.overpaidCents - a.overpaidCents),
    stops: [...stops.entries()].map(([chain, s]) => ({
      chain, purchases: s.purchases, gallons: s.gallons, ppg: div(s.amt, s.gallons), vsBenchmark: div(s.over, s.bGal), overpaidCents: Math.round(s.over),
    })).sort((a, b) => b.gallons - a.gallons),
    anomalies: anomalies.sort((a, b) => b.at.localeCompare(a.at)),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Detention and Dwell (5.9)
// ---------------------------------------------------------------------------------------------------------------
export type DetentionRow = {
  id: string; name: string; sub: string | null;
  stops: number; avgDwell: number | null; detentionStops: number; detentionHours: number;
  earnedCents: number; billedCents: number; unbilledCents: number; billedShare: number | null;
  /** Customers (for a facility) or facilities (for a customer) behind most of the detention. */
  related: string[];
};
export type DetentionResult = { rows: DetentionRow[]; totals: Omit<DetentionRow, "id" | "name" | "sub" | "related"> & { unallocatedBilledCents: number } };

/**
 * Dwell and detention by facility or customer, for stops on loads delivered in the range. A stop's detention is the
 * time on site beyond the customer's free time, with the clock starting at arrival or at the appointment when the truck
 * came early (the same rule as fact_load), × the customer's rate (cost-model defaults when not set). Detention billed
 * on a load is split over its stops by their detention hours; billed detention on a load with no measured detention
 * stays in the totals only.
 */
export async function detention(tx: Tx, range: DateRange, model: CostModel, by: "facility" | "customer"): Promise<DetentionResult> {
  const rows = (await tx.execute(sql`
    with s as (
      select s.load_id, s.facility_id, l.customer_id,
        extract(epoch from (s.departed_at - s.arrived_at)) / 3600 as dwell,
        greatest(0, extract(epoch from (s.departed_at - greatest(s.arrived_at, coalesce(s.appt_start, s.arrived_at)))) / 3600
          - coalesce(c.detention_free_hours, ${model.detentionFreeHours})) as det_h,
        coalesce(c.detention_rate_cents, ${model.detentionCentsPerHour}) as rate
      from load_stops s
      join loads l on l.id = s.load_id
      join fact_load f on f.load_id = l.id
      left join customers c on c.id = l.customer_id
      where s.org_id = ${ORG} and f.org_id = ${ORG} and f.delivery_date between ${range.from}::date and ${range.to}::date
        and s.arrived_at is not null and s.departed_at is not null and s.departed_at >= s.arrived_at
    ),
    ld as (select load_id, sum(det_h) as h from s group by 1),
    bl as (
      select c.load_id, sum(c.amount_cents) as amt from load_charges c join fact_load f on f.load_id = c.load_id
      where c.org_id = ${ORG} and c.charge_type = 'detention' and f.delivery_date between ${range.from}::date and ${range.to}::date group by 1
    ),
    x as (
      select s.*, s.det_h * s.rate as earned, coalesce(bl.amt, 0) * s.det_h / nullif(ld.h, 0) as billed
      from s join ld using (load_id) left join bl using (load_id)
    ),
    g as (
      select ${by === "facility" ? sql.raw("x.facility_id") : sql.raw("x.customer_id")} as id,
        count(*) as stops, avg(dwell) as dwell, count(*) filter (where det_h > 0) as det_stops, sum(det_h) as det_h,
        sum(earned) as earned, sum(coalesce(billed, 0)) as billed
      from x group by 1
    ),
    rel as (
      select id, array_agg(name order by h desc) as names from (
        select ${by === "facility" ? sql.raw("x.facility_id") : sql.raw("x.customer_id")} as id, ${by === "facility" ? sql.raw("c.name") : sql.raw("fa.name")} as name, sum(x.det_h) as h
        from x left join customers c on c.id = x.customer_id left join facilities fa on fa.id = x.facility_id
        where x.det_h > 0 group by 1, 2
      ) q where name is not null group by id
    )
    select g.*, ${by === "facility" ? sql.raw("fa.name, concat_ws(', ', fa.city, fa.state) as sub") : sql.raw("c.name, c.customer_type as sub")}, rel.names,
      (select sum(amt) from bl where not exists (select 1 from ld where ld.load_id = bl.load_id and ld.h > 0)) as unallocated
    from g
    ${by === "facility" ? sql.raw("left join facilities fa on fa.id = g.id") : sql.raw("left join customers c on c.id = g.id")}
    left join rel on rel.id is not distinct from g.id
  `)) as unknown as Row[];
  const out: DetentionRow[] = rows.map((r) => {
    const earned = Math.round(z(r.earned)), billed = Math.round(z(r.billed));
    return {
      id: r.id == null ? "" : String(r.id), name: (r.name as string) ?? (by === "facility" ? "Unknown facility" : "Unknown customer"), sub: (r.sub as string) ?? null,
      stops: z(r.stops), avgDwell: n(r.dwell), detentionStops: z(r.det_stops), detentionHours: z(r.det_h),
      earnedCents: earned, billedCents: billed, unbilledCents: Math.max(0, earned - billed), billedShare: earned > 0 ? Math.min(1, billed / earned) : null,
      related: ((r.names as string[]) ?? []).slice(0, 3),
    };
  }).sort((a, b) => b.unbilledCents - a.unbilledCents);
  const sum = (f: (x: DetentionRow) => number) => out.reduce((s, x) => s + f(x), 0);
  const stops = sum((x) => x.stops), earned = sum((x) => x.earnedCents), billed = sum((x) => x.billedCents);
  return {
    rows: out,
    totals: {
      stops, avgDwell: stops ? out.reduce((s, x) => s + (x.avgDwell ?? 0) * x.stops, 0) / stops : null,
      detentionStops: sum((x) => x.detentionStops), detentionHours: sum((x) => x.detentionHours),
      earnedCents: earned, billedCents: billed, unbilledCents: sum((x) => x.unbilledCents), billedShare: earned > 0 ? Math.min(1, billed / earned) : null,
      unallocatedBilledCents: Math.round(z(rows[0]?.unallocated)),
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Fleet Utilization (5.7)
// ---------------------------------------------------------------------------------------------------------------
export type UtilRow = {
  id: string; label: string; sub: string | null; trucks: number;
  days: number; moving: number; idle: number; noDriver: number; shop: number;
  miles: number; revenueCents: number; milesPerWeek: number | null; revenuePerWeek: number | null;
  drivingHours: number; seatedDays: number;
  /** Driving hours used ÷ hours available on days with a driver (70 hours per 8 days). */
  hosUtil: number | null;
};
export type UtilWeek = { week: string; trucks: number; movingShare: number | null; milesPerTruck: number | null; noDriverTrucks: number; idleTruckDays: number };

/** Miles are ELD miles where the truck has ELD data, otherwise the miles of the loads delivered that day. */
export async function utilization(tx: Tx, range: DateRange): Promise<{ trucks: UtilRow[]; dispatchers: UtilRow[]; fleet: UtilRow; weeks: UtilWeek[] }> {
  const agg = (key: string) => sql.raw(`
    count(distinct f.truck_id)::int as trucks, count(*)::int as days,
    count(*) filter (where f.status = 'moving')::int as moving, count(*) filter (where f.status = 'idle')::int as idle,
    count(*) filter (where f.status = 'no_driver')::int as no_driver, count(*) filter (where f.status = 'shop')::int as shop,
    sum(case when f.has_eld then f.eld_miles else f.load_miles end)::float8 as miles, sum(f.revenue_cents)::float8 as revenue,
    sum(coalesce(f.driving_hours, 0))::float8 as driving, count(*) filter (where f.status in ('moving', 'idle'))::int as seated${key}`);
  const where = sql`f.org_id = ${ORG} and f.day between ${range.from}::date and ${range.to}::date`;
  const [byTruck, byDisp, fleetRows, weekRows] = await Promise.all([
    tx.execute(sql`
      select f.truck_id::text as id, t.unit_number as label, concat_ws(' ', t.make, t.model) as sub,
        (array_agg(f.dispatcher order by f.day desc) filter (where f.dispatcher is not null))[1] as dispatcher, ${agg("")}
      from fact_truck_day f join trucks t on t.id = f.truck_id where ${where} group by 1, 2, 3`),
    tx.execute(sql`select coalesce(f.dispatcher, 'Unassigned') as id, coalesce(f.dispatcher, 'Unassigned') as label, null as sub, ${agg("")} from fact_truck_day f where ${where} group by 1, 2`),
    tx.execute(sql`select 'fleet' as id, 'All trucks' as label, null as sub, ${agg("")} from fact_truck_day f where ${where}`),
    tx.execute(sql`
      select week, count(*)::int as trucks, sum(moving)::float8 / nullif(sum(days), 0) as moving_share, avg(miles)::float8 as miles_per_truck,
        count(*) filter (where no_driver >= 5)::int as no_driver_trucks, sum(idle)::int as idle_days
      from (
        select f.week_start::text as week, f.truck_id, count(*) as days, count(*) filter (where f.status = 'moving') as moving,
          count(*) filter (where f.status = 'idle') as idle, count(*) filter (where f.status = 'no_driver') as no_driver,
          sum(case when f.has_eld then f.eld_miles else f.load_miles end) as miles
        from fact_truck_day f where ${where} group by 1, 2
      ) w group by 1 order by 1`),
  ]);
  const toRow = (r: Row): UtilRow => {
    const days = z(r.days), miles = z(r.miles), rev = z(r.revenue), seated = z(r.seated), driving = z(r.driving);
    const weeks = days / 7;
    return {
      id: String(r.id), label: String(r.label), sub: (r.sub as string) || (r.dispatcher as string) || null, trucks: z(r.trucks),
      days, moving: z(r.moving), idle: z(r.idle), noDriver: z(r.no_driver), shop: z(r.shop),
      miles, revenueCents: rev, milesPerWeek: weeks ? miles / weeks : null, revenuePerWeek: weeks ? rev / weeks : null,
      drivingHours: driving, seatedDays: seated, hosUtil: seated ? driving / (seated * AVAILABLE_DRIVING_HOURS_PER_DAY) : null,
    };
  };
  const trucks = (byTruck as unknown as Row[]).map((r) => ({ ...toRow(r), dispatcher: (r.dispatcher as string) ?? null }));
  return {
    trucks: trucks.map((t) => ({ ...t, sub: [t.sub, t.dispatcher].filter(Boolean).join(" · ") || null })),
    dispatchers: (byDisp as unknown as Row[]).map(toRow).sort((a, b) => (a.milesPerWeek ?? 0) - (b.milesPerWeek ?? 0)),
    fleet: (fleetRows as unknown as Row[]).map(toRow)[0] ?? toRow({ id: "fleet", label: "All trucks" }),
    weeks: (weekRows as unknown as Row[]).map((r) => ({
      week: String(r.week), trucks: z(r.trucks), movingShare: n(r.moving_share), milesPerTruck: n(r.miles_per_truck), noDriverTrucks: z(r.no_driver_trucks), idleTruckDays: z(r.idle_days),
    })),
  };
}
