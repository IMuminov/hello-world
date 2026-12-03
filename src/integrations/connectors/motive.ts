/**
 * Motive, formerly KeepTruckin (PLAN.md 8.2), with an API key the customer creates in the Motive dashboard
 * (Admin → API Keys / Developer). Sent as the X-API-Key header, with X-Metric-Units: false so distances come in miles
 * and fuel in gallons. Reads:
 * - vehicles (GET /v1/vehicles) and drivers (GET /v1/users, role driver);
 * - per-day driving and idle time, distance and fuel from GET /v2/vehicle_utilization, one call per local day
 *   (it returns totals for the range asked); engine hours = driving + idle time;
 * - HOS daily logs (GET /v1/logs) and fuel purchases (GET /v1/fuel_purchases).
 * Lists wrap each item in a singular key (vehicles[].vehicle) and page with page_no / per_page.
 */
import {
  daysBetween, getJson, num, tzOffset,
  type CanonicalDriver, type CanonicalFuel, type CanonicalHosDay, type CanonicalTelematicsDay, type CanonicalVehicle, type Connector, type ConnectorCtx,
} from "../types";

const BASE = "https://api.gomotive.com";
const PER_PAGE = 100;
const headers = (ctx: ConnectorCtx) => ({ "x-api-key": ctx.credentials.apiKey ?? "", "x-metric-units": "false", "x-time-zone": ctx.timeZone });

/** Every page of a list, unwrapping { key: [{ item: {...} }] }. Stops at a short or empty page. */
async function list<T>(ctx: ConnectorCtx, path: string, key: string, item: string, params: Record<string, string> | URLSearchParams = {}): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 500; page++) {
    const q = new URLSearchParams(params);
    q.set("per_page", String(PER_PAGE));
    q.set("page_no", String(page));
    const body = await getJson<Record<string, unknown>>(ctx.fetch, `${BASE}${path}?${q}`, headers(ctx), "Motive");
    const rows = (Array.isArray(body[key]) ? body[key] : []) as Record<string, T>[];
    for (const r of rows) out.push((r[item] ?? r) as T);
    const total = (body.pagination as { total?: number } | undefined)?.total;
    if (rows.length < PER_PAGE || (total != null && page * PER_PAGE >= total)) break;
  }
  return out;
}

type MVehicle = { id: number | string; number?: string; vin?: string; make?: string; model?: string; year?: string | number; status?: string };
type MUser = { id: number | string; first_name?: string; last_name?: string; username?: string; role?: string; status?: string; driver_company_id?: string | null };
type MUtil = { vehicle: { id: number | string }; idle_time?: number; driving_time?: number; total_fuel?: number | string; total_distance?: number | string };
type MLog = { date: string; driver: { id: number | string }; driving_duration?: number; on_duty_duration?: number; off_duty_duration?: number; sleeper_duration?: number; waiting_duration?: number };
type MFuel = {
  id: number | string; purchased_at: string; jurisdiction?: string; fuel_type?: string; fuel?: number | string; fuel_unit?: string;
  total_cost?: number | string; vendor?: string; vehicle?: { id: number | string } | null; driver?: { id: number | string } | null;
};

const LITERS_PER_GALLON = 3.785411784;

