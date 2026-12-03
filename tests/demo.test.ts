/**
 * M1: the demo carrier. A smaller run of the same generator (40 trucks, December 2025 to May 2026, which includes
 * the March cost spike) is seeded and its facts built exactly as for the full demo.
 *
 * - Reconciliation: headline numbers from queryMetrics equal an independent count over the generated loads.
 * - Planted stories (PLAN.md section 14) are present in the data with the intended strength.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { systemSql } from "@/db/system";
import { queryMetric, queryMetrics, dataCoverage } from "@/metrics/query";
import { generateDemo, type DemoDataset } from "@demo/generate";
import { seedDemo } from "@demo/seed";

let ds: DemoDataset;
let orgId: string;
const ctx = () => ({ orgId });
const median = (xs: number[]) => { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)]!; };
const chicagoDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });

beforeAll(async () => {
  ds = generateDemo({ trucks: 40, months: 6, end: "2026-05-31" });
  orgId = (await seedDemo(ds, { slug: "demo-test" })).orgId;
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("demo reconciliation", () => {
  it("covers the generated period", async () => {
    const cov = await withOrg(ctx(), (tx) => dataCoverage(tx));
    expect(cov.loads).toBe(ds.loads.length);
    expect(cov.first! >= "2025-12-01").toBe(true);
    expect(cov.last! <= "2026-05-31").toBe(true);
  });

  it("matches revenue, loads, trucks and recorded miles counted directly from the generated loads", async () => {
    const range = { from: "2026-04-01", to: "2026-04-30" };
    const inApril = ds.loads.filter((l) => { const d = chicagoDay(l.deliveryAt); return d >= range.from && d <= range.to; });
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue", "loads", "active_trucks", "loaded_miles", "loads_miles_estimated"], dateRange: range }));
    const v = r.rows[0]!.values;
    expect(v.loads).toBe(inApril.length);
    expect(v.revenue).toBe(inApril.reduce((s, l) => s + l.linehaulCents + l.fuelSurchargeCents + l.accessorialCents, 0));
    expect(v.active_trucks).toBe(new Set(inApril.map((l) => l.truckId)).size);
    expect(v.loads_miles_estimated).toBe(inApril.filter((l) => l.loadedMiles === null || l.emptyMiles === null).length);
    const recorded = await withOrg(ctx(), (tx) => tx.execute(
      // loaded miles of loads whose miles were recorded (estimates are tested in metrics.test.ts)
      sql`select coalesce(sum(f.loaded_miles), 0)::float8 as m from fact_load f join loads l on l.id = f.load_id where f.delivery_date between ${range.from}::date and ${range.to}::date and l.loaded_miles is not null`,
    )) as unknown as { m: number }[];
    expect(Number(recorded[0]!.m)).toBe(inApril.filter((l) => l.loadedMiles !== null).reduce((s, l) => s + l.loadedMiles!, 0));
  });

  it("has realistic headline KPIs for a dry-van truckload carrier", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, {
      metrics: ["revenue_per_mile", "cost_per_mile", "deadhead_pct", "operating_ratio", "avg_length_of_haul", "miles_per_truck_week", "loads_fuel_actual", "loads"],
      dateRange: { from: "2025-12-01", to: "2026-05-31" },
    }));
    const v = r.rows[0]!.values;
    expect(v.revenue_per_mile! / 100).toBeGreaterThan(1.9);
    expect(v.revenue_per_mile! / 100).toBeLessThan(2.8);
    expect(v.cost_per_mile! / 100).toBeGreaterThan(1.8);
    expect(v.cost_per_mile! / 100).toBeLessThan(2.6);
    expect(v.deadhead_pct).toBeGreaterThan(0.12);
    expect(v.deadhead_pct).toBeLessThan(0.24);
    expect(v.operating_ratio).toBeGreaterThan(0.85);
    expect(v.operating_ratio).toBeLessThan(1.05);
    expect(v.avg_length_of_haul).toBeGreaterThan(350);
    expect(v.avg_length_of_haul).toBeLessThan(700);
    expect(v.miles_per_truck_week).toBeGreaterThan(1500);
    expect(v.miles_per_truck_week).toBeLessThan(2600);
    expect(v.loads_fuel_actual! / v.loads!).toBeGreaterThan(0.95);
  });
});

describe("planted stories", () => {
  const ALL = { from: "2025-12-01", to: "2026-05-31" };

  it("1: Chicago → Denver is a high-volume lane that looks profitable per load", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["loads", "margin_per_mile"], dimensions: ["lane"], dateRange: ALL, orderBy: { metric: "loads" }, limit: 5 }));
    const den = r.rows.find((x) => x.dims.lane === "CHI>DEN");
    expect(den, "CHI>DEN among the five busiest lanes").toBeDefined();
    expect(den!.values.margin_per_mile).toBeGreaterThan(0);
  });

  it("1 and 2: after delivering in Denver or Miami, the next load takes far longer and runs far more empty miles", async () => {
    const rows = (await withOrg(ctx(), (tx) => tx.execute(sql`
      with f as (
        select f.dest_market, lead(f.empty_miles) over w as next_empty, lead(f.truck_days) over w as next_days
        from fact_load f join loads l on l.id = f.load_id window w as (partition by f.truck_id order by l.pickup_at))
      select dest_market, avg(next_empty)::float8 as next_empty, avg(next_days)::float8 as next_days, count(*)::int as n
      from f where next_days is not null group by 1`))) as unknown as { dest_market: string; next_empty: number; next_days: number; n: number }[];
    const typical = median(rows.filter((r) => r.n >= 20).map((r) => r.next_days));
    const den = rows.find((r) => r.dest_market === "DEN")!;
    const mia = rows.find((r) => r.dest_market === "MIA")!;
    expect(den.next_empty).toBeGreaterThan(300);
    expect(mia.next_days).toBeGreaterThan(typical * 1.6);
  });

  it("3: the largest broker pays well below the fleet average", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["loads", "revenue_per_loaded_mile"], dimensions: ["customer"], dateRange: ALL, orderBy: { metric: "loads" } }));
    const all = await withOrg(ctx(), (tx) => queryMetric(tx, { metric: "revenue_per_loaded_mile", dateRange: ALL }));
    expect(r.rows[0]!.dims.customer).toBe(ds.stories.slowBrokerId);
    expect(r.rows[0]!.values.revenue_per_loaded_mile!).toBeLessThan(all.value! * 0.95);
    // ...and pays late, getting later.
    const inv = ds.invoices.filter((i) => i.customerId === ds.stories.slowBrokerId && i.paidOn);
    const days = (i: (typeof inv)[number]) => (Date.parse(i.paidOn!) - Date.parse(i.issuedOn)) / 86_400_000;
    expect(median(inv.map(days))).toBeGreaterThan(45);
    const others = ds.invoices.filter((i) => i.customerId !== ds.stories.slowBrokerId && i.paidOn);
    expect(median(others.map(days))).toBeLessThan(40);
  });

  it("4: the high-idle trucks idle about three times as much as the rest", () => {
    const idle = new Set(ds.stories.highIdleTruckIds);
    const pct = (rows: typeof ds.telematics) => rows.reduce((s, r) => s + r.idleHours, 0) / rows.reduce((s, r) => s + r.engineHours, 0);
    const hi = pct(ds.telematics.filter((t) => idle.has(t.truckId)));
    const lo = pct(ds.telematics.filter((t) => !idle.has(t.truckId)));
    expect(ds.stories.highIdleTruckIds.length).toBeGreaterThanOrEqual(2);
    expect(hi).toBeGreaterThan(lo * 1.6);
  });

  it("5: the Harlan HX-400 trucks have poor fuel economy and higher maintenance cost", async () => {
    const poor = new Set(ds.stories.poorModel.truckIds);
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["mpg", "total_miles", "maintenance"], dimensions: ["truck"], dateRange: ALL }));
    const agg = (rows: typeof r.rows) => ({
      mpg: rows.reduce((s, x) => s + x.values.total_miles!, 0) / rows.reduce((s, x) => s + x.values.total_miles! / x.values.mpg!, 0),
      maintPerMile: rows.reduce((s, x) => s + x.values.maintenance!, 0) / rows.reduce((s, x) => s + x.values.total_miles!, 0),
    });
    const p = agg(r.rows.filter((x) => poor.has(x.dims.truck!)));
    const o = agg(r.rows.filter((x) => !poor.has(x.dims.truck!)));
    expect(p.mpg).toBeLessThan(o.mpg * 0.9);
    expect(p.maintPerMile).toBeGreaterThan(o.maintPerMile * 1.8);
  });

  it("6: two receivers hold trucks for hours and never bill detention", async () => {
    const facs = new Set(ds.stories.detentionFacilityIds);
    const stops = ds.loads.flatMap((l) => l.stops.filter((s) => facs.has(s.facilityId)).map((s) => ({ l, s })));
    expect(stops.length).toBeGreaterThan(10);
    expect(median(stops.map(({ s }) => (s.departedAt.getTime() - s.arrivedAt.getTime()) / 3_600_000))).toBeGreaterThan(4.5);
    expect(stops.every(({ l }) => !l.charges.some((c) => c.chargeType === "detention"))).toBe(true);
  });

  it("7: a group of drivers pays well above the fleet for fuel", () => {
    const exp = new Set(ds.stories.expensiveFuelDriverIds);
    const avg = (rows: typeof ds.fuel) => rows.reduce((s, f) => s + f.amountCents, 0) / rows.reduce((s, f) => s + f.gallons, 0);
    const byExp = ds.fuel.filter((f) => f.driverId && exp.has(f.driverId) && !ds.stories.messy.overTankFuelIds.includes(f.id));
    const rest = ds.fuel.filter((f) => !(f.driverId && exp.has(f.driverId)));
    expect(byExp.length).toBeGreaterThan(20);
    expect(avg(byExp) - avg(rest)).toBeGreaterThan(15); // more than 15¢ a gallon
  });

  it("8: one dispatcher's trucks run far more empty miles", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["deadhead_pct"], dimensions: ["dispatcher"], dateRange: ALL, orderBy: { metric: "deadhead_pct" } }));
    expect(r.rows[0]!.dims.dispatcher).toBe(ds.stories.highDeadheadDispatcher);
    expect(r.rows[0]!.values.deadhead_pct!).toBeGreaterThan(median(r.rows.slice(1).map((x) => x.values.deadhead_pct!)) * 1.5);
  });

  it("9: cost per mile jumps in March 2026", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["cost_per_mile", "fuel_cost", "total_miles"], dimensions: ["month"], dateRange: ALL }));
    const by = new Map(r.rows.map((x) => [x.dims.month, x.values]));
    const mar = by.get("2026-03-01")!.cost_per_mile!;
    expect(mar).toBeGreaterThan(by.get("2026-02-01")!.cost_per_mile! * 1.05);
    expect(mar).toBeGreaterThan(by.get("2026-04-01")!.cost_per_mile! * 1.05);
  });

  it("10: the data has the planted problems", () => {
    const m = ds.stories.messy;
    expect(m.duplicateLoadIds.length).toBeGreaterThan(0);
    expect(m.missingLoadedMilesIds.length + m.missingEmptyMilesIds.length).toBeGreaterThan(0);
    expect(m.unmatchedFuelIds.length).toBeGreaterThan(0);
    const truckTank = new Map(ds.trucks.map((t) => [t.id, t.tankGallons]));
    expect(m.overTankFuelIds.length).toBeGreaterThan(0);
    for (const id of m.overTankFuelIds) {
      const f = ds.fuel.find((x) => x.id === id)!;
      expect(f.gallons).toBeGreaterThan(truckTank.get(f.truckId ?? "") ?? 250);
    }
    const dup = ds.loads.find((l) => l.id === m.duplicateLoadIds[0])!;
    expect(ds.loads.filter((l) => l.reference === dup.reference)).toHaveLength(2);
  });

  it("is reproducible from its seed", () => {
    const again = generateDemo({ trucks: 40, months: 6, end: "2026-05-31" });
    expect(again.loads.length).toBe(ds.loads.length);
    expect(again.loads[100]).toEqual(ds.loads[100]);
    expect(again.fuel.at(-1)).toEqual(ds.fuel.at(-1));
  });
});
