/**
 * FMCSA carrier data (PLAN.md 8.2, public data) from the QCMobile API: legal name, operating authority, power units
 * and drivers for a USDOT or MC number. Used for the customers a carrier hauls for (brokers carry a DOT and MC
 * number), so a broker whose authority lapsed is visible. Stored in fmcsa_carriers (shared reference data) and
 * refreshed monthly. Needs a free WebKey from the FMCSA developer portal: FMCSA_WEB_KEY.
 */
import { sql } from "drizzle-orm";
import { systemDb } from "@/db/system";
import { ConnectorError, getJson, type FetchLike } from "../types";

export const FMCSA_BASE = "https://mobile.fmcsa.dot.gov/qc/services";
export const FMCSA_REFRESH_DAYS = 30;

type Carrier = {
  dotNumber?: number | string; legalName?: string; dbaName?: string | null; totalPowerUnits?: number | string | null; totalDrivers?: number | string | null;
  /** Documented as allowToOperate; some responses spell it allowedToOperate. */
  allowToOperate?: string; allowedToOperate?: string; outOfService?: string; statusCode?: string; phyCity?: string; phyState?: string; [k: string]: unknown;
};

export type FmcsaCarrier = {
  dotNumber: string; legalName: string | null; dbaName: string | null; mcNumber: string | null; powerUnits: number | null; drivers: number | null;
  authorityStatus: string | null; phyCity: string | null; phyState: string | null; data: Record<string, unknown>;
};

const num = (x: unknown) => (x == null || x === "" || !Number.isFinite(Number(x)) ? null : Number(x));

function authority(c: Carrier): string | null {
  if (c.outOfService === "Y") return "out_of_service";
  const allow = c.allowToOperate ?? c.allowedToOperate;
  return allow === "Y" ? "authorized" : allow === "N" ? "not_authorized" : (c.statusCode ?? null);
}

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "") || null;

function toCarrier(c: Carrier, mc: string | null): FmcsaCarrier | null {
  const dot = digits(String(c.dotNumber ?? ""));
  if (!dot) return null;
  return {
    dotNumber: dot, legalName: c.legalName ?? null, dbaName: c.dbaName ?? null, mcNumber: mc,
    powerUnits: num(c.totalPowerUnits), drivers: num(c.totalDrivers),
    authorityStatus: authority(c),
    phyCity: c.phyCity ?? null, phyState: c.phyState ?? null, data: c as Record<string, unknown>,
  };
}

/** Look up a carrier by USDOT number, or by MC number when no DOT number is known. Null when FMCSA has no record. */
export async function lookupCarrier(f: FetchLike, webKey: string, ids: { dot?: string | null; mc?: string | null }): Promise<FmcsaCarrier | null> {
  const k = `webKey=${encodeURIComponent(webKey)}`;
  const dot = digits(ids.dot), mc = digits(ids.mc);
  try {
    if (dot) {
      const r = await getJson<{ content?: { carrier?: Carrier } | null }>(f, `${FMCSA_BASE}/carriers/${dot}?${k}`, {}, "FMCSA");
      if (!r.content?.carrier) return null;
      let mcNo = mc;
      if (!mcNo) {
        const d = await getJson<{ content?: { docketNumber?: number | string; prefix?: string }[] | null }>(f, `${FMCSA_BASE}/carriers/${dot}/docket-numbers?${k}`, {}, "FMCSA").catch(() => null);
        const m = d?.content?.find((x) => (x.prefix ?? "MC").toUpperCase() === "MC");
        mcNo = m ? digits(String(m.docketNumber)) : null;
      }
      return toCarrier(r.content.carrier, mcNo);
    }
    if (mc) {
      const r = await getJson<{ content?: { carrier?: Carrier }[] | { carrier?: Carrier } | null }>(f, `${FMCSA_BASE}/carriers/docket-number/${mc}?${k}`, {}, "FMCSA");
      const first = Array.isArray(r.content) ? r.content[0]?.carrier : r.content?.carrier;
      return first ? toCarrier(first, mc) : null;
    }
  } catch (e) {
    if (e instanceof ConnectorError && e.status === 404) return null;
    throw e;
  }
  return null;
}

/**
 * Refresh FMCSA data for every customer (all organisations) with a DOT or MC number that has none, or only data
 * older than FMCSA_REFRESH_DAYS. At most `limit` lookups per run, to stay well inside the API's limits.
 */
export async function refreshFmcsa(opts: { fetch?: FetchLike; webKey?: string; limit?: number } = {}) {
  const webKey = opts.webKey ?? process.env.FMCSA_WEB_KEY;
  if (!webKey) return { skipped: "FMCSA_WEB_KEY is not set" as const, stored: 0 };
  const f = opts.fetch ?? (fetch as unknown as FetchLike);
  const due = (await systemDb.execute(sql`
    select distinct on (coalesce(nullif(regexp_replace(c.dot_number, '\\D', '', 'g'), ''), 'mc' || regexp_replace(c.mc_number, '\\D', '', 'g')))
      nullif(regexp_replace(c.dot_number, '\\D', '', 'g'), '') as dot, nullif(regexp_replace(c.mc_number, '\\D', '', 'g'), '') as mc
    from customers c
    left join fmcsa_carriers f on f.dot_number = nullif(regexp_replace(c.dot_number, '\\D', '', 'g'), '')
      or (c.dot_number is null and f.mc_number = nullif(regexp_replace(c.mc_number, '\\D', '', 'g'), ''))
    where (c.dot_number is not null or c.mc_number is not null)
      and (f.dot_number is null or f.fetched_at < now() - make_interval(days => ${FMCSA_REFRESH_DAYS}))
    limit ${opts.limit ?? 200}`)) as unknown as { dot: string | null; mc: string | null }[];
  let stored = 0, missing = 0;
  for (const ids of due) {
    if (!ids.dot && !ids.mc) continue;
    const c = await lookupCarrier(f, webKey, ids);
    if (!c) { missing++; continue; }
    await systemDb.execute(sql`
      insert into fmcsa_carriers (dot_number, legal_name, dba_name, mc_number, power_units, drivers, authority_status, phy_city, phy_state, data, fetched_at)
      values (${c.dotNumber}, ${c.legalName}, ${c.dbaName}, ${c.mcNumber}, ${c.powerUnits}, ${c.drivers}, ${c.authorityStatus}, ${c.phyCity}, ${c.phyState}, ${JSON.stringify(c.data)}::jsonb, now())
      on conflict (dot_number) do update set legal_name = excluded.legal_name, dba_name = excluded.dba_name, mc_number = coalesce(excluded.mc_number, fmcsa_carriers.mc_number),
        power_units = excluded.power_units, drivers = excluded.drivers, authority_status = excluded.authority_status, phy_city = excluded.phy_city,
        phy_state = excluded.phy_state, data = excluded.data, fetched_at = now()`);
    stored++;
  }
  return { due: due.length, stored, missing };
}
