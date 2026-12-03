/**
 * The connector contract (PLAN.md 8.2). A connector knows one provider's API and nothing about the database: it
 * reads with the credentials it is given and returns canonical records. writeSync() (writer.ts) resolves them to the
 * organisation's trucks and drivers and upserts them, the same way for every provider. Adding a provider means
 * adding one file that implements Connector and registering it in registry.ts.
 */

export type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean; status: number; statusText?: string; json(): Promise<unknown>; text(): Promise<string>;
}>;

export type CredentialField = { key: string; label: string; help?: string; secret?: boolean };

export type ConnectorCtx = {
  credentials: Record<string, string>;
  config: Record<string, unknown>;
  /** The organisation's time zone, for turning timestamps into days. */
  timeZone: string;
  fetch: FetchLike;
};

export type CanonicalVehicle = { externalId: string; unit: string; vin?: string | null; make?: string | null; model?: string | null; year?: number | null; active?: boolean };
export type CanonicalDriver = { externalId: string; name: string; code?: string | null; active?: boolean };
export type CanonicalTelematicsDay = {
  vehicleExternalId: string; day: string; miles: number; engineHours: number; idleHours: number;
  fuelUsedGallons?: number | null; odometerStart?: number | null; odometerEnd?: number | null;
};
export type CanonicalHosDay = {
  driverExternalId: string; day: string; drivingHours: number; onDutyHours: number;
  offDutyHours?: number; sleeperHours?: number; violations?: number;
};
export type CanonicalFuel = {
  externalId: string; vehicleExternalId?: string | null; driverExternalId?: string | null; txnAt: Date;
  gallons: number; pricePerGallon: number; amount: number; stopName?: string | null; city?: string | null; state?: string | null;
  vendor?: string | null; cardLast4?: string | null; product?: string | null;
};

/** What one sync returns. Every list is optional: a connector supplies what its provider has. */
export type SyncResult = {
  vehicles?: CanonicalVehicle[];
  drivers?: CanonicalDriver[];
  telematics?: CanonicalTelematicsDay[];
  hos?: CanonicalHosDay[];
  fuel?: CanonicalFuel[];
  /** Notes worth showing on the run, e.g. "fuel purchases need the Fuel scope". */
  warnings?: string[];
};

export type Supplies = "vehicles" | "drivers" | "telematics" | "hos" | "fuel";

export type Connector = {
  key: string;
  name: string;
  /** beta: built against the provider's published API and tested with recorded responses, not yet with a live account. */
  status: "beta" | "available";
  supplies: Supplies[];
  credentialFields: CredentialField[];
  /** Where the customer finds the key, shown on the set-up page. */
  instructions: string;
  /** Check the credentials and return the account name when the API gives one. */
  test(ctx: ConnectorCtx): Promise<{ ok: true; account?: string } | { ok: false; error: string }>;
  /** Read everything in the date range (inclusive, local dates). */
  sync(ctx: ConnectorCtx, range: { from: string; to: string }): Promise<SyncResult>;
};

export class ConnectorError extends Error {
  constructor(message: string, readonly status?: number, readonly auth = false) { super(message); }
}

/** GET JSON with an error that says what failed in words a customer can act on. */
export async function getJson<T>(f: FetchLike, url: string, headers: Record<string, string>, provider: string): Promise<T> {
  const r = await f(url, { headers: { accept: "application/json", ...headers } });
  if (r.status === 401 || r.status === 403) throw new ConnectorError(`${provider} refused the API key (HTTP ${r.status}). Check the key and its permissions.`, r.status, true);
  if (r.status === 429) throw new ConnectorError(`${provider} rate limit reached; the next sync will continue.`, r.status);
  if (!r.ok) throw new ConnectorError(`${provider} returned HTTP ${r.status} for ${new URL(url).pathname}.`, r.status);
  return (await r.json()) as T;
}

/** Inclusive list of ISO dates. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + "T00:00:00Z"); t <= Date.parse(to + "T00:00:00Z"); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export const METERS_PER_MILE = 1609.344;
export const LITERS_PER_GALLON = 3.785411784;

/** UTC offset of a time zone on a date, e.g. "-05:00". */
export function tzOffset(day: string, timeZone: string): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(new Date(day + "T12:00:00Z")).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-]\d{2}):?(\d{2})?/.exec(name);
  return m ? `${m[1]}:${m[2] ?? "00"}` : "+00:00";
}

/** Local calendar date of an instant in a time zone. */
export const localDay = (at: Date | string, timeZone: string) => new Date(at).toLocaleDateString("en-CA", { timeZone });

export const num = (x: unknown): number => { const n = Number(x); return Number.isFinite(n) ? n : 0; };
