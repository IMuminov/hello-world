/**
 * Samsara (PLAN.md 8.2), with an API token the customer creates in Samsara (Settings → API Tokens) with read
 * access to vehicles, drivers, fuel & energy and hours of service. Reads:
 * - vehicles (GET /fleet/vehicles) and drivers (GET /fleet/drivers, active and deactivated);
 * - per-day distance, engine and idle time and fuel used from the fuel & energy report, one call per local day
 *   (the report returns totals for the range it is asked for);
 * - per-driver daily HOS durations (GET /fleet/hos/daily-logs).
 * Pagination: `after` = pagination.endCursor while pagination.hasNextPage. Samsara notes that the last 72 hours can
 * still change, which the sync's overlap (run.ts) re-reads.
 */
import {
  LITERS_PER_GALLON, METERS_PER_MILE, daysBetween, getJson, localDay, num, tzOffset,
  type CanonicalDriver, type CanonicalHosDay, type CanonicalTelematicsDay, type CanonicalVehicle, type Connector, type ConnectorCtx,
} from "../types";

const HOUR_MS = 3_600_000;
type Page<T> = { data: T; pagination?: { endCursor?: string; hasNextPage?: boolean } };

const base = (ctx: ConnectorCtx) => {
  const region = String(ctx.config.region ?? "us");
  return region === "eu" ? "https://api.eu.samsara.com" : region === "ca" ? "https://api.ca.samsara.com" : "https://api.samsara.com";
};
const auth = (ctx: ConnectorCtx) => ({ authorization: `Bearer ${ctx.credentials.apiToken ?? ""}` });

async function* pages<T>(ctx: ConnectorCtx, path: string, params: Record<string, string>): AsyncGenerator<T> {
  let after: string | undefined;
  for (let i = 0; i < 1000; i++) {
    const q = new URLSearchParams({ ...params, ...(after ? { after } : {}) });
    const body = await getJson<Page<T>>(ctx.fetch, `${base(ctx)}${path}?${q}`, auth(ctx), "Samsara");
    yield body.data;
    if (!body.pagination?.hasNextPage || !body.pagination.endCursor) return;
    after = body.pagination.endCursor;
  }
}

type SVehicle = { id: string; name?: string; vin?: string; make?: string; model?: string; year?: string | number };
type SDriver = { id: string; name?: string; username?: string; driverActivationStatus?: string };
type SFuel = { vehicleReports?: { vehicle: { id: string }; distanceTraveledMeters?: number; engineRunTimeDurationMs?: number; engineIdleTimeDurationMs?: number; fuelConsumedMl?: number }[] };
type SLog = {
  driver: { id: string; timezone?: string }; startTime: string;
  dutyStatusDurations?: { driveDurationMs?: number; onDutyDurationMs?: number; offDutyDurationMs?: number; sleeperBerthDurationMs?: number; yardMoveDurationMs?: number; waitingTimeDurationMs?: number };
};

export const samsara: Connector = {
  key: "samsara",
  name: "Samsara",
  status: "beta",
  supplies: ["vehicles", "drivers", "telematics", "hos"],
  credentialFields: [{ key: "apiToken", label: "API token", secret: true, help: "Starts with samsara_api_. Read-only scopes are enough." }],
  instructions:
    "In Samsara, open Settings → API Tokens → Add an API token. Name it “Deep Cluster”, give it read access to Vehicles, Drivers, " +
    "Fuel & Energy and Hours of Service (read-only is enough), and paste the token here. Deep Cluster never writes to Samsara.",

  async test(ctx) {
    try {
      const it = pages<SVehicle[]>(ctx, "/fleet/vehicles", { limit: "1" });
      await it.next();
      return { ok: true };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  },

  async sync(ctx, range) {
    const vehicles: CanonicalVehicle[] = [];
    for await (const page of pages<SVehicle[]>(ctx, "/fleet/vehicles", { limit: "512" })) {
      for (const v of page) vehicles.push({ externalId: v.id, unit: (v.name ?? "").trim() || v.vin || v.id, vin: v.vin || null, make: v.make || null, model: v.model || null, year: v.year ? Number(v.year) || null : null });
    }
    const drivers: CanonicalDriver[] = [];
    for (const status of ["active", "deactivated"]) {
      for await (const page of pages<SDriver[]>(ctx, "/fleet/drivers", { limit: "512", driverActivationStatus: status })) {
        for (const d of page) if (d.name) drivers.push({ externalId: d.id, name: d.name.trim(), code: d.username || null, active: status === "active" });
      }
    }
    const telematics: CanonicalTelematicsDay[] = [];
    for (const day of daysBetween(range.from, range.to)) {
      const off = tzOffset(day, ctx.timeZone);
      for await (const page of pages<SFuel>(ctx, "/fleet/reports/vehicles/fuel-energy", { startDate: `${day}T00:00:00${off}`, endDate: `${day}T23:59:59${off}`, energyType: "fuel" })) {
        for (const r of page.vehicleReports ?? []) {
          const miles = num(r.distanceTraveledMeters) / METERS_PER_MILE, engine = num(r.engineRunTimeDurationMs) / HOUR_MS;
          if (!miles && !engine) continue;
          telematics.push({ vehicleExternalId: r.vehicle.id, day, miles, engineHours: engine, idleHours: num(r.engineIdleTimeDurationMs) / HOUR_MS,
            fuelUsedGallons: r.fuelConsumedMl == null ? null : num(r.fuelConsumedMl) / 1000 / LITERS_PER_GALLON });
        }
      }
    }
    const hos: CanonicalHosDay[] = [];
    for await (const page of pages<SLog[]>(ctx, "/fleet/hos/daily-logs", { startDate: range.from, endDate: range.to, driverActivationStatus: "active" })) {
      for (const l of page) {
        const d = l.dutyStatusDurations ?? {};
        const driving = num(d.driveDurationMs) / HOUR_MS;
        const onDuty = (num(d.onDutyDurationMs) + num(d.yardMoveDurationMs) + num(d.waitingTimeDurationMs)) / HOUR_MS + driving;
        hos.push({ driverExternalId: l.driver.id, day: localDay(l.startTime, l.driver.timezone || ctx.timeZone), drivingHours: driving, onDutyHours: onDuty,
          offDutyHours: num(d.offDutyDurationMs) / HOUR_MS, sleeperHours: num(d.sleeperBerthDurationMs) / HOUR_MS });
      }
    }
    return { vehicles, drivers, telematics, hos };
  },
};
