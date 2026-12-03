/**
 * queryMetrics: the one way to read KPIs (PLAN.md 8.4). Dashboards, detectors and the copilot all call it, so
 * the same question always gets the same number.
 *
 * Runs inside withOrg(): row-level security limits it to the current organisation, and the query also filters
 * on that organisation explicitly so it can use the fact table's indexes. Metric, dimension and filter names are
 * checked against the definitions; filter values are always bound as parameters.
 */
import { sql, type SQL } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { getDimension, getMetric, type MetricDef } from "./definitions";
import { addDays, daysInRange, type DateRange } from "./period";

export type FilterValue = string | null | (string | null)[];
export type Filters = Record<string, FilterValue | undefined>;

export type MetricQuery = {
  metrics: string[];
  /** Group by these dimensions (see DIMENSIONS). Time dimensions bucket the delivery date. */
  dimensions?: string[];
  filters?: Filters;
  /** Inclusive range of delivery dates. */
  dateRange: DateRange;
  /** Also compute every metric for another range: the period before, the same period a year earlier, or a given range. */
  compareTo?: "previous_period" | "previous_year" | DateRange;
  orderBy?: { metric: string; dir?: "asc" | "desc"; by?: "value" | "change" };
  limit?: number;
  /** Drop groups with fewer loads than this (never rank a lane on three loads). */
  minLoads?: number;
};

export type MetricValues = Record<string, number | null>;
export type MetricRow = {
  /** Dimension values (ids, codes or ISO dates), keyed by dimension. */
  dims: Record<string, string | null>;
  /** Readable labels where the dimension has one (truck unit number, customer name, market name). */
  labels: Record<string, string | null>;
  values: MetricValues;
  previous?: MetricValues;
};
export type MetricResult = { metrics: MetricDef[]; dimensions: string[]; range: DateRange; compareRange?: DateRange; rows: MetricRow[] };

const ORG = sql.raw("nullif(current_setting('app.org_id', true), '')::uuid");

function baseKeysFor(keys: string[]) {
  const out = new Set<string>();
  for (const k of keys) {
    const m = getMetric(k);
    if (m.kind === "base") out.add(m.key);
    else for (const d of m.deps) out.add(getMetric(d).key);
  }
  return [...out];
}

/** SQL conditions over fact_load `f` for dimension filters (shared with lists, so drill-through matches the KPIs). */
export function filterSql(filters: Filters | undefined): SQL[] {
  const parts: SQL[] = [];
  for (const [key, raw] of Object.entries(filters ?? {})) {
    if (raw === undefined) continue;
    const dim = getDimension(key);
    if (dim.time) throw new Error(`Filter by date with dateRange, not "${key}"`);
    const values = Array.isArray(raw) ? raw : [raw];
    const nonNull = values.filter((v): v is string => v !== null);
    const hasNull = values.length !== nonNull.length;
    const expr = sql.raw(`(${dim.sql})::text`);
    const ors: SQL[] = [];
    if (nonNull.length) ors.push(sql`${expr} in (${sql.join(nonNull.map((v) => sql`${v}`), sql`, `)})`);
    if (hasNull) ors.push(sql`${expr} is null`);
    if (ors.length) parts.push(sql`(${sql.join(ors, sql` or `)})`);
    else parts.push(sql`false`);
  }
  return parts;
}

type RawRow = Record<string, unknown>;

