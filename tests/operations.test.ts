/**
 * M6 operations modules on the demo carrier (40 trucks, December 2025 to May 2026): fact_truck_day, Fleet
 * Utilization, Fuel and Idle, fuel purchases and Detention. Figures are checked against the generated data, and the
 * detention totals against fact_load, so the Detention page and the profitability views agree.
 * The planted stories 4–7 as insights are checked in tests/insights.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { systemSql } from "@/db/system";
import { OPERATIONS_DETECTORS } from "@/insights/operations-detectors";
import { runInsights } from "@/insights/engine";
import { DEFAULT_COST_MODEL } from "@/metrics/cost-model";
import { detention, fuelByModel, fuelIdleByTruck, fuelPurchases, operationsData, utilization } from "@/metrics/operations";
import { paddOfState, paddSql } from "@/lib/padd";
import { generateDemo, type DemoDataset } from "@demo/generate";
import { seedDemo } from "@demo/seed";

let ds: DemoDataset;
let orgId: string;
const ctx = () => ({ orgId });
const W = { from: "2026-03-03", to: "2026-05-31" };
const chicagoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
const close = (a: number, b: number, tol = 0.5) => expect(Math.abs(a - b)).toBeLessThan(tol);

beforeAll(async () => {
  ds = generateDemo({ trucks: 40, months: 6, end: "2026-05-31" });
  orgId = (await seedDemo(ds, { slug: "demo-test", briefing: false })).orgId;
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("fact_truck_day", () => {
  it("has one row per truck per day from its first activity to the last data day, with the ELD miles", async () => {
    const rows = (await withOrg(ctx(), (tx) => tx.execute(sql`
      select count(*)::int as n, count(distinct truck_id)::int as trucks, max(day)::text as last, sum(eld_miles)::float8 as miles,
        count(*) filter (where status not in ('moving', 'idle', 'no_driver', 'shop'))::int as bad
      from fact_truck_day`))) as unknown as { n: number; trucks: number; last: string; miles: number; bad: number }[];
    const r = rows[0]!;
    expect(r.trucks).toBe(ds.trucks.length);
    expect(r.last).toBe("2026-05-31");
    expect(r.bad).toBe(0);
    close(r.miles, ds.telematics.reduce((s, t) => s + t.miles, 0), 1);
    // Every truck has a row for each day between its first activity and the end.
    const first = new Map<string, string>();
    for (const t of ds.telematics) if (!first.has(t.truckId) || t.day < first.get(t.truckId)!) first.set(t.truckId, t.day);
    for (const l of ds.loads) { const d = chicagoDay(l.pickupAt); if (!first.has(l.truckId) || d < first.get(l.truckId)!) first.set(l.truckId, d); }
    const expected = [...first.values()].reduce((s, d) => s + (Date.parse("2026-05-31") - Date.parse(d)) / 86_400_000 + 1, 0);
    expect(r.n).toBe(expected);
  });

  it("marks days without a driver after drivers leave, and most days moving", async () => {
    const u = await withOrg(ctx(), (tx) => utilization(tx, W));
    const f = u.fleet;
    expect(f.days).toBe(f.moving + f.idle + f.noDriver + f.shop);
    expect(f.moving / f.days).toBeGreaterThan(0.6);
    expect(f.noDriver).toBeGreaterThan(0);
    expect(f.hosUtil!).toBeGreaterThan(0.4);
    expect(f.hosUtil!).toBeLessThan(1);
    // Per-truck rows add up to the fleet, and the weekly trend covers the window.
    expect(u.trucks.reduce((s, t) => s + t.days, 0)).toBe(f.days);
    expect(u.dispatchers.reduce((s, t) => s + t.miles, 0)).toBeCloseTo(f.miles, 0);
    expect(u.weeks.length).toBeGreaterThanOrEqual(12);
  });
});

describe("fuel and idle", () => {
  it("idle and engine hours per truck match the ELD data, and the story-4 trucks are far above the median", async () => {
    const { trucks, fleet } = await withOrg(ctx(), (tx) => fuelIdleByTruck(tx, W, DEFAULT_COST_MODEL));
    const inW = ds.telematics.filter((t) => t.day >= W.from && t.day <= W.to);
    close(fleet.idleHours, inW.reduce((s, t) => s + t.idleHours, 0), 1);
    close(fleet.engineHours, inW.reduce((s, t) => s + t.engineHours, 0), 1);
    const idle = new Set(ds.stories.highIdleTruckIds);
    for (const t of trucks.filter((x) => idle.has(x.truckId))) expect(t.idlePct!).toBeGreaterThan(fleet.medianIdlePct! * 1.4);
    expect(fleet.excessIdleCents).toBeGreaterThan(0);
    // Idle cost = idle hours × burn rate × price paid.
    const t0 = trucks[0]!;
    close(t0.idleCostCents, t0.idleHours * DEFAULT_COST_MODEL.idleGallonsPerHour * t0.ppg, 1);
  });

  it("MPG by model: the HX-400 is well below the rest, with higher repair cost per mile", async () => {
    const models = await withOrg(ctx(), (tx) => fuelByModel(tx, W, DEFAULT_COST_MODEL));
    const hx = models.find((m) => m.model === ds.stories.poorModel.model)!;
    expect(hx.trucks).toBe(ds.stories.poorModel.truckIds.length);
    expect(hx.mpg!).toBeLessThan(hx.restMpg! * 0.9);
    expect(hx.maintPerMile!).toBeGreaterThan(hx.restMaintPerMile! * 1.3);
    expect(hx.extraFuelCents).toBeGreaterThan(0);
    for (const m of models.filter((x) => x !== hx)) expect(m.mpg!).toBeGreaterThan(m.restMpg! * 0.92);
  });

  it("fuel purchases: totals match the card data, story-7 drivers pay a premium, over-tank purchases are listed", async () => {
    const fp = await withOrg(ctx(), (tx) => fuelPurchases(tx, W));
    const inW = ds.fuel.filter((f) => { const d = chicagoDay(f.txnAt); return d >= W.from && d <= W.to; });
    expect(fp.totals.purchases).toBe(inW.length);
    close(fp.totals.gallons, inW.reduce((s, f) => s + f.gallons, 0), 0.5);
    expect(fp.totals.benchmarked / fp.totals.purchases).toBeGreaterThan(0.9);
    const exp = new Set(ds.stories.expensiveFuelDriverIds);
    const theirs = fp.drivers.filter((d) => exp.has(d.driverId) && d.purchases >= 10);
    const others = fp.drivers.filter((d) => !exp.has(d.driverId) && d.purchases >= 10);
    expect(theirs.length).toBeGreaterThanOrEqual(2);
    for (const d of theirs) expect(d.vsBenchmark!).toBeGreaterThan(15);
    for (const d of others) expect(d.vsBenchmark!).toBeLessThan(15);
    const overTank = new Set(ds.stories.messy.overTankFuelIds);
    expect(fp.anomalies.filter((a) => a.kind === "over_tank").every((a) => overTank.has(a.id))).toBe(true);
    // Premium chains cost more than the benchmark; the discount chain less.
    expect(fp.stops.find((s) => s.chain === "Interstate Express Fuel")!.vsBenchmark!).toBeGreaterThan(20);
    expect(fp.stops.find((s) => s.chain === "Roadway Fuel Plaza")!.vsBenchmark!).toBeLessThan(0);
  });
});

describe("detention", () => {
  it("agrees with fact_load on detention earned and billed, by facility and by customer", async () => {
    const [byFac, byCust, fl] = await withOrg(ctx(), async (tx) => [
      await detention(tx, W, DEFAULT_COST_MODEL, "facility"),
      await detention(tx, W, DEFAULT_COST_MODEL, "customer"),
      (await tx.execute(sql`select sum(detention_potential_cents)::float8 as earned, sum(detention_billed_cents)::float8 as billed, sum(detention_hours)::float8 as hours
        from fact_load where delivery_date between ${W.from}::date and ${W.to}::date`)) as unknown as { earned: number; billed: number; hours: number }[],
    ] as const);
    const f = fl[0]!;
    close(byFac.totals.earnedCents, f.earned, byFac.rows.length + 2);
    close(byFac.totals.billedCents + byFac.totals.unallocatedBilledCents, f.billed, byFac.rows.length + 2);
    close(byFac.totals.detentionHours, f.hours, 0.01);
    close(byCust.totals.earnedCents, byFac.totals.earnedCents, byFac.rows.length + byCust.rows.length);
  });

  it("the two story-6 facilities lead the unbilled list with nothing billed", async () => {
    const d = await withOrg(ctx(), (tx) => detention(tx, W, DEFAULT_COST_MODEL, "facility"));
    const top = d.rows.slice(0, 2);
    expect(top.map((r) => r.id).sort()).toEqual([...ds.stories.detentionFacilityIds].sort());
    for (const r of top) {
      expect(r.billedCents).toBe(0);
      expect(r.avgDwell!).toBeGreaterThan(4.5);
    }
  });
});

describe("without ELD, fuel or stop data", () => {
  it("the operations detectors find nothing and do not fail", async () => {
    const [other] = await systemSql<{ id: string }[]>`insert into organizations (name, slug) values ('No ELD', ${`no-eld-${Date.now()}`}) returning id`;
    const has = await withOrg({ orgId: other!.id }, (tx) => operationsData(tx));
    expect(has).toMatchObject({ eld: false, fuel: false, stops: false });
    const r = await withOrg({ orgId: other!.id }, (tx) => runInsights(tx, other!.id, { trigger: "manual", detectors: OPERATIONS_DETECTORS }));
    expect(r.errors).toEqual([]);
    expect(r.found).toBe(0);
  });
});

describe("helpers", () => {
  it("maps states to EIA regions the same way in TypeScript and SQL", async () => {
    expect(paddOfState("tx")).toBe("PADD3");
    expect(paddOfState("IL")).toBe("PADD2");
    expect(paddOfState("ZZ")).toBeNull();
    const rows = (await withOrg(ctx(), (tx) => tx.execute(sql.raw(`select ${paddSql("'GA'")} as a, ${paddSql("'co'")} as b, ${paddSql("'ZZ'")} as c`)))) as unknown as { a: string; b: string; c: string | null }[];
    expect(rows[0]).toEqual({ a: "PADD1", b: "PADD4", c: null });
  });
});
