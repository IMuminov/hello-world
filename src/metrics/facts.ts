/**
 * Builds fact_load: one row per load with revenue, miles, every cost and the margins (PLAN.md sections 6, 7, 8.4).
 *
 * Runs on the tenant-scoped connection (inside withOrg), so row-level security applies to every table it reads
 * and writes. Rebuild after each import and whenever the cost model changes. A full rebuild of 40,000 loads
 * takes a few seconds; incremental rebuilds can come later if needed.
 *
 * How each figure is derived (and whether it is "actual" or "estimated"):
 *
 * - Revenue: linehaul + fuel surcharge + accessorials as recorded on the load. Dated by delivery (local date in
 *   the organisation's time zone).
 * - Loaded miles: as recorded; if missing, estimated from origin and destination (straight line × 1.17 + 4).
 *   Empty miles: as recorded; if missing, estimated from the truck's previous delivery market. Either estimate
 *   sets miles_estimated.
 * - Truck-days: from the truck's previous delivery (or this pickup) to this delivery, capped by the cost model,
 *   at least 0.25. Waiting for a load and driving empty to it are charged to that load, the same way its empty
 *   miles are.
 * - Fuel: total miles ÷ the truck's MPG × the price the truck paid that month. Only diesel purchases count (not
 *   DEF, reefer fuel or other card items).
 *   MPG, in order of preference: ELD fuel used over the trailing three months; fuel purchases over the trailing
 *   three months; the cost-model default. Values outside the cost model's plausible range are ignored.
 *   Price: the truck's own purchases that month; the fleet's purchases that month; the cost-model default.
 *   fuel_is_actual when both MPG and price came from data.
 * - Driver pay: as recorded on the load, otherwise cost-model rate × total miles; benefits % added on top.
 * - Tolls: expenses of category "tolls" linked to the load, otherwise cost-model rate × miles.
 * - Maintenance and tires: when the organisation has maintenance records, each truck's spend in a month is
 *   spread over its loads that month by miles (tires are included in the records); otherwise cost-model rates.
 * - Fixed cost: cost-model fixed cost per truck-day × truck-days.
 * - Detention: per stop, hours beyond the customer's free time (cost-model default when not set) × its rate. The clock
 *   starts at arrival, or at the appointment time when the truck arrived early (shippers do not owe detention for
 *   a truck that came before its appointment).
 * - Repositioning (PLAN.md 5.4): the empty miles and waiting before a load's pickup are charged to that load above.
 *   run_days is pickup to delivery; the rest of truck_days is the time before pickup. reposition_in_cents is what that
 *   cost the load: variable cost × empty miles ÷ total miles, plus fixed cost × days before pickup ÷ truck-days.
 *   next_* are the same truck's next load's empty miles, days before pickup and reposition_in_cents, so a load can be
 *   judged by what delivering to its destination costs afterwards ("round-trip margin" in definitions.ts). When there
 *   is no next load yet (end of the data, truck sold) they are the destination market's average (next_is_estimated).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { costModels } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { rebuildTruckDays } from "./truck-days";
import { costModelSchema, DEFAULT_COST_MODEL, fixedCentsPerDay, parseCostModel, type CostModel } from "./cost-model";

export async function getCostModel(tx: Tx, orgId: string): Promise<CostModel> {
  const [row] = await tx
    .select({ params: costModels.params })
    .from(costModels)
    .where(eq(costModels.orgId, orgId))
    .orderBy(desc(costModels.effectiveFrom), desc(costModels.createdAt))
    .limit(1);
  return row ? parseCostModel(row.params) : DEFAULT_COST_MODEL;
}

/**
 * Save a new cost model and rebuild the facts with it in the same transaction, so every margin (explorer, lanes,
 * Overview, insights) moves together or not at all. The latest model applies to all loads; effective-dated models
 * are not yet used (see docs/STATUS.md).
 */
export async function saveCostModel(tx: Tx, orgId: string, model: CostModel, createdBy: string | null) {
  const parsed = costModelSchema.parse(model);
  await tx.insert(costModels).values({ orgId, effectiveFrom: new Date().toISOString().slice(0, 10), params: parsed, createdBy });
  return rebuildFacts(tx, orgId, parsed);
}

