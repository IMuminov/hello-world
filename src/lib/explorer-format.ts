import { getMetric } from "@/metrics/definitions";
import type { ExplorerRow, ExtraKey } from "@/metrics/explorer";
import { fmtMetric } from "./metric-format";

/** A table cell: the metric in its unit, or an extra column. Signed values get a real minus sign. */
export function fmtCell(key: string, row: Pick<ExplorerRow, "values" | "extras">): string {
  if (key === "rate_vs_lanes") {
    const v = row.extras.rate_vs_lanes;
    return v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${(Math.abs(v) * 100).toFixed(1)}%`;
  }
  if (key === "days_to_pay") {
    const v = row.extras.days_to_pay;
    return v == null ? "—" : `${Math.round(v)}`;
  }
  const m = getMetric(key);
  const v = row.values[key];
  if (v != null && v < 0 && (m.unit === "cents" || m.unit === "cents_per_mile" || m.unit === "cents_per_day")) return `−${fmtMetric(m.unit, -v)}`;
  return fmtMetric(m.unit, v);
}

/** Raw value for CSV: dollars for money, percent for ratios. */
export function csvCell(key: string, row: Pick<ExplorerRow, "values" | "extras">): string | number {
  if (key in row.extras) {
    const v = row.extras[key as ExtraKey];
    if (v == null) return "";
    return key === "rate_vs_lanes" ? Number((v * 100).toFixed(2)) : Number(v.toFixed(1));
  }
  const m = getMetric(key);
  const v = row.values[key];
  if (v == null) return "";
  if (m.unit === "cents" || m.unit === "cents_per_day") return Number((v / 100).toFixed(2));
  if (m.unit === "cents_per_mile") return Number((v / 100).toFixed(3));
  if (m.unit === "ratio") return Number((v * 100).toFixed(2));
  return Number(v.toFixed(2));
}

/** Column heading for CSV, with the unit. */
export function csvHeading(key: string, label: string) {
  if (key === "rate_vs_lanes") return `${label} (%)`;
  if (key === "days_to_pay") return label;
  const u = getMetric(key).unit;
  return u === "cents" || u === "cents_per_day" ? `${label} ($)` : u === "cents_per_mile" ? `${label} ($/mi)` : u === "ratio" ? `${label} (%)` : label;
}

/** Whether a negative value should read as a loss. */
export function isLoss(key: string, row: Pick<ExplorerRow, "values">) {
  const v = row.values[key];
  return v != null && v < 0 && /margin/.test(key);
}
