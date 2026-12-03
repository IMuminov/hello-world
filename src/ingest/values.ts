/**
 * Parsing of individual cell values from customer exports (PLAN.md 8.2, step 1): numbers and money written in
 * many styles, dates in US, day-first or ISO order, local times converted to UTC in the organisation's time zone.
 * Pure functions, no I/O, so they are unit-tested directly (tests/ingest-values.test.ts).
 */

export type DateOrder = "MDY" | "DMY" | "YMD";

/** "1,234.50", "$1,234.50", "(12.00)", "12-", "557 mi" → number; "" → null; garbage → NaN. */
export function parseNumber(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (s === "" || s === "-" || s === "—" || /^n\/?a$/i.test(s) || /^null$/i.test(s)) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith("-")) { neg = true; s = s.slice(0, -1); }
  s = s.replace(/^(usd|us\$)\s*/i, "").replace(/\s*(usd|mi|miles|gal|gals|gallons)\.?$/i, "").replace(/[$,\s]/g, "");
  if (s.startsWith("-")) { neg = !neg; s = s.slice(1); }
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return Number.NaN;
  const n = Number(s);
  return neg ? -n : n;
}

/** Dollars as written in an export → integer cents. */
export function parseMoneyCents(raw: string | null | undefined): number | null {
  const n = parseNumber(raw);
  if (n === null || Number.isNaN(n)) return n;
  return Math.round(n * 100);
}

const DATE_RE = /^(\d{1,4})[/.-](\d{1,2})[/.-](\d{1,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*([ap]\.?m\.?)?)?\s*(z|[+-]\d{2}:?\d{2})?$/i;
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
/** "Jan 5, 2026 14:30", "5 Jan 2026", "05-Jan-26 2:30 PM" */
const NAMED_RE = /^(?:(\d{1,2})[ -])?([a-z]{3,9})\.?[ -](\d{1,2})?,?[ -]?(\d{2,4})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?)?$/i;

/** Decide the order of day and month from a column's sample values. US order unless a value proves otherwise. */
export function detectDateOrder(samples: string[]): DateOrder {
  let mdy = 0, dmy = 0, ymd = 0;
  for (const raw of samples) {
    const m = DATE_RE.exec(String(raw ?? "").trim());
    if (!m) continue;
    if (m[1]!.length === 4) { ymd++; continue; }
    const a = Number(m[1]), b = Number(m[2]);
    if (a > 12 && b <= 12) dmy++;
    else if (b > 12 && a <= 12) mdy++;
  }
  if (ymd > 0 && ymd >= mdy + dmy) return "YMD";
  return dmy > mdy ? "DMY" : "MDY";
}

type Wall = { y: number; mo: number; d: number; h: number; mi: number; s: number; offsetMin: number | null; hasTime: boolean };

function fullYear(y: number) {
  return y < 100 ? (y >= 70 ? 1900 + y : 2000 + y) : y;
}

function to24(h: number, ampm: string | undefined) {
  if (!ampm) return h;
  const pm = ampm.toLowerCase().startsWith("p");
  if (h === 12) return pm ? 12 : 0;
  return pm ? h + 12 : h;
}

function parseWall(raw: string, order: DateOrder): Wall | null {
  const s = raw.trim();
  if (!s) return null;
  // Excel serial date (days since 1899-12-30), when a spreadsheet cell arrives as a plain number.
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const v = Number(s);
    if (v > 20000 && v < 80000) {
      const ms = Math.round((v - 25569) * 86_400_000 / 60_000) * 60_000;
      const d = new Date(ms);
      return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: 0, offsetMin: null, hasTime: v % 1 !== 0 };
    }
  }
  let m = DATE_RE.exec(s);
  if (m) {
    let y: number, mo: number, d: number;
    const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
    if (m[1]!.length === 4) { y = a; mo = b; d = c; }
    else if (order === "DMY") { d = a; mo = b; y = fullYear(c); }
    else { mo = a; d = b; y = fullYear(c); }
    let offsetMin: number | null = null;
    if (m[8]) {
      if (m[8].toLowerCase() === "z") offsetMin = 0;
      else {
        const sign = m[8][0] === "-" ? -1 : 1;
        const digits = m[8].slice(1).replace(":", "");
        offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
      }
    }
    return { y, mo, d, h: m[4] ? to24(Number(m[4]), m[7]) : 0, mi: m[5] ? Number(m[5]) : 0, s: m[6] ? Number(m[6]) : 0, offsetMin, hasTime: Boolean(m[4]) };
  }
  m = NAMED_RE.exec(s);
  if (m) {
    const mo = MONTHS[m[2]!.toLowerCase().slice(0, m[2]!.toLowerCase().startsWith("sept") ? 4 : 3)];
    const d = Number(m[1] ?? m[3]);
    if (!mo || !d) return null;
    return { y: fullYear(Number(m[4])), mo, d, h: m[5] ? to24(Number(m[5]), m[8]) : 0, mi: m[6] ? Number(m[6]) : 0, s: m[7] ? Number(m[7]) : 0, offsetMin: null, hasTime: Boolean(m[5]) };
  }
  return null;
}

