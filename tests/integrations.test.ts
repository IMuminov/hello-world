/**
 * M6 integrations: credential encryption, the Samsara and Motive connectors against recorded-style API responses
 * (no network), the shared writer and sync runner (range, entity matching, upserts, run records, failures), the
 * scheduled file drop through the inbound email webhook, EIA diesel prices and FMCSA carrier lookups.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { integrationRuns, integrations, organizations, trucks } from "@/db/schema";
import { systemDb, systemSql } from "@/db/system";
import { POST as inboundEmail } from "@/app/api/inbound/email/route";
import { motive } from "@/integrations/connectors/motive";
import { samsara } from "@/integrations/connectors/samsara";
import { inboundAddress, newInboundToken, sheetCsvUrl, tokenFromAddress } from "@/integrations/file-drop";
import { fetchEiaDiesel, refreshEiaDiesel } from "@/integrations/public/eia";
import { lookupCarrier, refreshFmcsa } from "@/integrations/public/fmcsa";
import { dueIntegrations, syncIntegration, syncRange } from "@/integrations/run";
import { tzOffset, type FetchLike } from "@/integrations/types";
import { writeSync } from "@/integrations/writer";
import { commitBatch } from "@/ingest/pipeline";
import { decryptJson, encryptJson } from "@/lib/crypto";

/** A fetch that answers from a function of the URL; records every call. */
function fakeFetch(route: (u: URL, headers: Record<string, string>) => unknown | { status: number }) {
  const calls: { url: URL; headers: Record<string, string> }[] = [];
  const f: FetchLike = async (url, init) => {
    const u = new URL(url);
    const headers = init?.headers ?? {};
    calls.push({ url: u, headers });
    const body = route(u, headers);
    const status = body && typeof body === "object" && "status" in body && Object.keys(body).length === 1 ? (body as { status: number }).status : body === undefined ? 404 : 200;
    return { ok: status < 400, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) };
  };
  return { f, calls };
}

