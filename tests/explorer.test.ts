/**
 * M3: Profitability Explorer and Lane Intelligence on the demo carrier (40 trucks, December 2025 to May 2026).
 *
 * "Done when" (PLAN.md section 11): planted stories 1, 2, 3 and 8 are visible to someone exploring without guidance,
 * which here means they show up as plain-language flags in the default views, and changing the cost model updates
 * margins everywhere.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appSql, withOrg } from "@/db/client";
import { systemSql } from "@/db/system";
import { explore } from "@/metrics/explorer";
import { getCostModel, saveCostModel } from "@/metrics/facts";
import { destinationValue, evaluateLoad, type EvaluatorContext } from "@/metrics/lanes";
import { queryMetrics } from "@/metrics/query";
import { generateDemo, type DemoDataset } from "@demo/generate";
import { seedDemo } from "@demo/seed";

let ds: DemoDataset;
let orgId: string;
const ctx = () => ({ orgId });
const range = { from: "2025-12-01", to: "2026-05-31" };

beforeAll(async () => {
  ds = generateDemo({ trucks: 40, months: 6, end: "2026-05-31" });
  // Same data and ids as demo.test.ts: re-seeding the same organisation replaces it.
  orgId = (await seedDemo(ds, { slug: "demo-test" })).orgId;
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("planted stories in the explorer", () => {
  it("story 1: the losing lane looks profitable per load but not once the trip after delivery is counted", async () => {
    const lane = `${ds.stories.losingLane.origin}>${ds.stories.losingLane.dest}`;
    const r = await withOrg(ctx(), (tx) => explore(tx, { dim: "lane", range }));
    const row = r.rows.find((x) => x.id === lane)!;
    expect(row).toBeDefined();
    // One of the busiest lanes, so it is on the first screen of the default sort.
    expect(r.rows.findIndex((x) => x.id === lane)).toBeLessThan(10);
    expect(row.values.margin_per_mile!).toBeGreaterThan(0);
    expect(row.values.round_trip_margin_per_mile!).toBeLessThan(row.values.margin_per_mile! - 30);
    expect(row.flags.some((f) => /trip after delivery/.test(f.text))).toBe(true);
  });

  it("story 2: the trap market is flagged on destination value, with trucks waiting far longer than the fleet", async () => {
    const r = await withOrg(ctx(), (tx) => destinationValue(tx, range));
    const trap = r.rows.find((x) => x.code === ds.stories.trapMarket)!;
    expect(trap.trap).toBe(true);
    expect(trap.extraCost).toBeGreaterThan(0);
    expect(trap.values.avg_days_to_next_load!).toBeGreaterThan(r.fleet.avg_days_to_next_load! * 1.5);
    expect(trap.reasons.join(" ")).toMatch(/wait/);
    // Flags are rare: a handful of markets at most, not most of them.
    expect(r.rows.filter((x) => x.trap).length).toBeLessThanOrEqual(3);
  });

  it("story 3: the biggest customer pays below other customers on the same lanes, and late", async () => {
    const r = await withOrg(ctx(), (tx) => explore(tx, { dim: "customer", range }));
    const row = r.rows.find((x) => x.id === ds.stories.slowBrokerId)!;
    expect(r.rows[0]!.id).toBe(ds.stories.slowBrokerId);
    expect(row.extras.rate_vs_lanes!).toBeLessThan(-0.05);
    expect(row.flags.some((f) => /less than your other customers/.test(f.text))).toBe(true);
    expect(row.flags.some((f) => /Pays in \d+ days on \d+-day terms/.test(f.text))).toBe(true);
    // Other large customers are not flagged for rate.
    const others = r.rows.slice(1, 6).filter((x) => x.flags.some((f) => /less than your other customers/.test(f.text)));
    expect(others.length).toBeLessThanOrEqual(1);
  });

  it("story 8: the dispatcher with high empty miles is flagged, and no other is", async () => {
    const r = await withOrg(ctx(), (tx) => explore(tx, { dim: "dispatcher", range }));
    const flagged = r.rows.filter((x) => x.flags.some((f) => /Empty miles/.test(f.text)));
    expect(flagged.map((x) => x.label)).toEqual([ds.stories.highDeadheadDispatcher]);
  });
});

describe("cost model", () => {
  it("a change updates margins in every view and they still add up to the fleet total", async () => {
    const views = async () => withOrg(ctx(), async (tx) => {
      const [lane, customer, truck, total] = await Promise.all([
        explore(tx, { dim: "lane", range, minLoads: 1 }),
        explore(tx, { dim: "customer", range, minLoads: 1 }),
        explore(tx, { dim: "truck", range, minLoads: 1 }),
        queryMetrics(tx, { metrics: ["net_margin", "round_trip_margin"], dateRange: range }),
      ]);
      const sum = (rows: { values: Record<string, number | null> }[], k: string) => rows.reduce((s, x) => s + (x.values[k] ?? 0), 0);
      return {
        total: total.rows[0]!.values.net_margin!, rt: total.rows[0]!.values.round_trip_margin!,
        lane: sum(lane.rows, "net_margin"), customer: sum(customer.rows, "net_margin"), truck: sum(truck.rows, "net_margin"),
        trucks: new Map(truck.rows.map((x) => [x.id, x.values.net_margin!])),
      };
    });
    const before = await views();
    for (const k of ["lane", "customer", "truck"] as const) expect(Math.abs(before[k] - before.total)).toBeLessThan(5);

    const model = await withOrg(ctx(), (tx) => getCostModel(tx, orgId));
    // $20 more fixed cost per truck-day.
    await withOrg(ctx(), (tx) => saveCostModel(tx, orgId, { ...model, overheadCentsPerDay: model.overheadCentsPerDay + 2000 }, "test"));
    const after = await views();
    expect(after.total).toBeLessThan(before.total);
    for (const k of ["lane", "customer", "truck"] as const) expect(Math.abs(after[k] - after.total)).toBeLessThan(5);
    // Every truck with loads carries some of the extra cost.
    for (const [id, m] of after.trucks) expect(m).toBeLessThan(before.trucks.get(id)!);
    // Round-trip margin moves with it (repositioning costs use the same fixed cost).
    expect(after.rt).toBeLessThan(before.rt);

    await withOrg(ctx(), (tx) => saveCostModel(tx, orgId, model, "test"));
    const restored = await views();
    expect(Math.abs(restored.total - before.total)).toBeLessThan(5);
  });
});

describe("load evaluator", () => {
  const base: EvaluatorContext = {
    window: { from: "2026-03-03", to: "2026-05-31" },
    variableCentsPerMile: 150,
    fixedCentsPerDay: 20_000,
    milesPerDay: 500,
    estimatedLoadedMiles: 1000,
    dest: { deliveries: 50, nextEmptyMiles: 100, nextDays: 1, costAfter: 35_000, fromFleet: false },
    lane: null,
    fleet: { round_trip_margin_per_day: 30_000 },
  };

  it("prices a load by hand", () => {
    const e = evaluateLoad({ origin: "CHI", dest: "ATL", rateCents: 300_000, emptyMiles: 50 }, base)!;
    // 1,000 loaded + 50 empty miles; 2.1 days at 500 mi/day.
    expect(e.loadedMiles).toBe(1000);
    expect(e.days).toBeCloseTo(2.1);
    expect(e.variableCost).toBe(157_500);
    expect(e.fixedCost).toBeCloseTo(42_000);
    expect(e.netMargin).toBeCloseTo(100_500);
    expect(e.marginPerMile).toBeCloseTo(100_500 / 1050);
    // Round trip: add back the 50 empty miles (7,500 + 2,000), subtract the destination's 35,000.
    expect(e.roundTripMargin).toBeCloseTo(75_000);
    expect(e.roundTripPerDay).toBeCloseTo(75_000 / 3);
    expect(e.roundTripPerMile).toBeCloseTo(75_000 / 1100);
    // $250/day against the fleet's $300: a $50 gap beyond the $45 band.
    expect(e.verdict).toBe("worse");
  });

  it("calls a load similar within the band and better above it", () => {
    expect(evaluateLoad({ origin: "CHI", dest: "ATL", rateCents: 320_000 }, base)!.verdict).toBe("similar");
    expect(evaluateLoad({ origin: "CHI", dest: "ATL", rateCents: 400_000 }, base)!.verdict).toBe("better");
  });

  it("a bad destination makes the same rate worse", () => {
    const trap = { ...base, dest: { ...base.dest, nextEmptyMiles: 600, nextDays: 3, costAfter: 150_000 } };
    const ok = evaluateLoad({ origin: "CHI", dest: "ATL", rateCents: 350_000 }, base)!;
    const bad = evaluateLoad({ origin: "CHI", dest: "MIA", rateCents: 350_000 }, trap)!;
    expect(bad.netMargin).toBe(ok.netMargin);
    expect(bad.roundTripPerDay).toBeLessThan(ok.roundTripPerDay);
    expect(bad.verdict).toBe("worse");
  });

  it("needs miles and a positive rate", () => {
    expect(evaluateLoad({ origin: "CHI", dest: "ATL", rateCents: 0 }, base)).toBeNull();
    expect(evaluateLoad({ origin: "CHI", dest: "ATL", rateCents: 100_000 }, { ...base, estimatedLoadedMiles: null })).toBeNull();
  });
});
