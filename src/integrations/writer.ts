/**
 * Writes a connector's canonical records into the organisation's tables, inside withOrg (row-level security applies).
 * Vehicles and drivers go through the same entity resolution as file imports (src/ingest/resolve.ts): a provider's
 * "Unit 214" with a VIN becomes the truck already known from the dispatch system rather than a duplicate, and the
 * provider's id is kept in external_ids so later syncs match directly. Daily rows are upserted, so a re-sync of an
 * overlapping range corrects earlier figures instead of adding to them.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { Resolver } from "@/ingest/resolve";
import type { SyncResult } from "./types";

export type WriteStats = {
  vehicles: { seen: number; created: number; matched: number };
  drivers: { seen: number; created: number; matched: number };
  telematicsDays: number; hosDays: number; fuel: number;
  /** Records skipped because their vehicle or driver is unknown. */
  unmatched: { telematics: number; hos: number };
};

const chunks = <T>(xs: T[], n = 2000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const round = (x: number | null | undefined, d = 3) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

export async function writeSync(tx: Tx, orgId: string, providerKey: string, data: SyncResult): Promise<WriteStats> {
  const source = `api:${providerKey}`;
  const stats: WriteStats = { vehicles: { seen: 0, created: 0, matched: 0 }, drivers: { seen: 0, created: 0, matched: 0 }, telematicsDays: 0, hosDays: 0, fuel: 0, unmatched: { telematics: 0, hos: 0 } };
  const r = new Resolver(tx, orgId, source);
  await r.load();

  // Provider ids already stored on trucks and drivers.
  const known = async (table: "trucks" | "drivers") => new Map(((await tx.execute(sql`
    select id, external_ids ->> ${providerKey} as ext from ${sql.identifier(table)} where org_id = ${orgId} and external_ids ? ${providerKey}`)) as unknown as { id: string; ext: string }[]).map((x) => [x.ext, x.id]));
  const truckByExt = await known("trucks");
  const driverByExt = await known("drivers");

  for (const v of data.vehicles ?? []) {
    stats.vehicles.seen++;
    let id = truckByExt.get(v.externalId) ?? null;
    if (!id) {
      id = await r.unit("truck", v.unit || null, { vin: v.vin, create: v.active !== false });
      if (!id) continue;
      if (r.createdIds.has(id)) stats.vehicles.created++; else stats.vehicles.matched++;
      truckByExt.set(v.externalId, id);
    } else stats.vehicles.matched++;
    // Keep the provider id; fill in VIN and model only where the truck has none (the customer's own data wins).
    await tx.execute(sql`update trucks set external_ids = external_ids || jsonb_build_object(${providerKey}::text, ${v.externalId}::text),
      vin = coalesce(vin, ${v.vin || null}), make = coalesce(make, ${v.make || null}), model = coalesce(model, ${v.model || null}), year = coalesce(year, ${v.year ?? null}::int)
      where id = ${id}`);
  }
  for (const d of data.drivers ?? []) {
    stats.drivers.seen++;
    let id = driverByExt.get(d.externalId) ?? null;
    if (!id) {
      id = await r.driver(d.name || null, d.code || null, { create: d.active !== false });
      if (!id) continue;
      if (r.createdIds.has(id)) stats.drivers.created++; else stats.drivers.matched++;
      driverByExt.set(d.externalId, id);
    } else stats.drivers.matched++;
    await tx.execute(sql`update drivers set external_ids = external_ids || jsonb_build_object(${providerKey}::text, ${d.externalId}::text) where id = ${id}`);
  }
  await r.saveLinks();

  const tel = (data.telematics ?? []).flatMap((t) => {
    const truck = truckByExt.get(t.vehicleExternalId);
    if (!truck) { stats.unmatched.telematics++; return []; }
    return [{ truck_id: truck, day: t.day, miles: round(t.miles, 1) ?? 0, engine_hours: round(t.engineHours, 2) ?? 0, idle_hours: round(t.idleHours, 2) ?? 0,
      fuel: round(t.fuelUsedGallons, 2), odo_start: round(t.odometerStart, 1), odo_end: round(t.odometerEnd, 1) }];
  });
  for (const c of chunks(tel)) {
    await tx.execute(sql`
      insert into telematics_daily (org_id, truck_id, day, miles, engine_hours, idle_hours, fuel_used_gallons, odometer_start, odometer_end, source)
      select ${orgId}, x.truck_id, x.day, x.miles, x.engine_hours, x.idle_hours, x.fuel, x.odo_start, x.odo_end, ${source}
      from jsonb_to_recordset(${JSON.stringify(c)}::jsonb) as x(truck_id uuid, day date, miles float8, engine_hours float8, idle_hours float8, fuel float8, odo_start float8, odo_end float8)
      on conflict (org_id, truck_id, day) do update set miles = excluded.miles, engine_hours = excluded.engine_hours, idle_hours = excluded.idle_hours,
        fuel_used_gallons = coalesce(excluded.fuel_used_gallons, telematics_daily.fuel_used_gallons), odometer_start = excluded.odometer_start,
        odometer_end = excluded.odometer_end, source = excluded.source`);
    stats.telematicsDays += c.length;
  }

  const hos = (data.hos ?? []).flatMap((h) => {
    const driver = driverByExt.get(h.driverExternalId);
    if (!driver) { stats.unmatched.hos++; return []; }
    return [{ driver_id: driver, day: h.day, driving: round(h.drivingHours, 2) ?? 0, on_duty: round(h.onDutyHours, 2) ?? 0, off_duty: round(h.offDutyHours, 2) ?? 0, sleeper: round(h.sleeperHours, 2) ?? 0, violations: h.violations ?? 0 }];
  });
  for (const c of chunks(hos)) {
    await tx.execute(sql`
      insert into hos_daily (org_id, driver_id, day, driving_hours, on_duty_hours, off_duty_hours, sleeper_hours, violations, source)
      select ${orgId}, x.driver_id, x.day, x.driving, x.on_duty, x.off_duty, x.sleeper, x.violations, ${source}
      from jsonb_to_recordset(${JSON.stringify(c)}::jsonb) as x(driver_id uuid, day date, driving float8, on_duty float8, off_duty float8, sleeper float8, violations int)
      on conflict (org_id, driver_id, day) do update set driving_hours = excluded.driving_hours, on_duty_hours = excluded.on_duty_hours,
        off_duty_hours = excluded.off_duty_hours, sleeper_hours = excluded.sleeper_hours, violations = excluded.violations, source = excluded.source`);
    stats.hosDays += c.length;
  }

  const fuel = (data.fuel ?? []).filter((f) => f.gallons > 0).map((f) => ({
    ext: f.externalId, truck_id: f.vehicleExternalId ? truckByExt.get(f.vehicleExternalId) ?? null : null, driver_id: f.driverExternalId ? driverByExt.get(f.driverExternalId) ?? null : null,
    txn_at: f.txnAt.toISOString(), stop: f.stopName ?? null, city: f.city ?? null, state: f.state ? f.state.toUpperCase().slice(0, 2) : null,
    gallons: round(f.gallons, 3), ppg_milli: Math.round(f.pricePerGallon * 1000), amount_cents: Math.round(f.amount * 100),
    product: f.product ?? "diesel", vendor: f.vendor ?? null, last4: f.cardLast4 ?? null,
  }));
  for (const c of chunks(fuel)) {
    await tx.execute(sql`
      insert into fuel_transactions (org_id, truck_id, driver_id, txn_at, stop_name, city, state, gallons, price_per_gallon_milli, amount_cents, product, vendor, card_last4, source, external_id)
      select ${orgId}, x.truck_id, x.driver_id, x.txn_at, x.stop, x.city, x.state, x.gallons, x.ppg_milli, x.amount_cents, x.product, x.vendor, x.last4, ${source}, x.ext
      from jsonb_to_recordset(${JSON.stringify(c)}::jsonb) as x(ext text, truck_id uuid, driver_id uuid, txn_at timestamptz, stop text, city text, state text, gallons float8, ppg_milli int, amount_cents int, product text, vendor text, last4 text)
      on conflict (org_id, source, external_id) do update set truck_id = coalesce(excluded.truck_id, fuel_transactions.truck_id), driver_id = coalesce(excluded.driver_id, fuel_transactions.driver_id),
        txn_at = excluded.txn_at, gallons = excluded.gallons, price_per_gallon_milli = excluded.price_per_gallon_milli, amount_cents = excluded.amount_cents`);
    stats.fuel += c.length;
  }
  return stats;
}