async function newOrg(name: string) {
  const [o] = await systemDb.insert(organizations).values({ name, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}`, timeZone: "America/Chicago" }).returning({ id: organizations.id });
  return o!.id;
}

const H = 3_600_000;
const NOW = new Date("2026-12-03T18:00:00Z");

// --- Samsara fixture: two vehicles over two pages, one driver, one daily report row per day, one HOS log.
const samsaraApi = (u: URL) => {
  const p = u.pathname;
  if (p === "/fleet/vehicles") {
    if (u.searchParams.get("limit") === "1") return { data: [], pagination: { endCursor: "", hasNextPage: false } };
    return u.searchParams.get("after") === "c1"
      ? { data: [{ id: "s-102", name: "Truck 102", vin: "", make: "Volvo", model: "VNL 760", year: "2022" }], pagination: { endCursor: "", hasNextPage: false } }
      : { data: [{ id: "s-101", name: "Tractor 101", vin: "1XKYD49X8MJ000001", make: "Kenworth", model: "T680", year: "2021" }], pagination: { endCursor: "c1", hasNextPage: true } };
  }
  if (p === "/fleet/drivers") return { data: u.searchParams.get("driverActivationStatus") === "active" ? [{ id: "d-1", name: "Ann Lee", username: "alee" }] : [], pagination: { hasNextPage: false } };
  if (p === "/fleet/reports/vehicles/fuel-energy") {
    return { data: { vehicleReports: [
      { vehicle: { id: "s-101" }, distanceTraveledMeters: 500 * 1609.344, engineRunTimeDurationMs: 10 * H, engineIdleTimeDurationMs: 2 * H, fuelConsumedMl: 80 * 3785.411784 },
      { vehicle: { id: "s-102" }, distanceTraveledMeters: 0, engineRunTimeDurationMs: 0, engineIdleTimeDurationMs: 0 },
    ] }, pagination: { hasNextPage: false } };
  }
  if (p === "/fleet/hos/daily-logs") {
    return { data: [{ driver: { id: "d-1", timezone: "America/Chicago" }, startTime: "2026-12-01T06:00:00Z", dutyStatusDurations: { driveDurationMs: 8 * H, onDutyDurationMs: 2 * H, offDutyDurationMs: 14 * H } }], pagination: { hasNextPage: false } };
  }
  return undefined;
};

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("credentials", () => {
  it("round-trips through AES-GCM and rejects a tampered value", () => {
    const enc = encryptJson({ apiKey: "secret-123" });
    expect(enc).not.toContain("secret-123");
    expect(decryptJson(enc)).toEqual({ apiKey: "secret-123" });
    const bad = enc.slice(0, -4) + (enc.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect(() => decryptJson(bad)).toThrow();
  });
});

describe("helpers", () => {
  it("sync range: backfill on the first run, a 3-day overlap after", () => {
    expect(syncRange({ today: "2026-12-03", lastDay: null, backfillDays: 90 })).toEqual({ from: "2026-09-04", to: "2026-12-02" });
    expect(syncRange({ today: "2026-12-03", lastDay: "2026-12-01" })).toEqual({ from: "2026-11-28", to: "2026-12-02" });
    expect(tzOffset("2026-07-01", "America/Chicago")).toBe("-05:00");
    expect(tzOffset("2026-12-01", "America/Chicago")).toBe("-06:00");
  });

  it("inbound addresses and sheet links", () => {
    const t = newInboundToken();
    expect(tokenFromAddress(`Fuel <${inboundAddress(t)}>`)).toBe(t);
    expect(tokenFromAddress("someone@example.com")).toBeNull();
    expect(sheetCsvUrl("https://docs.google.com/spreadsheets/d/abc_DEF-1/edit#gid=42")).toBe("https://docs.google.com/spreadsheets/d/abc_DEF-1/export?format=csv&gid=42");
    expect(sheetCsvUrl("http://example.com/x.csv")).toBeNull();
  });
});

describe("Samsara connector", () => {
  it("pages through vehicles, converts units and reads one report per local day", async () => {
    const { f, calls } = fakeFetch(samsaraApi);
    const r = await samsara.sync({ credentials: { apiToken: "tok" }, config: {}, timeZone: "America/Chicago", fetch: f }, { from: "2026-11-30", to: "2026-12-01" });
    expect(r.vehicles!.map((v) => v.unit)).toEqual(["Tractor 101", "Truck 102"]);
    expect(r.vehicles![0]).toMatchObject({ vin: "1XKYD49X8MJ000001", year: 2021 });
    expect(r.drivers).toEqual([{ externalId: "d-1", name: "Ann Lee", code: "alee", active: true }]);
    expect(r.telematics).toHaveLength(2); // the idle s-102 rows are dropped
    const t = r.telematics![0]!;
    expect(t.miles).toBeCloseTo(500, 6);
    expect(t.engineHours).toBeCloseTo(10, 6);
    expect(t.idleHours).toBeCloseTo(2, 6);
    expect(t.fuelUsedGallons).toBeCloseTo(80, 6);
    expect(r.hos).toEqual([expect.objectContaining({ driverExternalId: "d-1", day: "2026-12-01", drivingHours: 8, onDutyHours: 10 })]);
    const report = calls.filter((c) => c.url.pathname.endsWith("fuel-energy"));
    expect(report.map((c) => c.url.searchParams.get("startDate"))).toEqual(["2026-11-30T00:00:00-06:00", "2026-12-01T00:00:00-06:00"]);
    expect(calls.every((c) => c.headers.authorization === "Bearer tok")).toBe(true);
  });
});

describe("Motive connector", () => {
  const api = (u: URL, h: Record<string, string>) => {
    if (h["x-api-key"] !== "mk") return { status: 401 };
    switch (u.pathname) {
      case "/v1/vehicles": return { vehicles: [{ vehicle: { id: 11, number: "201", vin: "3AKJHHDR5NSNA0002", make: "Freightliner", model: "Cascadia", year: "2023" } }], pagination: { per_page: 100, page_no: 1, total: 1 } };
      case "/v1/users": return { users: [{ user: { id: 5, first_name: "Bo", last_name: "Diaz", role: "driver", status: "active" } }, { user: { id: 6, first_name: "Office", last_name: "Admin", role: "admin" } }] };
      case "/v2/vehicle_utilization": return { vehicle_utilizations: [{ vehicle_utilization: { vehicle: { id: 11 }, driving_time: 36000, idle_time: 7200, total_distance: 450, total_fuel: 70 } }] };
      case "/v1/logs": return { logs: [{ log: { date: "2026-12-01", driver: { id: 5 }, driving_duration: 28800, on_duty_duration: 3600, off_duty_duration: 54000, sleeper_duration: 0 } }] };
      case "/v1/fuel_purchases": return { fuel_purchases: [{ fuel_purchase: { id: 900, purchased_at: "2026-12-01T15:00:00Z", jurisdiction: "tx", fuel_type: "diesel", fuel: "100", fuel_unit: "gal", total_cost: "389.00", vendor: "Pilot", vehicle: { id: 11 }, driver: { id: 5 } } }] };
    }
    return undefined;
  };

  it("unwraps lists, keeps drivers only, and derives engine hours and price per gallon", async () => {
    const { f, calls } = fakeFetch(api);
    const r = await motive.sync({ credentials: { apiKey: "mk" }, config: {}, timeZone: "America/Chicago", fetch: f }, { from: "2026-12-01", to: "2026-12-01" });
    expect(r.vehicles).toEqual([expect.objectContaining({ externalId: "11", unit: "201", year: 2023 })]);
    expect(r.drivers!.map((d) => d.name)).toEqual(["Bo Diaz"]);
    expect(r.telematics).toEqual([expect.objectContaining({ vehicleExternalId: "11", day: "2026-12-01", miles: 450, engineHours: 12, idleHours: 2, fuelUsedGallons: 70 })]);
    expect(r.hos![0]).toMatchObject({ driverExternalId: "5", drivingHours: 8, onDutyHours: 9 });
    expect(r.fuel![0]).toMatchObject({ externalId: "900", gallons: 100, amount: 389, state: "tx" });
    expect(r.fuel![0]!.pricePerGallon).toBeCloseTo(3.89, 6);
    expect(calls.find((c) => c.url.pathname === "/v2/vehicle_utilization")!.url.searchParams.getAll("vehicle_ids[]")).toEqual(["11"]);
    expect(calls.every((c) => c.headers["x-metric-units"] === "false")).toBe(true);
    expect(await motive.test({ credentials: { apiKey: "wrong" }, config: {}, timeZone: "America/Chicago", fetch: f })).toMatchObject({ ok: false });
  });

  it("writes fuel with the matched truck and driver, and a re-sync updates instead of duplicating", async () => {
    const orgId = await newOrg("Motive Fleet");
    const { f } = fakeFetch(api);
    const data = await motive.sync({ credentials: { apiKey: "mk" }, config: {}, timeZone: "America/Chicago", fetch: f }, { from: "2026-12-01", to: "2026-12-01" });
    const w1 = await withOrg({ orgId }, (tx) => writeSync(tx, orgId, "motive", data));
    expect(w1).toMatchObject({ vehicles: { created: 1 }, drivers: { created: 1 }, telematicsDays: 1, hosDays: 1, fuel: 1 });
    await withOrg({ orgId }, (tx) => writeSync(tx, orgId, "motive", data));
    const [c] = (await withOrg({ orgId }, (tx) => tx.execute(sql`select (select count(*)::int from trucks) t, (select count(*)::int from drivers) d,
      (select count(*)::int from fuel_transactions where truck_id is not null and driver_id is not null and source = 'api:motive' and state = 'TX') f,
      (select count(*)::int from telematics_daily) tel`))) as unknown as { t: number; d: number; f: number; tel: number }[];
    expect(c).toEqual({ t: 1, d: 1, f: 1, tel: 1 });
  });
});

describe("sync runner", () => {
  it("first sync: matches the existing truck by VIN, writes daily rows, records the run and the cursor", async () => {
    const orgId = await newOrg("Samsara Fleet");
    await withOrg({ orgId }, (tx) => tx.insert(trucks).values({ orgId, unitNumber: "101", vin: "1XKYD49X8MJ000001" }));
    const [it] = await withOrg({ orgId }, (tx) => tx.insert(integrations).values({ orgId, providerKey: "samsara", method: "direct", status: "pending", credentialsEncrypted: encryptJson({ apiToken: "tok" }), config: { backfillDays: 3 } }).returning());
    const { f } = fakeFetch(samsaraApi);
    const r = await syncIntegration(it!.id, { trigger: "setup", fetch: f, now: NOW, insights: false });
    expect(r.status).toBe("ok");
    const rows = (await withOrg({ orgId }, (tx) => tx.execute(sql`select t.unit_number, t.external_ids ->> 'samsara' as ext, t.make, count(d.day)::int as days, sum(d.miles)::float8 as miles
      from trucks t left join telematics_daily d on d.truck_id = t.id group by 1, 2, 3 order by 1`))) as unknown as { unit_number: string; ext: string; make: string; days: number; miles: number }[];
    expect(rows).toEqual([
      { unit_number: "101", ext: "s-101", make: "Kenworth", days: 3, miles: 1500 },
      { unit_number: "Truck 102", ext: "s-102", make: "Volvo", days: 0, miles: null },
    ]);
    const [i1] = await withOrg({ orgId }, (tx) => tx.select().from(integrations).where(eq(integrations.id, it!.id)));
    expect(i1).toMatchObject({ status: "active", lastError: null, cursor: { lastDay: "2026-12-02" } });
    const [run] = await withOrg({ orgId }, (tx) => tx.select().from(integrationRuns).where(eq(integrationRuns.integrationId, it!.id)));
    expect(run).toMatchObject({ status: "ok", trigger: "setup", rangeFrom: "2026-11-30", rangeTo: "2026-12-02" });
    // fact_truck_day was rebuilt with the ELD miles.
    const [fact] = (await withOrg({ orgId }, (tx) => tx.execute(sql`select sum(eld_miles)::float8 as m from fact_truck_day`))) as unknown as { m: number }[];
    expect(fact!.m).toBeCloseTo(1500, 3);

    // Second sync the same day re-reads the overlap without duplicating anything.
    const r2 = await syncIntegration(it!.id, { trigger: "manual", fetch: f, now: NOW, insights: false });
    expect(r2.status).toBe("ok");
    const [n] = (await withOrg({ orgId }, (tx) => tx.execute(sql`select (select count(*)::int from trucks) t, (select count(*)::int from telematics_daily) d, (select count(*)::int from hos_daily) h`))) as unknown as { t: number; d: number; h: number }[];
    expect(n).toEqual({ t: 2, d: 4, h: 1 });
  });

  it("a refused key fails the run and marks the connection as failing", async () => {
    const orgId = await newOrg("Bad Key Fleet");
    const [it] = await withOrg({ orgId }, (tx) => tx.insert(integrations).values({ orgId, providerKey: "samsara", method: "direct", status: "active", credentialsEncrypted: encryptJson({ apiToken: "old" }) }).returning());
    const { f } = fakeFetch(() => ({ status: 401 }));
    const r = await syncIntegration(it!.id, { trigger: "schedule", fetch: f, now: NOW, insights: false });
    expect(r.status).toBe("error");
    expect(r.error).toMatch(/refused the API key/);
    const [i] = await withOrg({ orgId }, (tx) => tx.select().from(integrations).where(eq(integrations.id, it!.id)));
    expect(i).toMatchObject({ status: "error" });
    expect(i!.lastError).toMatch(/401/);
  });

  it("schedules each connection once per local day from 01:00", async () => {
    const orgId = await newOrg("Due Fleet");
    const [it] = await withOrg({ orgId }, (tx) => tx.insert(integrations).values({ orgId, providerKey: "samsara", method: "direct", status: "active" }).returning());
    expect(await dueIntegrations(new Date("2026-12-03T06:30:00Z"))).not.toContain(it!.id); // 00:30 in Chicago
    expect(await dueIntegrations(new Date("2026-12-03T08:00:00Z"))).toContain(it!.id);
    await withOrg({ orgId }, (tx) => tx.insert(integrationRuns).values({ orgId, integrationId: it!.id, trigger: "schedule", status: "error", startedAt: new Date("2026-12-03T08:05:00Z") }));
    expect(await dueIntegrations(new Date("2026-12-03T12:00:00Z"))).not.toContain(it!.id);
    expect(await dueIntegrations(new Date("2026-12-04T08:00:00Z"))).toContain(it!.id);
  });
});

describe("scheduled file drop", () => {
  const csv = (rows: string[]) => ["Transaction Date,Unit,Driver ID,Truck Stop,City,State,Gallons,Price Per Gallon,Amount,Transaction ID", ...rows].join("\n");
  const email = (to: string, files: { name: string; text: string }[], auth = "Basic " + Buffer.from("postmark:test-inbound-secret").toString("base64")) =>
    inboundEmail(new Request("http://localhost/api/inbound/email", {
      method: "POST", headers: { "content-type": "application/json", authorization: auth },
      body: JSON.stringify({ To: to, Subject: "Daily fuel report", Attachments: files.map((x) => ({ Name: x.name, ContentType: "text/csv", Content: Buffer.from(x.text).toString("base64") })) }),
    }));

  it("needs review the first time, then imports later files with the confirmed mapping", async () => {
    const orgId = await newOrg("Drop Fleet");
    const token = newInboundToken();
    const [it] = await withOrg({ orgId }, (tx) => tx.insert(integrations).values({ orgId, providerKey: "efs", method: "file_drop", status: "active", inboundToken: token }).returning());
    const to = `Deep Cluster <${inboundAddress(token)}>`;

    expect((await email(to, [{ name: "fuel.csv", text: csv([]) }], "Basic " + Buffer.from("x:wrong").toString("base64"))).status).toBe(401);
    expect(await (await email(`drop+${"0".repeat(30)}@x.test`, [{ name: "a.csv", text: "a" }])).json()).toMatchObject({ ok: false });

    const r1 = await (await email(to, [{ name: "fuel-2026-12-01.csv", text: csv(["2026-12-01 08:15,101,AL,Pilot #123,Dallas,TX,100,3.899,389.90,T1", "2026-12-01 14:00,102,BK,Loves #7,Tulsa,OK,120,3.799,455.88,T2"]) }])).json();
    expect(r1).toMatchObject({ ok: true, status: "partial" });
    const [batch] = (await withOrg({ orgId }, (tx) => tx.execute(sql`select id, status, integration_id from import_batches`))) as unknown as { id: string; status: string; integration_id: string }[];
    expect(batch).toMatchObject({ status: "mapped", integration_id: it!.id });
    // The customer checks the columns once and imports (this saves the mapping).
    await withOrg({ orgId }, (tx) => commitBatch(tx, { orgId, userId: null, timeZone: "America/Chicago" }, batch!.id));

    const r2 = await (await email(to, [{ name: "fuel-2026-12-02.csv", text: csv(["2026-12-02 09:00,101,AL,Pilot #123,Dallas,TX,90,3.95,355.50,T3"]) }])).json();
    expect(r2).toMatchObject({ ok: true, status: "ok" });
    const [n] = (await withOrg({ orgId }, (tx) => tx.execute(sql`select count(*)::int as n from fuel_transactions`))) as unknown as { n: number }[];
    expect(n!.n).toBe(3);
    const runs = await withOrg({ orgId }, (tx) => tx.select().from(integrationRuns).where(eq(integrationRuns.integrationId, it!.id)));
    expect(runs.map((r) => r.status).sort()).toEqual(["ok", "partial"]);
  });
});

describe("public data", () => {
  it("EIA: parses weekly diesel by PADD and stores it", async () => {
    const { f, calls } = fakeFetch(() => ({ response: { total: 4, data: [
      { period: "2020-01-06", duoarea: "R20", product: "EPD2D", value: "2.951", units: "$/GAL" },
      { period: "2020-01-06", duoarea: "NUS", product: "EPD2D", value: 3.08, units: "$/GAL" },
      { period: "2020-01-06", duoarea: "R1X", product: "EPD2D", value: "3.20" },
      { period: "2020-01-13", duoarea: "R30", product: "EPD2D", value: null },
    ] } }));
    expect(await fetchEiaDiesel(f, "k", "2020-01-01")).toEqual([{ week: "2020-01-06", region: "PADD2", priceMilli: 2951 }, { week: "2020-01-06", region: "US", priceMilli: 3080 }]);
    const q = calls[0]!.url.searchParams;
    expect(q.get("facets[product][]")).toBe("EPD2D");
    expect(q.get("facets[process][]")).toBe("PTE");
    expect(q.getAll("facets[duoarea][]")).toEqual(["R10", "R20", "R30", "R40", "R50", "NUS"]);
    const r = await refreshEiaDiesel({ fetch: f, apiKey: "k", from: "2020-01-01" });
    expect(r.stored).toBe(2);
    const rows = await systemSql`select region, price_milli from diesel_prices where week = '2020-01-06' order by region`;
    expect(rows.map((x) => [x.region, x.price_milli])).toEqual([["PADD2", 2951], ["US", 3080]]);
    await systemSql`delete from diesel_prices where week = '2020-01-06'`;
    expect(await refreshEiaDiesel({ fetch: f, apiKey: "" })).toMatchObject({ stored: 0 });
  });

  it("FMCSA: looks up customers by DOT number, with the MC number from the dockets", async () => {
    const { f, calls } = fakeFetch((u) => {
      if (u.pathname.endsWith("/carriers/9900001")) return { content: { carrier: { dotNumber: 9900001, legalName: "ACME LOGISTICS LLC", allowToOperate: "Y", totalPowerUnits: "12", phyCity: "JOLIET", phyState: "IL" } } };
      if (u.pathname.endsWith("/carriers/9900001/docket-numbers")) return { content: [{ docketNumber: 765432, prefix: "MC" }] };
      if (u.pathname.endsWith("/carriers/docket-number/111")) return { content: [{ carrier: { dotNumber: "9900002", legalName: "OLD BROKER INC", allowToOperate: "N" } }] };
      return undefined;
    });
    expect(await lookupCarrier(f, "wk", { mc: "MC-111" })).toMatchObject({ dotNumber: "9900002", mcNumber: "111", authorityStatus: "not_authorized" });
    expect(await lookupCarrier(f, "wk", { dot: "123" })).toBeNull();
    const orgId = await newOrg("Broker Customers");
    await withOrg({ orgId }, (tx) => tx.execute(sql`insert into customers (org_id, name, dot_number) values (${orgId}, 'Acme Logistics', 'USDOT 9900001')`));
    const r = await refreshFmcsa({ fetch: f, webKey: "wk" });
    expect(r.stored).toBeGreaterThanOrEqual(1);
    const [c] = await systemSql`select legal_name, mc_number, power_units, authority_status, phy_state from fmcsa_carriers where dot_number = '9900001'`;
    expect(c).toMatchObject({ legal_name: "ACME LOGISTICS LLC", mc_number: "765432", power_units: 12, authority_status: "authorized", phy_state: "IL" });
    // Fresh records are not fetched again.
    const before = calls.filter((c) => c.url.pathname.endsWith("/carriers/9900001")).length;
    await refreshFmcsa({ fetch: f, webKey: "wk" });
    expect(calls.filter((c) => c.url.pathname.endsWith("/carriers/9900001")).length).toBe(before);
  });
});

beforeAll(() => { expect(process.env.CREDENTIALS_ENCRYPTION_KEY).toBeTruthy(); });
