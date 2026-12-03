/**
 * Builds fact_truck_day: one row per truck per calendar day (Fleet Utilization, PLAN.md 5.7). fact_load only knows
 * days that carried a load; this table also holds the days a truck sat, so "days idle" and "trucks without a driver"
 * can be counted. Rebuilt with fact_load (rebuildFacts), inside withOrg.
 *
 * - Days: from the truck's first activity (ELD day or load) to the organisation's last data day; for trucks that are
 *   no longer active, to their last activity.
 * - eld_miles, engine_hours, idle_hours, fuel_used_gallons: telematics_daily for the day (null when the truck has no
 *   ELD data at all: has_eld false).
 * - load_miles, loads_delivered, revenue_cents: loads delivered that day (local date), loaded plus empty miles.
 * - driver_id, dispatcher: from the truck's latest load picked up on or before the day.
 * - status, first match wins:
 *     moving     ELD miles of at least 10 that day, or (no ELD) a load between its pickup and delivery days;
 *     shop       an unplanned repair or breakdown recorded that day;
 *     no_driver  the latest load's driver had left (termination date before the day), or the truck has had no load yet;
 *     idle       otherwise: waiting for a load, home time or a weekend.
 * - driving_hours, on_duty_hours: the seated driver's hos_daily row for the day.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

/** Driving hours a driver can practically use per day: the 70-hour / 8-day limit spread over the week (70 ÷ 8). */
export const AVAILABLE_DRIVING_HOURS_PER_DAY = 70 / 8;
/** A day with fewer ELD miles than this counts as not moving. */
export const MOVING_MILES = 10;

export async function rebuildTruckDays(tx: Tx, orgId: string): Promise<number> {
  await tx.execute(sql`delete from fact_truck_day where org_id = ${orgId}`);
  const r = await tx.execute(sql`
    with org as (select coalesce(time_zone, 'America/Chicago') as tz from organizations where id = ${orgId}),
    lds as (
      select l.id, l.truck_id, l.driver_id, l.dispatcher, l.pickup_at,
        (l.pickup_at at time zone (select tz from org))::date as pd,
        (coalesce(l.delivery_at, l.pickup_at) at time zone (select tz from org))::date as dd,
        coalesce(l.loaded_miles, 0) + coalesce(l.empty_miles, 0) as mi,
        l.linehaul_cents + l.fuel_surcharge_cents + l.accessorial_cents as rev
      from loads l where l.org_id = ${orgId} and l.truck_id is not null and l.status <> 'cancelled' and l.pickup_at is not null
    ),
    lastday as (
      select greatest((select max(day) from telematics_daily where org_id = ${orgId}), (select max(dd) from lds)) as d
    ),
    span as (
      select truck_id, min(d) as first, max(d) as last from (
        select truck_id, day as d from telematics_daily where org_id = ${orgId}
        union all select truck_id, pd from lds
        union all select truck_id, dd from lds
      ) x group by 1
    ),
    eld as (select distinct truck_id from telematics_daily where org_id = ${orgId}),
    days as (
      select s.truck_id, gs::date as day, (e.truck_id is not null) as has_eld
      from span s
      join trucks t on t.id = s.truck_id
      left join eld e on e.truck_id = s.truck_id
      cross join lastday ld
      cross join lateral generate_series(s.first, case when t.status = 'active' then greatest(s.last, ld.d) else s.last end, interval '1 day') gs
    ),
    delivered as (select truck_id, dd as day, sum(mi) as mi, count(*) as n, sum(rev) as rev from lds group by 1, 2),
    -- The truck's seated driver for each day: the latest load picked up on or before the day (equality joins keep this fast).
    seats as (
      select truck_id, driver_id, dispatcher, pd as from_d,
        lead(pd) over (partition by truck_id order by pickup_at, id) as to_d
      from lds
    ),
    seat_day as (
      select s.truck_id, gs::date as day, s.driver_id, s.dispatcher
      from seats s cross join lastday ld
      cross join lateral generate_series(s.from_d, coalesce(s.to_d - 1, ld.d), interval '1 day') gs
      where s.to_d is null or s.to_d > s.from_d
    ),
    on_load as (
      select distinct truck_id, gs::date as day from lds cross join lateral generate_series(pd, dd, interval '1 day') gs
    ),
    shop as (
      select distinct truck_id, service_date as day from maintenance_events
      where org_id = ${orgId} and truck_id is not null and category in ('repair', 'breakdown') and not planned
    )
    insert into fact_truck_day (
      org_id, truck_id, day, week_start, month_start, status, has_eld, eld_miles, engine_hours, idle_hours, fuel_used_gallons,
      load_miles, loads_delivered, revenue_cents, driver_id, dispatcher, driving_hours, on_duty_hours
    )
    select ${orgId}::uuid, d.truck_id, d.day, date_trunc('week', d.day)::date, date_trunc('month', d.day)::date,
      case
        when coalesce(tel.miles, 0) >= ${MOVING_MILES}
          or (not d.has_eld and ol.truck_id is not null) then 'moving'
        when sh.truck_id is not null then 'shop'
        when seat.driver_id is null or dr.termination_date < d.day then 'no_driver'
        else 'idle'
      end,
      d.has_eld,
      case when d.has_eld then coalesce(tel.miles, 0) end,
      case when d.has_eld then coalesce(tel.engine_hours, 0) end,
      case when d.has_eld then coalesce(tel.idle_hours, 0) end,
      tel.fuel_used_gallons,
      coalesce(dl.mi, 0), coalesce(dl.n, 0), coalesce(dl.rev, 0),
      case when dr.termination_date < d.day then null else seat.driver_id end,
      seat.dispatcher,
      h.driving_hours, h.on_duty_hours
    from days d
    left join telematics_daily tel on tel.org_id = ${orgId} and tel.truck_id = d.truck_id and tel.day = d.day
    left join delivered dl on dl.truck_id = d.truck_id and dl.day = d.day
    left join shop sh on sh.truck_id = d.truck_id and sh.day = d.day
    left join seat_day seat on seat.truck_id = d.truck_id and seat.day = d.day
    left join on_load ol on ol.truck_id = d.truck_id and ol.day = d.day
    left join drivers dr on dr.id = seat.driver_id
    left join hos_daily h on h.org_id = ${orgId} and h.driver_id = seat.driver_id and h.day = d.day and (dr.termination_date is null or dr.termination_date >= d.day)
  `);
  return (r as unknown as { count?: number }).count ?? 0;
}
