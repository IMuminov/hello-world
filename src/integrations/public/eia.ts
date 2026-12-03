/**
 * EIA weekly retail diesel prices (PLAN.md 8.2, public data): the U.S. Energy Information Administration's API v2,
 * series petroleum/pri/gnd, product EPD2D and process PTE (on-highway No. 2 diesel, retail including taxes, $/gal), for the five PADD regions and the U.S.
 * Prices are published on Mondays and stored in diesel_prices (shared reference data, written with the system
 * connection). Fuel & Idle compares what drivers paid with these. Needs a free key: EIA_API_KEY.
 */
import { sql } from "drizzle-orm";
import { systemDb } from "@/db/system";
import { getJson, type FetchLike } from "../types";

export const EIA_URL = "https://api.eia.gov/v2/petroleum/pri/gnd/data/";
/** EIA area codes → the region codes used in diesel_prices. */
export const EIA_AREAS: Record<string, string> = { R10: "PADD1", R20: "PADD2", R30: "PADD3", R40: "PADD4", R50: "PADD5", NUS: "US" };

type EiaResponse = { response?: { total?: number | string; data?: { period: string; duoarea: string; product: string; value: number | string | null; units?: string }[] } };

export type DieselPrice = { week: string; region: string; priceMilli: number };

export async function fetchEiaDiesel(f: FetchLike, apiKey: string, from: string): Promise<DieselPrice[]> {
  const q = new URLSearchParams({ api_key: apiKey, frequency: "weekly", "data[0]": "value", "facets[product][]": "EPD2D", "facets[process][]": "PTE", start: from, "sort[0][column]": "period", "sort[0][direction]": "asc", length: "5000" });
  for (const a of Object.keys(EIA_AREAS)) q.append("facets[duoarea][]", a);
  const body = await getJson<EiaResponse>(f, `${EIA_URL}?${q.toString()}`, {}, "EIA");
  const out: DieselPrice[] = [];
  for (const d of body.response?.data ?? []) {
    const region = EIA_AREAS[d.duoarea];
    const v = d.value == null ? NaN : Number(d.value);
    if (!region || !Number.isFinite(v) || v <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(d.period)) continue;
    out.push({ week: d.period, region, priceMilli: Math.round(v * 1000) });
  }
  return out;
}

/** Fetch from `from` (default: two weeks before the latest stored week, or two years back) and upsert. */
export async function refreshEiaDiesel(opts: { fetch?: FetchLike; apiKey?: string; from?: string } = {}) {
  const apiKey = opts.apiKey ?? process.env.EIA_API_KEY;
  if (!apiKey) return { skipped: "EIA_API_KEY is not set" as const, stored: 0 };
  let from = opts.from;
  if (!from) {
    const [r] = (await systemDb.execute(sql`select (max(week) - 14)::text as w from diesel_prices where source = 'eia'`)) as unknown as { w: string | null }[];
    from = r?.w ?? new Date(Date.now() - 730 * 86_400_000).toISOString().slice(0, 10);
  }
  const rows = await fetchEiaDiesel(opts.fetch ?? (fetch as unknown as FetchLike), apiKey, from);
  if (rows.length) {
    await systemDb.execute(sql`
      insert into diesel_prices (week, region, price_milli, source)
      select x.week, x.region, x.price_milli, 'eia' from jsonb_to_recordset(${JSON.stringify(rows.map((r) => ({ week: r.week, region: r.region, price_milli: r.priceMilli })))}::jsonb)
        as x(week date, region text, price_milli int)
      on conflict (week, region) do update set price_milli = excluded.price_milli, source = 'eia'`);
  }
  return { stored: rows.length, from, latest: rows.at(-1)?.week ?? null };
}
