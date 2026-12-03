/** Display formatting. Money arrives in cents everywhere. */
const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const n1 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

const bad = (v: unknown) => v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v));

export const fmtMoney = (cents: number | null | undefined) => (bad(cents) ? "—" : usd0.format(cents! / 100));
export const fmtMoney2 = (cents: number | null | undefined) => (bad(cents) ? "—" : usd2.format(cents! / 100));
export const fmtMoneyCompact = (cents: number | null | undefined) => (bad(cents) ? "—" : "$" + compact.format(cents! / 100));
/** Cents per mile shown as $/mi, e.g. 236.4 → "$2.36". */
export const fmtPerMile = (centsPerMile: number | null | undefined) => (bad(centsPerMile) ? "—" : usd2.format(centsPerMile! / 100));
export const fmtNum = (v: number | null | undefined) => (bad(v) ? "—" : n0.format(v!));
export const fmtNum1 = (v: number | null | undefined) => (bad(v) ? "—" : n1.format(v!));
export const fmtPct = (ratio: number | null | undefined, digits = 1) => (bad(ratio) ? "—" : `${(ratio! * 100).toFixed(digits)}%`);
export const fmtCompact = (v: number | null | undefined) => (bad(v) ? "—" : compact.format(v!));

export function fmtDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d.length === 10 ? d + "T12:00:00Z" : d) : d;
  return x.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}
export function fmtDateTime(d: Date | string | null | undefined) {
  if (!d) return "—";
  const x = typeof d === "string" ? new Date(d) : d;
  return x.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
export function fmtShortDate(d: string) {
  return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
export function fmtMonth(d: string) {
  return new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
}
