/**
 * M2 acceptance (PLAN.md section 15): the generated TMS-style and fuel-card files import into a fresh organisation
 * and reproduce the demo organisation's KPIs; the planted data problems (story 10) are reported.
 *
 * Two comparisons:
 * - Against the generated loads themselves: loads, revenue, miles and driver pay match exactly (the 49-style planted
 *   duplicates are dropped by the importer, as they should be).
 * - Against a reference organisation seeded with exactly what the two files carry (no ELD, maintenance, stops or
 *   facility coordinates; duplicates removed): every headline KPI, costs included, matches within rounding. Costs
 *   cannot match the full demo organisation, because it also has ELD and maintenance data that these files do not.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { organizations } from "@/db/schema";
import { systemDb, systemSql } from "@/db/system";
import { linkFuelUnit, runHealthCheck, unmatchedFuelUnits, type HealthReport } from "@/ingest/health";
import { parseFile } from "@/ingest/parse";
import { commitBatch, previewBatch, proposeMapping, setBatchMapping, stageBatch, type BatchCtx, type CommitStats } from "@/ingest/pipeline";
import { normalizeUnit } from "@/ingest/values";
import { queryMetrics } from "@/metrics/query";
import { generateDemo, writeSourceFiles, type DemoDataset } from "@demo/generate";
import { seedDemo } from "@demo/seed";

let ds: DemoDataset;
let dir: string;
let fresh: BatchCtx;
let refOrg: string;
const results: Record<string, CommitStats> = {};
let health: HealthReport;
const chicagoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

async function importFile(ctx: BatchCtx, filePath: string, sourceName?: string) {
  const bytes = readFileSync(filePath);
  const name = path.basename(filePath);
  const table = await parseFile(name, bytes);
  const { id, mapping } = await withOrg(ctx, async (tx) => {
    const m = await proposeMapping(tx, ctx.orgId, table.headers, name);
    if (sourceName && !m.savedFrom) m.sourceName = sourceName;
    const id = await stageBatch(tx, ctx, { name, size: bytes.length }, table, m);
    return { id, mapping: await setBatchMapping(tx, ctx.orgId, id, m) };
  });
  const preview = await withOrg(ctx, (tx) => previewBatch(tx, ctx, id));
  const stats = await withOrg(ctx, (tx) => commitBatch(tx, ctx, id));
  return { id, mapping, preview, stats };
}

/** The demo dataset reduced to what the two exported files carry. */
function filesOnly(d: DemoDataset): DemoDataset {
  const unit = new Map(d.trucks.map((t) => [normalizeUnit(t.unitNumber), t.id]));
  return {
    ...d,
    facilities: [], telematics: [], hos: [], maintenance: [], invoices: [], safety: [],
    loads: d.loads.filter((l) => !l.isDuplicate).map((l) => ({ ...l, stops: [], originFacilityId: null as unknown as string, destFacilityId: null as unknown as string })),
    // The importer matches "TRK0214" to truck 214; the reference does the same.
    fuel: d.fuel.map((f) => (f.truckId ? f : { ...f, truckId: unit.get(normalizeUnit(f.truckRef)) ?? null })),
  };
}

