import type { Better, MetricUnit } from "@/metrics/definitions";
import { fmtMoney, fmtMoneyCompact, fmtNum, fmtNum1, fmtPct, fmtPerMile } from "./format";

export function fmtMetric(unit: MetricUnit, v: number | null | undefined, opts: { compact?: boolean } = {}) {
  switch (unit) {
    case "cents": return opts.compact ? fmtMoneyCompact(v) : fmtMoney(v);
    case "cents_per_mile": return fmtPerMile(v);
    case "cents_per_day": return fmtMoney(v);
    case "ratio": return fmtPct(v);
    case "days": case "hours": case "mpg": return fmtNum1(v);
    default: return fmtNum(v);
  }
}

export type Delta = { text: string; direction: "up" | "down" | "flat"; tone: "good" | "bad" | "neutral"; percent: number | null };

/** The change from `prev` to `cur`, in the metric's unit, and whether it is good news. */
export function fmtDelta(unit: MetricUnit, better: Better, cur: number | null | undefined, prev: number | null | undefined): Delta | null {
  if (cur == null || prev == null) return null;
  const diff = cur - prev;
  const percent = prev !== 0 ? diff / Math.abs(prev) : null;
  const sign = diff > 0 ? "+" : diff < 0 ? "−" : "";
  const abs = Math.abs(diff);
  let text: string;
  if (unit === "ratio") text = `${sign}${(abs * 100).toFixed(1)} pts`;
  else if (unit === "cents_per_mile") text = `${sign}${fmtPerMile(abs)}/mi`;
  else if (unit === "mpg") text = `${sign}${abs.toFixed(2)}`;
  else {
    const base = fmtMetric(unit, abs);
    text = percent !== null && Math.abs(percent) < 10 ? `${sign}${base} (${sign}${(Math.abs(percent) * 100).toFixed(1)}%)` : `${sign}${base}`;
  }
  const negligible = unit === "ratio" ? abs < 0.0005 : percent !== null ? Math.abs(percent) < 0.005 : abs === 0;
  const direction = negligible ? "flat" : diff > 0 ? "up" : "down";
  const tone = negligible || !better ? "neutral" : (diff > 0) === (better === "higher") ? "good" : "bad";
  return { text: negligible ? "No change" : text, direction, tone, percent };
}