function validWall(w: Wall) {
  if (w.mo < 1 || w.mo > 12 || w.d < 1 || w.h > 23 || w.mi > 59 || w.s > 59) return false;
  const dim = new Date(Date.UTC(w.y, w.mo, 0)).getUTCDate();
  return w.d <= dim && w.y >= 1990 && w.y <= 2100;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();
/** Offset of `tz` from UTC at instant `ms`, in milliseconds. */
export function tzOffsetMs(ms: number, tz: string): number {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    dtfCache.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  const asUtc = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour! % 24, p.minute!, p.second!);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

/** Wall-clock time in `tz` → UTC instant. In the repeated autumn hour the first (daylight) occurrence is used. */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = guess - tzOffsetMs(guess, tz);
  const o2 = tzOffsetMs(t, tz);
  t = guess - o2;
  // Ambiguous hour: prefer the earlier instant if it maps to the same wall time.
  const earlier = t - 3_600_000;
  if (earlier + tzOffsetMs(earlier, tz) === guess) t = earlier;
  return new Date(t);
}

/** A date-time cell → UTC instant. Times without an offset are the organisation's local time. */
export function parseDateTime(raw: string | null | undefined, order: DateOrder, tz: string): Date | null | "invalid" {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const w = parseWall(String(raw), order);
  if (!w || !validWall(w)) return "invalid";
  if (w.offsetMin !== null) return new Date(Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - w.offsetMin * 60_000);
  // A date without a time is taken as noon local time, so it stays on the same calendar day in every report.
  return w.hasTime ? zonedToUtc(w.y, w.mo, w.d, w.h, w.mi, w.s, tz) : zonedToUtc(w.y, w.mo, w.d, 12, 0, 0, tz);
}

/** A date cell → "YYYY-MM-DD". */
export function parseDateOnly(raw: string | null | undefined, order: DateOrder): string | null | "invalid" {
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const w = parseWall(String(raw), order);
  if (!w || !validWall(w)) return "invalid";
  return `${w.y}-${String(w.mo).padStart(2, "0")}-${String(w.d).padStart(2, "0")}`;
}

/** Unit numbers as different systems write them: "TRK0214", "Unit 214", "#214", "214" → "214". */
export function normalizeUnit(raw: string | null | undefined): string {
  let s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  s = s.replace(/^(TRUCK|TRACTOR|UNIT|TRK|TRL|TR|UN|T|U)(?=\d)/, "");
  s = s.replace(/^0+(?=\d)/, "");
  return s;
}

/** Customer and driver names for matching: case, punctuation and legal suffixes ignored. */
export function normalizeName(raw: string | null | undefined): string {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|l l c|ltd|co|corp|corporation|company|incorporated|lp|llp)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeState(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim().toUpperCase();
  if (!s) return null;
  return STATE_NAMES[s] ?? (s.length === 2 ? s : s);
}

export function normalizeZip(raw: string | null | undefined): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const digits = s.replace(/[^0-9]/g, "");
  // Spreadsheets drop leading zeros: 7114 → 07114.
  if (digits.length >= 3 && digits.length <= 5 && /^\d+$/.test(s)) return digits.padStart(5, "0");
  if (digits.length === 9) return digits.slice(0, 5);
  return s.toUpperCase();
}

const STATE_NAMES: Record<string, string> = Object.fromEntries(
  [
    ["ALABAMA", "AL"], ["ALASKA", "AK"], ["ARIZONA", "AZ"], ["ARKANSAS", "AR"], ["CALIFORNIA", "CA"], ["COLORADO", "CO"], ["CONNECTICUT", "CT"],
    ["DELAWARE", "DE"], ["DISTRICT OF COLUMBIA", "DC"], ["FLORIDA", "FL"], ["GEORGIA", "GA"], ["HAWAII", "HI"], ["IDAHO", "ID"], ["ILLINOIS", "IL"],
    ["INDIANA", "IN"], ["IOWA", "IA"], ["KANSAS", "KS"], ["KENTUCKY", "KY"], ["LOUISIANA", "LA"], ["MAINE", "ME"], ["MARYLAND", "MD"],
    ["MASSACHUSETTS", "MA"], ["MICHIGAN", "MI"], ["MINNESOTA", "MN"], ["MISSISSIPPI", "MS"], ["MISSOURI", "MO"], ["MONTANA", "MT"], ["NEBRASKA", "NE"],
    ["NEVADA", "NV"], ["NEW HAMPSHIRE", "NH"], ["NEW JERSEY", "NJ"], ["NEW MEXICO", "NM"], ["NEW YORK", "NY"], ["NORTH CAROLINA", "NC"],
    ["NORTH DAKOTA", "ND"], ["OHIO", "OH"], ["OKLAHOMA", "OK"], ["OREGON", "OR"], ["PENNSYLVANIA", "PA"], ["RHODE ISLAND", "RI"],
    ["SOUTH CAROLINA", "SC"], ["SOUTH DAKOTA", "SD"], ["TENNESSEE", "TN"], ["TEXAS", "TX"], ["UTAH", "UT"], ["VERMONT", "VT"], ["VIRGINIA", "VA"],
    ["WASHINGTON", "WA"], ["WEST VIRGINIA", "WV"], ["WISCONSIN", "WI"], ["WYOMING", "WY"],
  ],
);