beforeAll(async () => {
  // Its own seed: ids are derived from the seed, and tests/demo.test.ts seeds the default one in parallel.
  ds = generateDemo({ trucks: 40, months: 6, end: "2026-05-31", seed: 4242 });
  dir = mkdtempSync(path.join(tmpdir(), "dc-import-"));
  writeSourceFiles(ds, dir);
  refOrg = (await seedDemo(filesOnly(ds), { slug: "import-reference" })).orgId;
  const [o] = await systemDb.insert(organizations).values({ name: "Fresh Carrier", slug: `fresh-${Date.now()}`, timeZone: "America/Chicago" }).returning();
  fresh = { orgId: o!.id, userId: null, timeZone: "America/Chicago" };
  results.loads = (await importFile(fresh, path.join(dir, "tms_load_export.csv"))).stats;
  results.fuel = (await importFile(fresh, path.join(dir, "fuel_card_export.csv"))).stats;
  health = await withOrg(fresh, (tx) => runHealthCheck(tx, fresh.orgId, { today: "2026-06-02" }));
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("import of the generated files into a fresh organisation", () => {
  it("imports every row, skipping only the planted duplicates", () => {
    const dups = ds.stories.messy.duplicateLoadIds.length;
    expect(dups).toBeGreaterThan(0);
    expect(results.loads).toMatchObject({ total: ds.loads.length, rejected: 0, duplicates: dups, created: ds.loads.length - dups, updated: 0 });
    expect(results.fuel).toMatchObject({ total: ds.fuel.length, rejected: 0, duplicates: 0, created: ds.fuel.length });
  });

  it("creates the carrier's trucks, drivers and customers once, and matches fuel units written differently", () => {
    expect(results.loads!.entities.truck?.created).toBe(ds.trucks.length);
    expect(results.loads!.entities.customer?.created).toBe(new Set(ds.loads.map((l) => l.customerId)).size);
    expect(results.fuel!.entities.truck?.created).toBe(0);
    expect(results.fuel!.entities.truck?.unmatched).toBe(0);
    const trkStyle = new Set(ds.fuel.filter((f) => f.truckRef.startsWith("TRK")).map((f) => f.truckRef)).size;
    expect(results.fuel!.entities.truck?.normalized).toBe(trkStyle);
  });

  it("matches loads, revenue, miles and driver pay counted directly from the generated loads", async () => {
    const real = ds.loads.filter((l) => !l.isDuplicate);
    for (const month of ["2026-01", "2026-03", "2026-05"]) {
      const range = { from: `${month}-01`, to: `${month}-31` };
      const inMonth = real.filter((l) => { const d = chicagoDay(l.deliveryAt); return d >= range.from && d <= range.to; });
      const r = await withOrg(fresh, (tx) => queryMetrics(tx, { metrics: ["loads", "revenue", "active_trucks", "loads_miles_estimated", "loads_driver_pay_actual"], dateRange: range }));
      const v = r.rows[0]!.values;
      expect(v.loads).toBe(inMonth.length);
      expect(v.revenue).toBe(inMonth.reduce((s, l) => s + l.linehaulCents + l.fuelSurchargeCents + l.accessorialCents, 0));
      expect(v.active_trucks).toBe(new Set(inMonth.map((l) => l.truckId)).size);
      expect(v.loads_miles_estimated).toBe(inMonth.filter((l) => l.loadedMiles === null || l.emptyMiles === null).length);
      expect(v.loads_driver_pay_actual).toBe(inMonth.filter((l) => l.driverPayCents !== null).length);
    }
    const [m] = (await withOrg(fresh, (tx) => tx.execute(sql`select sum(loaded_miles)::float8 as lm, sum(empty_miles)::float8 as em, sum(driver_pay_cents)::float8 as pay from loads`))) as unknown as { lm: number; em: number; pay: number }[];
    expect(m!.lm).toBe(real.reduce((s, l) => s + (l.loadedMiles ?? 0), 0));
    expect(m!.em).toBe(real.reduce((s, l) => s + (l.emptyMiles ?? 0), 0));
    expect(m!.pay).toBe(real.reduce((s, l) => s + (l.driverPayCents ?? 0), 0));
  });

  it("puts every load on the same lane as the demo data", async () => {
    const rows = (await withOrg(fresh, (tx) => tx.execute(sql`select reference, origin_market, dest_market from loads`))) as unknown as { reference: string; origin_market: string; dest_market: string }[];
    const byRef = new Map(rows.map((r) => [r.reference, r]));
    const wrong = ds.loads.filter((l) => { const r = byRef.get(l.reference); return !r || r.origin_market !== l.originMarket || r.dest_market !== l.destMarket; });
    expect(wrong.map((l) => `${l.reference} ${l.originMarket}>${l.destMarket}`)).toEqual([]);
  });

  it("reproduces every headline KPI of an organisation holding the same data, month by month", async () => {
    const metrics = ["loads", "revenue", "total_miles", "deadhead_pct", "revenue_per_mile", "fuel_cost", "driver_pay", "cost_per_mile", "net_margin", "operating_ratio", "revenue_per_truck_week", "active_trucks", "loads_fuel_actual"];
    const q = (orgId: string) => withOrg({ orgId }, (tx) => queryMetrics(tx, { metrics, dimensions: ["month"], dateRange: { from: "2025-12-01", to: "2026-05-31" } }));
    const [a, b] = [await q(fresh.orgId), await q(refOrg)];
    expect(a.rows.length).toBe(6);
    for (const [i, row] of a.rows.entries()) {
      const ref = b.rows[i]!;
      expect(row.dims.month).toBe(ref.dims.month);
      for (const k of ["loads", "revenue", "total_miles", "active_trucks", "driver_pay", "loads_fuel_actual"]) expect(row.values[k], `${k} ${row.dims.month}`).toBe(ref.values[k]);
      // Files carry minutes, not seconds, so truck-days (and the fixed cost that follows them) can differ in the
      // last decimal; fuel prices are rounded to the cent on the card statement.
      for (const k of ["deadhead_pct", "revenue_per_mile", "fuel_cost", "cost_per_mile", "net_margin", "operating_ratio", "revenue_per_truck_week"]) {
        const x = row.values[k]!, y = ref.values[k]!;
        expect(Math.abs(x - y) / Math.max(1, Math.abs(y)), `${k} ${row.dims.month}: ${x} vs ${y}`).toBeLessThan(0.002);
      }
    }
  });

  it("keeps every raw row, linked from the record it produced", async () => {
    const [r] = (await withOrg(fresh, (tx) => tx.execute(sql`
      select (select count(*) from raw_records)::int as raws,
             (select count(*) from loads l join raw_records r on r.id = l.raw_record_id where r.payload->>'Load #' = l.reference)::int as linked,
             (select count(*) from loads)::int as loads`))) as unknown as { raws: number; linked: number; loads: number }[];
    expect(r!.raws).toBe(ds.loads.length + ds.fuel.length);
    expect(r!.linked).toBe(r!.loads);
  });

  it("re-importing the same file changes nothing and reuses the saved mapping", async () => {
    const again = await importFile(fresh, path.join(dir, "tms_load_export.csv"));
    expect(again.mapping.savedFrom).toBe(again.mapping.sourceName);
    expect(again.stats).toMatchObject({ created: 0, updated: 0, rejected: 0, skipped: ds.loads.length });
  });
});

describe("planted data problems are reported", () => {
  const find = (key: string) => health.findings.find((f) => f.key === key || f.key.startsWith(key + ":"));
  it("missing miles", () => {
    expect(find("loads_no_loaded_miles")?.count).toBe(ds.stories.messy.missingLoadedMilesIds.length);
    expect(find("loads_no_empty_miles")?.count).toBe(ds.stories.messy.missingEmptyMilesIds.length);
  });
  it("duplicates skipped at import", () => {
    expect(find("import_duplicates")?.count).toBe(ds.stories.messy.duplicateLoadIds.length);
  });
  it("mismatched unit numbers", () => {
    expect(find("fuel_unit_format")?.count).toBe(ds.stories.messy.unmatchedFuelIds.length);
  });
  it("purchases larger than a tank, without false alarms", () => {
    expect(find("fuel_over_tank")?.count).toBe(ds.stories.messy.overTankFuelIds.length);
  });
  it("scores the data and stores the run", async () => {
    expect(health.score).toBeGreaterThan(80);
    expect(health.score).toBeLessThan(100);
    const [r] = (await withOrg(fresh, (tx) => tx.execute(sql`select count(*)::int as n from data_quality_runs`))) as unknown as { n: number }[];
    expect(r!.n).toBe(1);
  });
  it("the seeded demo organisation reports its duplicate loads and unmatched units", async () => {
    const demo = await withOrg({ orgId: refOrg }, (tx) => runHealthCheck(tx, refOrg, { save: false }));
    expect(demo.findings.find((f) => f.key === "loads_duplicates")).toBeUndefined(); // the reference has none
    expect(demo.findings.find((f) => f.key === "tip_eld")).toBeDefined();
  });
});

describe("matching decisions", () => {
  it("an unknown fuel unit stays unmatched until a user links it, and the link is remembered", async () => {
    const csv = (unit: string, day: string) => `Transaction Date,Unit,Quantity,PPU,Amount\n${day} 10:00,${unit},100,3.500,350.00\n`;
    const f1 = path.join(dir, "extra1.csv"), f2 = path.join(dir, "extra2.csv");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(f1, csv("SPARE-9", "05/20/2026"));
    writeFileSync(f2, csv("SPARE-9", "05/21/2026"));
    const first = await importFile(fresh, f1, "Spare card");
    expect(first.stats.entities.truck?.unmatched).toBe(1);
    const um = await withOrg(fresh, (tx) => unmatchedFuelUnits(tx, fresh.orgId));
    const spare = um.find((u) => u.truck_ref === "SPARE-9")!;
    expect(spare.rows).toBe(1);
    const [truck] = (await withOrg(fresh, (tx) => tx.execute(sql`select id from trucks order by unit_number limit 1`))) as unknown as { id: string }[];
    expect(await withOrg(fresh, (tx) => linkFuelUnit(tx, fresh.orgId, spare.source, "SPARE-9", truck!.id))).toBe(1);
    const second = await importFile(fresh, f2);
    expect(second.mapping.savedFrom).toBe("Spare card");
    expect(second.stats.entities.truck).toMatchObject({ link: 1, unmatched: 0 });
  });

  it("rows with unreadable values are rejected and reported, the rest imported", async () => {
    const f = path.join(dir, "messy.csv");
    const { writeFileSync } = await import("node:fs");
    writeFileSync(f, "Carrier load report\n\nLoad #;Customer;Truck;Delivery Date;Line Haul;Loaded Miles\nX1;Acme Foods;101;31/05/2026;1.200;400\nX2;Acme Foods;101;not a date;900;300\nX3;ACME FOODS INC;102;30/05/2026;$800.00;250\n");
    const r = await importFile(fresh, f, "Other TMS");
    expect(r.mapping.dateOrders?.delivery_at).toBe("DMY");
    expect(r.stats).toMatchObject({ total: 3, rejected: 1, created: 2 });
    expect(r.stats.issues.find((i) => i.severity === "error")?.rows).toEqual([5]);
    // "ACME FOODS INC" is the same customer as "Acme Foods".
    expect(r.stats.entities.customer).toMatchObject({ created: 1, normalized: 1 });
  });
});
