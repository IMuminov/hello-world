/**
 * M1: fact build and metrics layer against a small fixture whose expected values are worked out by hand below.
 *
 * Cost model for the fixture: driver pay 50¢/mi when not recorded, benefits 20%, default 5 MPG and $4.00/gal,
 * maintenance 10¢/mi, tires 2¢/mi, tolls 3¢/mi, fixed cost $100 per truck-day, at most 5 truck-days per load.
 *
 * Truck T1 has ELD data in January: 404 miles on 80 gallons → 5.05 MPG; it bought fuel at $3.50.
 * Truck T2 has no ELD; its fuel purchases are 50 gal in December and 60 gal ($3.80) in January.
 *
 * L1  T1  CHI→IND  200 loaded + 20 empty = 220 mi. Revenue $680. Driver pay $110 recorded → $132 with benefits.
 *     Fuel 220 / 5.05 × 350¢ = 15,247.5 → $152.48. Tolls 660¢, maintenance 2,200¢, tires 440¢.
 *     Variable 15,248 + 13,200 + 660 + 2,200 + 440 = 31,748¢. 1.0 truck-day → fixed 10,000¢. Net 26,252¢.
 *     Delivery dwell 5 h, customer free time 2 h at $60/h → 3 h, 18,000¢ detention earned, none billed.
 *     Pickup on time; delivery arrived after its window → 1 of 2 stops on time.
 * L2  T1  IND→CHI  180 loaded; empty miles missing → estimated IND→IND = 4 mi. 184 mi. Revenue $620 incl. $50 detention.
 *     Driver pay not recorded → 50¢ × 184 × 1.2 = 11,040¢. Fuel 184 / 5.05 × 350 = 12,752¢. Tolls 552, maint 1,840, tires 368.
 *     Variable 26,552¢. Truck-days from L1's delivery (Jan 6 12:00Z) to Jan 8 03:00Z = 1.625 → 16,250¢. Net 19,198¢.
 *     Delivered Jan 8 03:00 UTC = Jan 7 in Chicago → counted on Jan 7.
 * L3  T2  CHI→DET  loaded miles missing → estimated from market centres: 237.4 × 1.17 + 4 = 281 mi; no empty miles.
 *     Revenue $700. Driver pay $90 → 10,800¢. MPG from purchases, Nov–Jan: (290 + 281) mi / 110 gal = 5.19;
 *     fuel 281 / 5.19 × 380¢ = 20,571¢. Tolls 843, maint 2,810, tires 562 → variable 35,586¢.
 *     Previous delivery was Dec 16, so truck-days would be 6 → capped at 5 → fixed 50,000¢. Net −15,586¢.
 * L4  T2  DET→CHI  in December: 280 + 10 = 290 mi, revenue $650, driver pay $100 → 12,000¢.
 *     Fuel: 290 mi / 50 gal = 5.8 MPG at $4.00 → 20,000¢. Tolls 870, maint 2,900, tires 580 → 36,350¢. 1 day → 10,000¢. Net 18,650¢.
 *
 * January totals: revenue 200,000¢; miles 661 loaded + 24 empty = 685; variable 93,886¢; fixed 76,250¢;
 * total cost 170,136¢; net margin 29,864¢; truck-days 7.625.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appSql, withOrg } from "@/db/client";
import { systemDb, systemSql } from "@/db/system";
import * as s from "@/db/schema";
import { DEFAULT_COST_MODEL, type CostModel } from "@/metrics/cost-model";
import { rebuildFacts } from "@/metrics/facts";
import { dataCoverage, queryMetric, queryMetrics } from "@/metrics/query";
import { METRICS } from "@/metrics/definitions";

const MODEL: CostModel = {
  ...DEFAULT_COST_MODEL,
  driverPayCentsPerMile: 50, driverBenefitsPercent: 20, defaultMpg: 5, defaultDieselCentsPerGallon: 400, mpgFloor: 4.5, mpgCeiling: 10,
  maintenanceCentsPerMile: 10, tiresCentsPerMile: 2, tollsCentsPerMile: 3,
  truckPaymentCentsPerDay: 10_000, insuranceCentsPerDay: 0, permitsCentsPerDay: 0, overheadCentsPerDay: 0, maxTruckDaysPerLoad: 5,
  detentionFreeHours: 2, detentionCentsPerHour: 5000,
};

let ORG: string, OTHER: string;
const ids: Record<string, string> = {};
const JAN = { from: "2026-01-01", to: "2026-01-31" };
const ctx = () => ({ orgId: ORG });

beforeAll(async () => {
  const [o] = await systemDb.insert(s.organizations).values({ name: "Fixture Freight", slug: `fixture-${Date.now()}`, timeZone: "America/Chicago" }).returning();
  const [o2] = await systemDb.insert(s.organizations).values({ name: "Other", slug: `other-${Date.now()}` }).returning();
  ORG = o!.id; OTHER = o2!.id;

  await withOrg(ctx(), async (tx) => {
    await tx.insert(s.costModels).values({ orgId: ORG, effectiveFrom: "2000-01-01", params: MODEL });
    const [t1, t2] = await tx.insert(s.trucks).values([{ orgId: ORG, unitNumber: "T1" }, { orgId: ORG, unitNumber: "T2" }]).returning();
    const [c1, c2] = await tx.insert(s.customers).values([
      { orgId: ORG, name: "Acme Broker", detentionFreeHours: 2, detentionRateCents: 6000 },
      { orgId: ORG, name: "Beta Shipper", detentionFreeHours: 2, detentionRateCents: 5000 },
    ]).returning();
    ids.t1 = t1!.id; ids.t2 = t2!.id; ids.c1 = c1!.id; ids.c2 = c2!.id;
    const load = (ref: string, v: Partial<typeof s.loads.$inferInsert>) => ({ orgId: ORG, reference: ref, externalId: ref, source: "test", ...v });
    const [l1, l2, l3, l4] = await tx.insert(s.loads).values([
      load("L1", { truckId: t1!.id, customerId: c1!.id, originMarket: "CHI", destMarket: "IND", loadedMiles: 200, emptyMiles: 20, linehaulCents: 60_000, fuelSurchargeCents: 8_000, driverPayCents: 11_000, pickupAt: new Date("2026-01-05T12:00:00Z"), deliveryAt: new Date("2026-01-06T12:00:00Z"), dispatcher: "Ann" }),
      load("L2", { truckId: t1!.id, customerId: c2!.id, originMarket: "IND", destMarket: "CHI", loadedMiles: 180, emptyMiles: null, linehaulCents: 50_000, fuelSurchargeCents: 7_000, accessorialCents: 5_000, driverPayCents: null, pickupAt: new Date("2026-01-07T12:00:00Z"), deliveryAt: new Date("2026-01-08T03:00:00Z"), dispatcher: "Ann" }),
      load("L3", { truckId: t2!.id, customerId: c1!.id, originMarket: "CHI", destMarket: "DET", loadedMiles: null, emptyMiles: 0, linehaulCents: 70_000, driverPayCents: 9_000, pickupAt: new Date("2026-01-10T12:00:00Z"), deliveryAt: new Date("2026-01-11T12:00:00Z"), dispatcher: "Bob" }),
      load("L4", { truckId: t2!.id, customerId: c2!.id, originMarket: "DET", destMarket: "CHI", loadedMiles: 280, emptyMiles: 10, linehaulCents: 65_000, driverPayCents: 10_000, pickupAt: new Date("2025-12-15T12:00:00Z"), deliveryAt: new Date("2025-12-16T12:00:00Z"), dispatcher: "Bob" }),
    ]).returning();
    ids.l1 = l1!.id; ids.l2 = l2!.id; ids.l3 = l3!.id; ids.l4 = l4!.id;
    await tx.insert(s.loadStops).values([
      { orgId: ORG, loadId: l1!.id, seq: 1, stopType: "pickup", apptStart: new Date("2026-01-05T12:00:00Z"), apptEnd: new Date("2026-01-05T14:00:00Z"), arrivedAt: new Date("2026-01-05T12:00:00Z"), departedAt: new Date("2026-01-05T13:00:00Z") },
      { orgId: ORG, loadId: l1!.id, seq: 2, stopType: "delivery", apptStart: new Date("2026-01-06T09:00:00Z"), apptEnd: new Date("2026-01-06T11:00:00Z"), arrivedAt: new Date("2026-01-06T12:00:00Z"), departedAt: new Date("2026-01-06T17:00:00Z") },
    ]);
    await tx.insert(s.loadCharges).values({ orgId: ORG, loadId: l2!.id, chargeType: "detention", amountCents: 5_000 });
    await tx.insert(s.telematicsDaily).values([
      { orgId: ORG, truckId: t1!.id, day: "2026-01-05", miles: 220, fuelUsedGallons: 40 },
      { orgId: ORG, truckId: t1!.id, day: "2026-01-07", miles: 184, fuelUsedGallons: 40 },
    ]);
    const fuel = (ext: string, truckId: string | null, at: string, gallons: number, ppgMilli: number) =>
      ({ orgId: ORG, truckId, txnAt: new Date(at), gallons, pricePerGallonMilli: ppgMilli, amountCents: Math.round(gallons * ppgMilli / 10), externalId: ext, source: "test" });
    await tx.insert(s.fuelTransactions).values([
      fuel("F1", t1!.id, "2026-01-05T18:00:00Z", 100, 3500),
      fuel("F2", t2!.id, "2025-12-15T18:00:00Z", 50, 4000),
      fuel("F3", t2!.id, "2026-01-10T18:00:00Z", 60, 3800),
      fuel("F4", null, "2026-01-12T18:00:00Z", 999, 5000), // unmatched truck: must not change T1 or T2
    ]);
    await rebuildFacts(tx, ORG);
  });
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

async function fact(loadId: string) {
  return withOrg(ctx(), async (tx) => (await tx.select().from(s.factLoad)).find((f) => f.loadId === loadId)!);
}

describe("fact_load", () => {
  it("costs L1 from recorded pay, ELD fuel economy and fuel prices paid", async () => {
    const f = await fact(ids.l1!);
    expect(f).toMatchObject({
      loadedMiles: 200, emptyMiles: 20, totalMiles: 220, milesEstimated: false, revenueCents: 68_000,
      driverPayCents: 13_200, driverPayIsActual: true, fuelCents: 15_248, fuelIsActual: true, tollsCents: 660, maintenanceCents: 2_200, tiresCents: 440,
      variableCostCents: 31_748, fixedCostCents: 10_000, netMarginCents: 26_252, truckDays: 1, lane: "CHI>IND",
      detentionHours: 3, detentionPotentialCents: 18_000, detentionBilledCents: 0, onTimeStops: 1, apptStops: 2,
      deliveryDate: "2026-01-06", monthStart: "2026-01-01", weekStart: "2026-01-05",
    });
  });

  it("estimates missing empty miles and driver pay, and dates by the organisation's local delivery day (L2)", async () => {
    const f = await fact(ids.l2!);
    expect(f).toMatchObject({
      emptyMiles: 4, totalMiles: 184, milesEstimated: true, revenueCents: 62_000, detentionBilledCents: 5_000,
      driverPayCents: 11_040, driverPayIsActual: false, fuelCents: 12_752, variableCostCents: 26_552,
      truckDays: 1.625, fixedCostCents: 16_250, netMarginCents: 19_198, deliveryDate: "2026-01-07",
    });
  });

  it("estimates missing loaded miles, uses fuel-purchase MPG and caps truck-days (L3)", async () => {
    const f = await fact(ids.l3!);
    expect(f).toMatchObject({
      loadedMiles: 281, totalMiles: 281, milesEstimated: true, driverPayCents: 10_800, fuelCents: 20_571, fuelIsActual: true,
      variableCostCents: 35_586, truckDays: 5, fixedCostCents: 50_000, netMarginCents: -15_586,
    });
  });

  it("costs December's load with December's fuel economy and price (L4)", async () => {
    const f = await fact(ids.l4!);
    expect(f).toMatchObject({ totalMiles: 290, fuelCents: 20_000, variableCostCents: 36_350, netMarginCents: 18_650, deliveryDate: "2025-12-16" });
  });

  it("charges each load what reaching its pickup cost, and records what followed its delivery", async () => {
    // L1: run Jan 5 12:00 → Jan 6 12:00 = 1 day = all its truck-days, so only its 20 empty miles cost: 31,748 × 20/220 = 2,886.
    // L2: run 0.625 of 1.625 truck-days; before pickup 1 day → 26,552 × 4/184 + 16,250 × 1/1.625 = 577 + 10,000 = 10,577.
    const l1 = await fact(ids.l1!), l2 = await fact(ids.l2!), l3 = await fact(ids.l3!), l4 = await fact(ids.l4!);
    expect(l1).toMatchObject({ runDays: 1, repositionInCents: 2_886, nextLoadId: ids.l2, nextEmptyMiles: 4, nextDays: 1, repositionOutCents: 10_577, nextIsEstimated: false });
    expect(l2.repositionInCents).toBe(10_577);
    expect(l2.runDays).toBeCloseTo(0.625, 9);
    // L3: 5 capped truck-days, 1 of them running, no empty miles → 50,000 × 4/5 = 40,000. It follows L4 (December).
    expect(l3).toMatchObject({ runDays: 1, repositionInCents: 40_000 });
    expect(l4).toMatchObject({ nextLoadId: ids.l3, nextEmptyMiles: 0, nextDays: 4, repositionOutCents: 40_000, nextIsEstimated: false });
    // L2 is T1's last load: what follows is estimated from loads delivered to Chicago (only L4).
    expect(l2).toMatchObject({ nextLoadId: null, nextEmptyMiles: 0, nextDays: 4, repositionOutCents: 40_000, nextIsEstimated: true });
    // Dwell: L1's pickup 1 h, delivery 5 h.
    expect(l1).toMatchObject({ pickupDwellHours: 1, pickupDwellStops: 1, deliveryDwellHours: 5, deliveryDwellStops: 1 });
  });

  it("is rebuilt from scratch (idempotent) and follows cost-model changes", async () => {
    await withOrg(ctx(), (tx) => rebuildFacts(tx, ORG, { ...MODEL, truckPaymentCentsPerDay: 20_000 }));
    expect((await fact(ids.l1!)).fixedCostCents).toBe(20_000);
    await withOrg(ctx(), (tx) => rebuildFacts(tx, ORG));
    expect((await fact(ids.l1!)).fixedCostCents).toBe(10_000);
    const n = await withOrg(ctx(), async (tx) => (await tx.select().from(s.factLoad)).length);
    expect(n).toBe(4);
  });
});

describe("queryMetrics", () => {
  it("computes January's headline KPIs", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, {
      metrics: ["revenue", "loads", "loaded_miles", "empty_miles", "total_miles", "total_cost", "net_margin", "revenue_per_mile", "cost_per_mile",
        "margin_per_mile", "margin_per_day", "deadhead_pct", "operating_ratio", "active_trucks", "revenue_per_truck_week", "miles_per_truck_week",
        "detention_hours", "unbilled_detention", "on_time_pct", "loads_miles_estimated", "avg_length_of_haul"],
      dateRange: JAN,
    }));
    const v = r.rows[0]!.values;
    expect(v.revenue).toBe(200_000);
    expect(v.loads).toBe(3);
    expect(v.loaded_miles).toBe(661);
    expect(v.empty_miles).toBe(24);
    expect(v.total_miles).toBe(685);
    expect(v.total_cost).toBe(170_136);
    expect(v.net_margin).toBe(29_864);
    expect(v.revenue_per_mile).toBeCloseTo(200_000 / 685, 6); // $2.92
    expect(v.cost_per_mile).toBeCloseTo(170_136 / 685, 6); // $2.48
    expect(v.margin_per_mile).toBeCloseTo(29_864 / 685, 6);
    expect(v.margin_per_day).toBeCloseTo(29_864 / 7.625, 6);
    expect(v.deadhead_pct).toBeCloseTo(24 / 685, 9);
    expect(v.operating_ratio).toBeCloseTo(170_136 / 200_000, 9);
    expect(v.active_trucks).toBe(2);
    expect(v.revenue_per_truck_week).toBeCloseTo(200_000 / (2 * 31 / 7), 6);
    expect(v.miles_per_truck_week).toBeCloseTo(685 / (2 * 31 / 7), 6);
    expect(v.detention_hours).toBe(3);
    expect(v.unbilled_detention).toBe(13_000);
    expect(v.on_time_pct).toBe(0.5);
    expect(v.loads_miles_estimated).toBe(2);
    expect(v.avg_length_of_haul).toBeCloseTo(661 / 3, 9);
  });

  it("computes round-trip margin from the reposition after delivery", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, {
      metrics: ["round_trip_margin", "round_trip_margin_per_mile", "round_trip_margin_per_day", "avg_next_empty_miles", "reposition_cost_per_load"],
      dimensions: ["lane"], dateRange: JAN,
    }));
    const by = new Map(r.rows.map((x) => [x.dims.lane, x.values]));
    // L1 (CHI>IND): 26,252 + 2,886 − 10,577 = 18,561 over 200 loaded + 4 empty-after miles and 1 + 1 days.
    expect(by.get("CHI>IND")!.round_trip_margin).toBe(18_561);
    expect(by.get("CHI>IND")!.round_trip_margin_per_mile).toBeCloseTo(18_561 / 204, 9);
    expect(by.get("CHI>IND")!.round_trip_margin_per_day).toBeCloseTo(18_561 / 2, 9);
    expect(by.get("CHI>IND")!.reposition_cost_per_load).toBe(10_577);
    // L2 (IND>CHI): 19,198 + 10,577 − 40,000 = −10,225.
    expect(by.get("IND>CHI")!.round_trip_margin).toBe(-10_225);
  });

  it("compares with the previous calendar month", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetric(tx, { metric: "revenue", dateRange: JAN, compareTo: "previous_period" }));
    expect(r).toEqual({ value: 200_000, previous: 65_000 });
    const m = await withOrg(ctx(), (tx) => queryMetric(tx, { metric: "margin_per_mile", dateRange: JAN, compareTo: "previous_period" }));
    expect(m.previous).toBeCloseTo(18_650 / 290, 6);
  });

  it("groups by lane, customer and truck with labels, and orders and filters", async () => {
    const lanes = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["net_margin"], dimensions: ["lane"], dateRange: JAN, orderBy: { metric: "net_margin" } }));
    expect(lanes.rows.map((r) => [r.dims.lane, r.values.net_margin])).toEqual([["CHI>IND", 26_252], ["IND>CHI", 19_198], ["CHI>DET", -15_586]]);

    const cust = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue"], dimensions: ["customer"], dateRange: JAN, orderBy: { metric: "revenue", dir: "asc" } }));
    expect(cust.rows.map((r) => [r.labels.customer, r.values.revenue])).toEqual([["Beta Shipper", 62_000], ["Acme Broker", 138_000]]);

    const t1 = await withOrg(ctx(), (tx) => queryMetric(tx, { metric: "total_miles", dateRange: JAN, filters: { truck: ids.t1! } }));
    expect(t1.value).toBe(404);
    const ann = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["loads"], dimensions: ["truck"], dateRange: JAN, filters: { dispatcher: ["Ann"] } }));
    expect(ann.rows.map((r) => r.labels.truck)).toEqual(["T1"]);
    const min2 = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue"], dimensions: ["customer"], dateRange: JAN, minLoads: 2 }));
    expect(min2.rows.map((r) => r.labels.customer)).toEqual(["Acme Broker"]);
  });

  it("buckets by week and month, with per-week metrics using each bucket's length", async () => {
    const m = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue", "revenue_per_truck_week"], dimensions: ["month"], dateRange: { from: "2025-12-01", to: "2026-01-31" } }));
    expect(m.rows.map((r) => [r.dims.month, r.values.revenue])).toEqual([["2025-12-01", 65_000], ["2026-01-01", 200_000]]);
    expect(m.rows[0]!.values.revenue_per_truck_week).toBeCloseTo(65_000 / (1 * 31 / 7), 6);
    const w = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["loads"], dimensions: ["week"], dateRange: JAN }));
    // Jan 6, Jan 7 and Sunday Jan 11 all fall in the ISO week starting Monday Jan 5.
    expect(w.rows.map((r) => [r.dims.week, r.values.loads])).toEqual([["2026-01-05", 3]]);
  });

  it("rejects unknown metrics, dimensions and filters", async () => {
    await expect(withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue; drop table loads"], dateRange: JAN }))).rejects.toThrow(/Unknown metric/);
    await expect(withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue"], dimensions: ["org_id"], dateRange: JAN }))).rejects.toThrow(/Unknown dimension/);
    await expect(withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue"], filters: { "1=1": "x" }, dateRange: JAN }))).rejects.toThrow(/Unknown dimension/);
  });

  it("binds filter values as parameters", async () => {
    const r = await withOrg(ctx(), (tx) => queryMetric(tx, { metric: "loads", dateRange: JAN, filters: { dispatcher: "Ann' or '1'='1" } }));
    expect(r.value).toBe(0);
  });

  it("never returns another organisation's numbers", async () => {
    // No rows: sums are null ("no data"), counts are zero.
    const r = await withOrg({ orgId: OTHER }, (tx) => queryMetrics(tx, { metrics: ["revenue", "loads"], dateRange: JAN }));
    expect(r.rows[0]!.values).toEqual({ revenue: null, loads: 0 });
    const cov = await withOrg({ orgId: OTHER }, (tx) => dataCoverage(tx));
    expect(cov).toEqual({ first: null, last: null, loads: 0 });
  });

  it("defines every metric with a description and a valid formula", async () => {
    const all = METRICS.map((m) => m.key);
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: all, dateRange: JAN }));
    for (const m of METRICS) {
      expect(m.description.length, m.key).toBeGreaterThan(5);
      expect(r.rows[0]!.values[m.key], m.key).not.toBeUndefined();
    }
  });
});