async function runAggregate(tx: Tx, q: MetricQuery, range: DateRange, baseKeys: string[]) {
  const dims = (q.dimensions ?? []).map(getDimension);
  const selects: SQL[] = [];
  const joins = new Set<string>();
  dims.forEach((d, i) => {
    selects.push(sql.raw(`(${d.sql})::text as "d${i}"`));
    if (d.labelSql) {
      selects.push(sql.raw(`min(${d.labelSql})::text as "l${i}"`));
      joins.add(d.join!);
    }
  });
  for (const k of baseKeys) {
    const m = getMetric(k);
    if (m.kind !== "base") continue;
    selects.push(sql.raw(`(${m.sql})::float8 as "m_${m.key}"`));
  }
  const where = [
    sql`f.org_id = ${ORG}`,
    sql`f.delivery_date between ${range.from}::date and ${range.to}::date`,
    ...filterSql(q.filters),
  ];
  // Group by the expressions, not positions: label columns sit between dimensions in the select list.
  const groupBy = dims.length ? sql.raw(`group by ${dims.map((d) => `(${d.sql})`).join(", ")}`) : sql``;
  const query = sql`select ${sql.join(selects, sql`, `)} from fact_load f ${sql.raw([...joins].join(" "))} where ${sql.join(where, sql` and `)} ${groupBy}`;
  const rows = (await tx.execute(query)) as unknown as RawRow[];
  return rows;
}

function bucketDays(dimKey: string, value: string | null, range: DateRange): number {
  if (!value) return daysInRange(range);
  const d = getDimension(dimKey);
  let end = value;
  if (d.time === "week") end = addDays(value, 6);
  else if (d.time === "month") {
    const x = new Date(`${value}T00:00:00Z`);
    end = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  } else if (d.time === "quarter") {
    const x = new Date(`${value}T00:00:00Z`);
    end = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 3, 0)).toISOString().slice(0, 10);
  }
  const from = value > range.from ? value : range.from;
  const to = end < range.to ? end : range.to;
  return Math.max(1, daysInRange({ from, to }));
}

function toRows(raw: RawRow[], q: MetricQuery, range: DateRange, baseKeys: string[]): MetricRow[] {
  const dimKeys = q.dimensions ?? [];
  return raw.map((r) => {
    const dims: Record<string, string | null> = {};
    const labels: Record<string, string | null> = {};
    dimKeys.forEach((k, i) => {
      dims[k] = (r[`d${i}`] as string | null) ?? null;
      if (`l${i}` in r) labels[k] = (r[`l${i}`] as string | null) ?? null;
    });
    const base: MetricValues = {};
    for (const k of baseKeys) {
      const v = r[`m_${k}`];
      base[k] = v === null || v === undefined ? null : Number(v);
    }
    // The length of the period this row covers (for per-week metrics).
    const timeDim = dimKeys.find((k) => getDimension(k).time);
    const days = timeDim ? bucketDays(timeDim, dims[timeDim] ?? null, range) : daysInRange(range);
    const values: MetricValues = {};
    for (const key of q.metrics) {
      const m = getMetric(key);
      values[key] = m.kind === "base" ? (base[key] ?? null) : m.compute(base, { days });
    }
    if (q.minLoads) values.__loads = base.loads ?? 0;
    return { dims, labels, values };
  });
}

export function compareRangeFor(range: DateRange, compareTo: MetricQuery["compareTo"]): DateRange | undefined {
  if (!compareTo) return undefined;
  if (typeof compareTo === "object") return compareTo;
  if (compareTo === "previous_year") {
    const shift = (iso: string) => `${Number(iso.slice(0, 4)) - 1}${iso.slice(4)}`.replace(/-02-29$/, "-02-28");
    return { from: shift(range.from), to: shift(range.to) };
  }
  const n = daysInRange(range);
  // A whole calendar month or quarter compares with the previous calendar month or quarter.
  const f = new Date(`${range.from}T00:00:00Z`), t = new Date(`${range.to}T00:00:00Z`);
  const lastOfMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate() === t.getUTCDate();
  if (f.getUTCDate() === 1 && lastOfMonth) {
    const months = (t.getUTCFullYear() - f.getUTCFullYear()) * 12 + t.getUTCMonth() - f.getUTCMonth() + 1;
    const from = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() - months, 1)).toISOString().slice(0, 10);
    return { from, to: addDays(range.from, -1) };
  }
  return { from: addDays(range.from, -n), to: addDays(range.from, -1) };
}

