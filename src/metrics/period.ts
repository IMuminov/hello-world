/**
 * Reporting periods (PLAN.md 5.2): week, month, quarter or custom, each compared with the period before.
 *
 * Periods are whole calendar periods anchored to the last day the organisation has data for ("as of"), so the
 * default view is never a half-finished month compared with a full one. Dates are ISO strings (YYYY-MM-DD),
 * ranges are inclusive, and arithmetic is done in UTC on calendar dates (no time zones involved).
 */

export type PeriodKind = "week" | "month" | "quarter" | "custom";
export type DateRange = { from: string; to: string };
export type Period = { kind: PeriodKind; range: DateRange; previous: DateRange; label: string; previousLabel: string };

const DAY = 86_400_000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
export const toIso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toIso(toMs(iso) + n * DAY);
export const daysInRange = (r: DateRange) => Math.round((toMs(r.to) - toMs(r.from)) / DAY) + 1;
const isIso = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toMs(s));

function weekOf(iso: string): DateRange {
  const d = new Date(toMs(iso));
  const monday = addDays(iso, -((d.getUTCDay() + 6) % 7));
  return { from: monday, to: addDays(monday, 6) };
}
function monthOf(iso: string): DateRange {
  const d = new Date(toMs(iso));
  const from = toIso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const to = toIso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { from, to };
}
function quarterOf(iso: string): DateRange {
  const d = new Date(toMs(iso));
  const q = Math.floor(d.getUTCMonth() / 3);
  return { from: toIso(Date.UTC(d.getUTCFullYear(), q * 3, 1)), to: toIso(Date.UTC(d.getUTCFullYear(), q * 3 + 3, 0)) };
}
const periodOf = (kind: Exclude<PeriodKind, "custom">, iso: string) => (kind === "week" ? weekOf(iso) : kind === "month" ? monthOf(iso) : quarterOf(iso));

/** The latest complete period of this kind on or before `asOf`. */
export function latestComplete(kind: Exclude<PeriodKind, "custom">, asOf: string): DateRange {
  const p = periodOf(kind, asOf);
  return p.to <= asOf ? p : periodOf(kind, addDays(p.from, -1));
}

export function previousRange(kind: PeriodKind, r: DateRange): DateRange {
  if (kind === "custom") {
    const n = daysInRange(r);
    return { from: addDays(r.from, -n), to: addDays(r.from, -1) };
  }
  return periodOf(kind, addDays(r.from, -1));
}

export function nextRange(kind: PeriodKind, r: DateRange): DateRange {
  if (kind === "custom") {
    const n = daysInRange(r);
    return { from: addDays(r.to, 1), to: addDays(r.to, n) };
  }
  return periodOf(kind, addDays(r.to, 1));
}

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(toMs(iso) + 12 * 3_600_000).toLocaleDateString("en-US", { timeZone: "UTC", ...opts });

export function rangeLabel(kind: PeriodKind, r: DateRange) {
  if (kind === "month") return fmt(r.from, { month: "long", year: "numeric" });
  if (kind === "quarter") return `Q${Math.floor(new Date(toMs(r.from)).getUTCMonth() / 3) + 1} ${r.from.slice(0, 4)}`;
  const sameYear = r.from.slice(0, 4) === r.to.slice(0, 4);
  return `${fmt(r.from, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) })} – ${fmt(r.to, { month: "short", day: "numeric", year: "numeric" })}`;
}

export type PeriodInput = { period?: string | null; from?: string | null; to?: string | null; end?: string | null };

/**
 * Resolve URL parameters into a period. `period` is week | month | quarter | custom (default month);
 * `end` picks the period containing that date; `from`/`to` give a custom range.
 */
export function resolvePeriod(input: PeriodInput, asOf: string): Period {
  let kind: PeriodKind = input.period === "week" || input.period === "quarter" || input.period === "custom" ? input.period : "month";
  let range: DateRange;
  if (kind === "custom" || (isIso(input.from) && isIso(input.to) && !input.period)) {
    if (isIso(input.from) && isIso(input.to) && input.from <= input.to) {
      kind = "custom";
      range = { from: input.from, to: input.to };
    } else {
      kind = "month";
      range = latestComplete("month", asOf);
    }
  } else if (isIso(input.end)) {
    range = periodOf(kind as Exclude<PeriodKind, "custom">, input.end);
  } else {
    range = latestComplete(kind as Exclude<PeriodKind, "custom">, asOf);
  }
  const previous = previousRange(kind, range);
  return { kind, range, previous, label: rangeLabel(kind, range), previousLabel: rangeLabel(kind, previous) };
}

/** Search parameters that select a period (for links). */
export function periodParams(kind: PeriodKind, r: DateRange): Record<string, string> {
  return kind === "custom" ? { period: "custom", from: r.from, to: r.to } : { period: kind, end: r.to };
}