export const motive: Connector = {
  key: "motive",
  name: "Motive",
  status: "beta",
  supplies: ["vehicles", "drivers", "telematics", "hos", "fuel"],
  credentialFields: [{ key: "apiKey", label: "API key", secret: true }],
  instructions:
    "In the Motive dashboard, open Admin → API Keys (some accounts: Settings → Developer → API Keys), create a key named “Deep Cluster” " +
    "and paste it here. Deep Cluster only reads: vehicles, drivers, daily utilization, hours of service and fuel purchases.",

  async test(ctx) {
    try {
      await getJson(ctx.fetch, `${BASE}/v1/vehicles?per_page=1&page_no=1`, headers(ctx), "Motive");
      return { ok: true };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  },

  async sync(ctx, range) {
    const warnings: string[] = [];
    const mv = await list<MVehicle>(ctx, "/v1/vehicles", "vehicles", "vehicle");
    const vehicles: CanonicalVehicle[] = mv.map((v) => ({
      externalId: String(v.id), unit: (v.number ?? "").trim() || v.vin || String(v.id), vin: v.vin || null, make: v.make || null, model: v.model || null,
      year: v.year ? Number(v.year) || null : null, active: v.status !== "deactivated",
    }));
    const users = await list<MUser>(ctx, "/v1/users", "users", "user", { role: "driver" });
    const drivers: CanonicalDriver[] = users.filter((u) => !u.role || u.role === "driver").map((u) => ({
      externalId: String(u.id), name: [u.first_name, u.last_name].filter(Boolean).join(" ").trim() || u.username || String(u.id),
      code: u.driver_company_id || null, active: u.status !== "deactivated",
    })).filter((d) => d.name);

    const telematics: CanonicalTelematicsDay[] = [];
    const ids = vehicles.map((v) => v.externalId);
    for (const day of daysBetween(range.from, range.to)) {
      const off = tzOffset(day, ctx.timeZone);
      for (let i = 0; i < ids.length; i += 50) {
        const params = new URLSearchParams({ start_at: `${day}T00:00:00${off}`, end_at: `${day}T23:59:59${off}` });
        for (const id of ids.slice(i, i + 50)) params.append("vehicle_ids[]", id);
        const rows = await list<MUtil>(ctx, "/v2/vehicle_utilization", "vehicle_utilizations", "vehicle_utilization", params);
        for (const u of rows) {
          const driving = num(u.driving_time) / 3600, idle = num(u.idle_time) / 3600, miles = num(u.total_distance);
          if (!miles && !driving && !idle) continue;
          telematics.push({ vehicleExternalId: String(u.vehicle.id), day, miles, engineHours: driving + idle, idleHours: idle, fuelUsedGallons: u.total_fuel == null ? null : num(u.total_fuel) });
        }
      }
    }

    const logs = await list<MLog>(ctx, "/v1/logs", "logs", "log", { start_date: range.from, end_date: range.to });
    const hos: CanonicalHosDay[] = logs.map((l) => {
      const driving = num(l.driving_duration) / 3600;
      return { driverExternalId: String(l.driver.id), day: l.date, drivingHours: driving, onDutyHours: driving + (num(l.on_duty_duration) + num(l.waiting_duration)) / 3600,
        offDutyHours: num(l.off_duty_duration) / 3600, sleeperHours: num(l.sleeper_duration) / 3600 };
    });

    let fuel: CanonicalFuel[] = [];
    try {
      const fp = await list<MFuel>(ctx, "/v1/fuel_purchases", "fuel_purchases", "fuel_purchase", { start_date: range.from, end_date: range.to });
      fuel = fp.flatMap((f) => {
        const qty = num(f.fuel);
        const gallons = (f.fuel_unit ?? "gal").toLowerCase().startsWith("l") ? qty / LITERS_PER_GALLON : qty;
        const amount = num(f.total_cost);
        if (gallons <= 0 || amount <= 0) return [];
        const type = (f.fuel_type ?? "diesel").toLowerCase();
        return [{ externalId: String(f.id), vehicleExternalId: f.vehicle ? String(f.vehicle.id) : null, driverExternalId: f.driver ? String(f.driver.id) : null,
          txnAt: new Date(f.purchased_at), gallons, pricePerGallon: amount / gallons, amount, state: f.jurisdiction || null, vendor: f.vendor || null, stopName: f.vendor || null,
          product: type.includes("def") ? "def" : type.includes("gas") ? "gasoline" : "diesel" }];
      });
    } catch (e) {
      warnings.push(`Fuel purchases were not read: ${(e as Error).message}`);
    }
    return { vehicles, drivers, telematics, hos, fuel, warnings };
  },
};
