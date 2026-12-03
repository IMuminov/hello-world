import type { DateRange } from "@/metrics/period";

/** Organisation-relative link to a page, showing the given date range. */
export function pageLink(path: string, r: DateRange, extra: Record<string, string> = {}) {
  const qs = new URLSearchParams({ period: "custom", from: r.from, to: r.to, ...extra });
  return `${path}?${qs}`;
}