/** The organisation's cost model changes, newest first. */
export async function costModelHistory(tx: Tx, orgId: string, limit = 10) {
  return tx.select({ params: costModels.params, createdBy: costModels.createdBy, createdAt: costModels.createdAt })
    .from(costModels).where(eq(costModels.orgId, orgId)).orderBy(desc(costModels.createdAt)).limit(limit);
}

/** Road-mile estimate between two points: great-circle miles × 1.17 circuity + 4 (SQL expression). */
const roadMilesSql = (lat1: string, lon1: string, lat2: string, lon2: string) =>
  `round((2 * 3958.8 * asin(sqrt(power(sin(radians(${lat2} - ${lat1}) / 2), 2) + cos(radians(${lat1})) * cos(radians(${lat2})) * power(sin(radians(${lon2} - ${lon1}) / 2), 2)))) * 1.17 + 4)`;

export async function rebuildFacts(tx: Tx, orgId: string, model?: CostModel): Promise<{ loads: number; truckDays: number; ms: number }> {
  const t0 = Date.now();
  const m = model ?? (await getCostModel(tx, orgId));
  /** Numeric cost-model values are validated by zod; inlined as literals so Postgres types them as numbers. */
  const num = (v: number) => {
    if (!Number.isFinite(v)) throw new Error("Cost model value is not a finite number");
    return sql.raw(String(v));
  };
  const p = {
    org: orgId,
    cap: num(m.maxTruckDaysPerLoad),
    driverRate: num(m.driverPayCentsPerMile),
    benefits: num(1 + m.driverBenefitsPercent / 100),
    mpg: num(m.defaultMpg),
    mpgFloor: num(m.mpgFloor),
    mpgCeil: num(m.mpgCeiling),
    diesel: num(m.defaultDieselCentsPerGallon),
    maint: num(m.maintenanceCentsPerMile),
    tires: num(m.tiresCentsPerMile),
    tolls: num(m.tollsCentsPerMile),
    fixed: num(fixedCentsPerDay(m)),
    freeHours: num(m.detentionFreeHours),
    detRate: num(m.detentionCentsPerHour),
  };

  await tx.execute(sql`delete from fact_load where org_id = ${p.org}`);

  const result = await tx.execute(sql`
    with org as (
      select coalesce(time_zone, 'America/Chicago') as tz from organizations where id = ${p.org}
    ),
    base as (
      select l.*,
        case when l.truck_id is null then null else lag(l.delivery_at) over w end as prev_delivery_at,
        case when l.truck_id is null then null else lag(l.dest_market) over w end as prev_dest_market,
        (coalesce(l.delivery_at, l.pickup_at) at time zone (select tz from org))::date as d_date,
        (l.pickup_at at time zone (select tz from org))::date as p_date
      from loads l
      where l.org_id = ${p.org} and l.status <> 'cancelled'
      window w as (partition by l.truck_id order by l.pickup_at, l.id)
    ),
    miles as (
      select b.*,
        coalesce(b.loaded_miles,
          case when coalesce(ofa.lat, om.lat) is not null and coalesce(dfa.lat, dm.lat) is not null
            then ${sql.raw(roadMilesSql("coalesce(ofa.lat, om.lat)", "coalesce(ofa.lon, om.lon)", "coalesce(dfa.lat, dm.lat)", "coalesce(dfa.lon, dm.lon)"))}
          end, 0)::float8 as lm,
        coalesce(b.empty_miles,
          case when pm.lat is not null and coalesce(ofa.lat, om.lat) is not null
            then ${sql.raw(roadMilesSql("pm.lat", "pm.lon", "coalesce(ofa.lat, om.lat)", "coalesce(ofa.lon, om.lon)"))}
          end, 0)::float8 as em,
        (b.loaded_miles is null or b.empty_miles is null) as est,
        date_trunc('month', b.d_date)::date as mon
      from base b
      left join facilities ofa on ofa.id = b.origin_facility_id
      left join facilities dfa on dfa.id = b.dest_facility_id
      left join markets om on om.code = b.origin_market
      left join markets dm on dm.code = b.dest_market
      left join markets pm on pm.code = b.prev_dest_market
    ),
    -- Truck-months that have loads, with the miles those loads ran.
    tm as (
      select truck_id, mon, sum(lm + em) as mi from miles where truck_id is not null group by truck_id, mon
    ),
    tel as (
      select truck_id, date_trunc('month', day)::date as mon, sum(miles) as mi, sum(fuel_used_gallons) as gal
      from telematics_daily where org_id = ${p.org} and fuel_used_gallons is not null group by 1, 2
    ),
    fp as (
      select truck_id, date_trunc('month', (txn_at at time zone (select tz from org))::date)::date as mon, sum(gallons) as gal, sum(amount_cents) as amt
      from fuel_transactions where org_id = ${p.org} and truck_id is not null and coalesce(product, 'diesel') = 'diesel' group by 1, 2
    ),
    fleet_price as (
      select date_trunc('month', (txn_at at time zone (select tz from org))::date)::date as mon, sum(amount_cents)::float8 / nullif(sum(gallons), 0) as ppg
      from fuel_transactions where org_id = ${p.org} and coalesce(product, 'diesel') = 'diesel' group by 1
    ),
    -- One row per truck-month with load miles, ELD miles and fuel, and fuel purchases; trailing three-month MPG.
    tmon as (
      select coalesce(a.truck_id, b.truck_id, c.truck_id) as truck_id, coalesce(a.mon, b.mon, c.mon) as mon,
        a.mi as load_mi, b.mi as tel_mi, b.gal as tel_gal, c.gal as buy_gal, c.amt as buy_amt
      from tm a
      full join tel b on b.truck_id = a.truck_id and b.mon = a.mon
      full join fp c on c.truck_id = coalesce(a.truck_id, b.truck_id) and c.mon = coalesce(a.mon, b.mon)
    ),
    fuel_tm as (
      select t.truck_id, t.mon,
        sum(t.tel_mi) over w / nullif(sum(t.tel_gal) over w, 0) as eld_mpg,
        sum(t.load_mi) over w / nullif(sum(t.buy_gal) over w, 0) as buy_mpg,
        t.buy_amt::float8 / nullif(t.buy_gal, 0) as truck_ppg,
        fl.ppg as fleet_ppg
      from tmon t
      left join fleet_price fl on fl.mon = t.mon
      window w as (partition by t.truck_id order by t.mon range between interval '2 months' preceding and current row)
    ),
    fuel_rate as (
      select truck_id, mon,
        case when eld_mpg between ${p.mpgFloor} and ${p.mpgCeil} then eld_mpg
             when buy_mpg between ${p.mpgFloor} and ${p.mpgCeil} then buy_mpg end as mpg,
        coalesce(truck_ppg, fleet_ppg) as ppg
      from fuel_tm
    ),
    has_maint as (select exists (select 1 from maintenance_events where org_id = ${p.org}) as yes),
    maint_tm as (
      select truck_id, date_trunc('month', service_date)::date as mon, sum(parts_cents + labor_cents)::float8 as spend
      from maintenance_events where org_id = ${p.org} and truck_id is not null group by 1, 2
    ),
    tolls as (
      select load_id, sum(amount_cents) as amt from expenses where org_id = ${p.org} and category = 'tolls' and load_id is not null group by 1
    ),
    det as (
      select s.load_id,
        sum(greatest(0, extract(epoch from (s.departed_at - greatest(s.arrived_at, coalesce(s.appt_start, s.arrived_at)))) / 3600 - coalesce(c.detention_free_hours, ${p.freeHours}))) as hours,
        sum(greatest(0, extract(epoch from (s.departed_at - greatest(s.arrived_at, coalesce(s.appt_start, s.arrived_at)))) / 3600 - coalesce(c.detention_free_hours, ${p.freeHours})) * coalesce(c.detention_rate_cents, ${p.detRate})) as potential,
        count(*) filter (where s.appt_end is not null and s.arrived_at is not null) as appt_stops,
        count(*) filter (where s.appt_end is not null and s.arrived_at is not null and s.arrived_at <= s.appt_end) as on_time,
        sum(extract(epoch from (s.departed_at - s.arrived_at)) / 3600) filter (where s.stop_type = 'pickup') as pu_dwell,
        count(*) filter (where s.stop_type = 'pickup') as pu_n,
        sum(extract(epoch from (s.departed_at - s.arrived_at)) / 3600) filter (where s.stop_type = 'delivery') as de_dwell,
        count(*) filter (where s.stop_type = 'delivery') as de_n
      from load_stops s
      join loads l on l.id = s.load_id
      left join customers c on c.id = l.customer_id
      where s.org_id = ${p.org} and s.arrived_at is not null and s.departed_at is not null
      group by s.load_id
    ),
    billed as (
      select load_id, sum(amount_cents) as amt from load_charges where org_id = ${p.org} and charge_type = 'detention' group by 1
    ),
    costed as (
      select mi.*,
        mi.lm + mi.em as tm_miles,
        case when mi.pickup_at is null or mi.delivery_at is null then 1
          else least(${p.cap}::float8, greatest(0.25,
            extract(epoch from (mi.delivery_at - case
              when mi.prev_delivery_at is not null and mi.prev_delivery_at < mi.pickup_at
                then greatest(mi.prev_delivery_at, mi.pickup_at - ${p.cap} * interval '1 day')
              else mi.pickup_at end)) / 86400))
        end as tdays,
        fr.mpg as fr_mpg, fr.ppg as fr_ppg,
        (select yes from has_maint) as maint_actual,
        mt.spend as maint_spend, tmx.mi as truck_month_miles,
        tl.amt as tolls_actual,
        coalesce(d.hours, 0) as det_hours, coalesce(d.potential, 0) as det_potential,
        coalesce(d.appt_stops, 0) as appt_stops_n, coalesce(d.on_time, 0) as on_time_n,
        coalesce(d.pu_dwell, 0) as pu_dwell, coalesce(d.pu_n, 0) as pu_n, coalesce(d.de_dwell, 0) as de_dwell, coalesce(d.de_n, 0) as de_n,
        coalesce(bl.amt, 0) as det_billed
      from miles mi
      left join fuel_rate fr on fr.truck_id = mi.truck_id and fr.mon = mi.mon
      left join maint_tm mt on mt.truck_id = mi.truck_id and mt.mon = mi.mon
      left join tm tmx on tmx.truck_id = mi.truck_id and tmx.mon = mi.mon
      left join tolls tl on tl.load_id = mi.id
      left join det d on d.load_id = mi.id
      left join billed bl on bl.load_id = mi.id
    ),
    priced as (
      select c.*,
        round(c.tm_miles / coalesce(c.fr_mpg, ${p.mpg}) * coalesce(c.fr_ppg, ${p.diesel}))::bigint as fuel_c,
        c.tm_miles / coalesce(c.fr_mpg, ${p.mpg}) as fuel_gal,
        (c.fr_mpg is not null and c.fr_ppg is not null) as fuel_actual,
        round(coalesce(c.driver_pay_cents, c.tm_miles * ${p.driverRate}) * ${p.benefits})::bigint as driver_c,
        round(coalesce(c.tolls_actual, c.tm_miles * ${p.tolls}))::bigint as tolls_c,
        round(case when c.maint_actual then coalesce(c.maint_spend * c.tm_miles / nullif(c.truck_month_miles, 0), 0)
                   else c.tm_miles * ${p.maint} end)::bigint as maint_c,
        round(case when c.maint_actual then 0 else c.tm_miles * ${p.tires} end)::bigint as tires_c,
        round(${p.fixed} * c.tdays)::bigint as fixed_c,
        (c.linehaul_cents + c.fuel_surcharge_cents + c.accessorial_cents)::bigint as revenue_c
      from costed c
    ),
    -- Split truck-days into the run (pickup to delivery) and the time before pickup, and cost the time and empty
    -- miles before pickup: the empty-mile share of variable cost plus fixed cost for the days before pickup.
    inbound as (
      select p.*,
        least(p.tdays, case when p.pickup_at is null or p.delivery_at is null then p.tdays
          else greatest(0, extract(epoch from (p.delivery_at - p.pickup_at)) / 86400) end) as rdays,
        round(
          (p.fuel_c + p.driver_c + p.tolls_c + p.maint_c + p.tires_c) * p.em / nullif(p.tm_miles, 0)
          + p.fixed_c * (p.tdays - least(p.tdays, case when p.pickup_at is null or p.delivery_at is null then p.tdays
              else greatest(0, extract(epoch from (p.delivery_at - p.pickup_at)) / 86400) end)) / nullif(p.tdays, 0)
        )::bigint as in_c
      from priced p
    ),
    -- The same truck's next load: what delivering here cost in empty miles, days and money before the truck earned again.
    nxt as (
      select i.*,
        case when i.truck_id is not null then lead(i.id) over tw end as nx_id,
        case when i.truck_id is not null then lead(i.em) over tw end as nx_em,
        case when i.truck_id is not null then lead(i.tdays - i.rdays) over tw end as nx_days,
        case when i.truck_id is not null then lead(i.in_c) over tw end as nx_cost
      from inbound i
      window tw as (partition by i.truck_id order by i.pickup_at, i.id)
    ),
    mkt as (
      select dest_market, avg(nx_em) as em, avg(nx_days) as days, avg(nx_cost) as cost from nxt where nx_id is not null group by 1
    ),
    fleet as (select avg(nx_em) as em, avg(nx_days) as days, avg(nx_cost) as cost from nxt where nx_id is not null)
    insert into fact_load (
      org_id, load_id, delivery_date, pickup_date, week_start, month_start, customer_id, truck_id, driver_id, dispatcher,
      equipment_type, origin_market, dest_market, lane, loaded_miles, empty_miles, total_miles, miles_estimated, truck_days,
      revenue_cents, linehaul_cents, fsc_cents, accessorial_cents, detention_billed_cents,
      fuel_cents, fuel_gallons, fuel_is_actual, driver_pay_cents, driver_pay_is_actual, tolls_cents, maintenance_cents,
      maintenance_is_actual, tires_cents, variable_cost_cents, contribution_cents, fixed_cost_cents, net_margin_cents,
      costs_are_actual, detention_hours, detention_potential_cents, on_time_stops, appt_stops,
      pickup_dwell_hours, pickup_dwell_stops, delivery_dwell_hours, delivery_dwell_stops,
      run_days, reposition_in_cents, next_load_id, next_empty_miles, next_days, reposition_out_cents, next_is_estimated, built_at
    )
    select
      ${p.org}::uuid, p.id, p.d_date, p.p_date, date_trunc('week', p.d_date)::date, p.mon, p.customer_id, p.truck_id, p.driver_id, p.dispatcher,
      p.equipment_type, p.origin_market, p.dest_market,
      case when p.origin_market is not null and p.dest_market is not null then p.origin_market || '>' || p.dest_market end,
      p.lm, p.em, p.tm_miles, p.est, p.tdays,
      p.revenue_c, p.linehaul_cents, p.fuel_surcharge_cents, p.accessorial_cents, p.det_billed,
      p.fuel_c, p.fuel_gal, p.fuel_actual, p.driver_c, p.driver_pay_cents is not null, p.tolls_c, p.maint_c,
      p.maint_actual, p.tires_c,
      p.fuel_c + p.driver_c + p.tolls_c + p.maint_c + p.tires_c,
      p.revenue_c - (p.fuel_c + p.driver_c + p.tolls_c + p.maint_c + p.tires_c),
      p.fixed_c,
      p.revenue_c - (p.fuel_c + p.driver_c + p.tolls_c + p.maint_c + p.tires_c) - p.fixed_c,
      -- Fixed costs come from the cost model until accounting data is connected, so a margin is never fully actual yet.
      false,
      p.det_hours, round(p.det_potential)::bigint, p.on_time_n, p.appt_stops_n,
      p.pu_dwell, p.pu_n, p.de_dwell, p.de_n,
      p.rdays, coalesce(p.in_c, 0), p.nx_id,
      coalesce(p.nx_em, mk.em, fl.em, 0), coalesce(p.nx_days, mk.days, fl.days, 0), round(coalesce(p.nx_cost, mk.cost, fl.cost, 0))::bigint,
      p.nx_id is null, now()
    from nxt p
    left join mkt mk on mk.dest_market is not distinct from p.dest_market
    cross join fleet fl
  `);
  const truckDays = await rebuildTruckDays(tx, orgId);
  return { loads: (result as unknown as { count?: number }).count ?? 0, truckDays, ms: Date.now() - t0 };
}