export async function queryMetrics(tx: Tx, q: MetricQuery): Promise<MetricResult> {
  if (!q.metrics.length) throw new Error("queryMetrics needs at least one metric");
  const metricDefs = q.metrics.map(getMetric);
  const dimKeys = q.dimensions ?? [];
  dimKeys.forEach(getDimension);
  const wanted = q.minLoads ? [...q.metrics, "loads"] : q.metrics;
  if (q.orderBy) getMetric(q.orderBy.metric);
  const baseKeys = baseKeysFor(q.orderBy ? [...wanted, q.orderBy.metric] : wanted);

  const qq: MetricQuery = q.orderBy && !q.metrics.includes(q.orderBy.metric) ? { ...q, metrics: [...q.metrics, q.orderBy.metric] } : q;
  let rows = toRows(await runAggregate(tx, qq, q.dateRange, baseKeys), qq, q.dateRange, baseKeys);

  const compareRange = compareRangeFor(q.dateRange, q.compareTo);
  if (compareRange) {
    if (dimKeys.some((k) => getDimension(k).time)) throw new Error("compareTo cannot be combined with a time dimension");
    const prev = toRows(await runAggregate(tx, qq, compareRange, baseKeys), qq, compareRange, baseKeys);
    const key = (r: MetricRow) => dimKeys.map((k) => r.dims[k] ?? "\u0000").join("\u0001");
    const byKey = new Map(prev.map((r) => [key(r), r]));
    const empty: MetricValues = Object.fromEntries(qq.metrics.map((k) => [k, null]));
    rows = rows.map((r) => ({ ...r, previous: byKey.get(key(r))?.values ?? empty }));
  }

  if (q.minLoads) rows = rows.filter((r) => (r.values.__loads ?? 0) >= q.minLoads!);
  for (const r of rows) delete r.values.__loads;

  const timeDim = dimKeys.find((k) => getDimension(k).time);
  if (q.orderBy) {
    const { metric, dir = "desc", by = "value" } = q.orderBy;
    const val = (r: MetricRow) => {
      const v = r.values[metric] ?? null;
      if (by === "value") return v;
      const p = r.previous?.[metric] ?? null;
      return v === null && p === null ? null : (v ?? 0) - (p ?? 0);
    };
    rows.sort((a, b) => {
      const x = val(a), y = val(b);
      if (x === null) return 1;
      if (y === null) return -1;
      return dir === "asc" ? x - y : y - x;
    });
  } else if (timeDim) {
    rows.sort((a, b) => String(a.dims[timeDim]).localeCompare(String(b.dims[timeDim])));
  }
  if (q.limit) rows = rows.slice(0, q.limit);
  if (qq !== q) for (const r of rows) {
    delete r.values[q.orderBy!.metric];
    if (r.previous) delete r.previous[q.orderBy!.metric];
  }

  return { metrics: metricDefs, dimensions: dimKeys, range: q.dateRange, compareRange, rows };
}

/** Convenience: one metric, no dimensions. */
export async function queryMetric(tx: Tx, q: Omit<MetricQuery, "metrics" | "dimensions"> & { metric: string }) {
  const r = await queryMetrics(tx, { ...q, metrics: [q.metric] });
  const row = r.rows[0];
  return { value: row?.values[q.metric] ?? null, previous: row?.previous?.[q.metric] ?? null };
}

/** First and last delivery dates the organisation has facts for. */
export async function dataCoverage(tx: Tx): Promise<{ first: string | null; last: string | null; loads: number }> {
  const rows = (await tx.execute(sql`select min(delivery_date)::text as first, max(delivery_date)::text as last, count(*)::int as loads from fact_load f where f.org_id = ${ORG}`)) as unknown as { first: string | null; last: string | null; loads: number }[];
  const r = rows[0];
  return { first: r?.first ?? null, last: r?.last ?? null, loads: Number(r?.loads ?? 0) };
}
