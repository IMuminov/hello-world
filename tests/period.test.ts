import { describe, expect, it } from "vitest";
import { compareRangeFor } from "@/metrics/query";
import { latestComplete, nextRange, previousRange, rangeLabel, resolvePeriod } from "@/metrics/period";

describe("periods", () => {
  it("defaults to the latest complete month", () => {
    expect(resolvePeriod({}, "2026-11-30")).toMatchObject({ kind: "month", range: { from: "2026-11-01", to: "2026-11-30" }, previous: { from: "2026-10-01", to: "2026-10-31" }, label: "November 2026", previousLabel: "October 2026" });
    expect(resolvePeriod({}, "2026-11-17").range).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("resolves weeks (Monday to Sunday) and quarters", () => {
    expect(latestComplete("week", "2026-11-29")).toEqual({ from: "2026-11-23", to: "2026-11-29" }); // a Sunday
    expect(latestComplete("week", "2026-11-30")).toEqual({ from: "2026-11-23", to: "2026-11-29" }); // a Monday
    expect(latestComplete("quarter", "2026-11-30")).toEqual({ from: "2026-07-01", to: "2026-09-30" });
    expect(latestComplete("quarter", "2026-12-31")).toEqual({ from: "2026-10-01", to: "2026-12-31" });
    expect(rangeLabel("quarter", { from: "2026-07-01", to: "2026-09-30" })).toBe("Q3 2026");
    expect(rangeLabel("week", { from: "2026-11-23", to: "2026-11-29" })).toBe("Nov 23 – Nov 29, 2026");
  });

  it("selects the period containing `end`, and custom ranges", () => {
    expect(resolvePeriod({ period: "month", end: "2026-03-31" }, "2026-11-30").range).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(resolvePeriod({ period: "custom", from: "2026-11-01", to: "2026-11-10" }, "2026-11-30")).toMatchObject({ kind: "custom", previous: { from: "2026-10-22", to: "2026-10-31" } });
    // Invalid custom input falls back to the default month.
    expect(resolvePeriod({ period: "custom", from: "2026-11-10", to: "2026-11-01" }, "2026-11-30").kind).toBe("month");
    expect(resolvePeriod({ period: "custom", from: "nonsense", to: "2026-11-01" }, "2026-11-30").kind).toBe("month");
  });

  it("moves between periods across year boundaries", () => {
    expect(previousRange("month", { from: "2026-01-01", to: "2026-01-31" })).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(nextRange("quarter", { from: "2025-10-01", to: "2025-12-31" })).toEqual({ from: "2026-01-01", to: "2026-03-31" });
    expect(previousRange("month", { from: "2026-03-01", to: "2026-03-31" })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("compares a calendar month with the previous calendar month in queryMetrics", () => {
    expect(compareRangeFor({ from: "2026-03-01", to: "2026-03-31" }, "previous_period")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(compareRangeFor({ from: "2026-07-01", to: "2026-09-30" }, "previous_period")).toEqual({ from: "2026-04-01", to: "2026-06-30" });
    expect(compareRangeFor({ from: "2026-11-23", to: "2026-11-29" }, "previous_period")).toEqual({ from: "2026-11-16", to: "2026-11-22" });
    expect(compareRangeFor({ from: "2024-02-29", to: "2024-03-31" }, "previous_year")).toEqual({ from: "2023-02-28", to: "2023-03-31" });
  });
});
