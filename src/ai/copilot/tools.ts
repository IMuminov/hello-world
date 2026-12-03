/**
 * Copilot tools (PLAN.md 10.2): the only way the model reads data. Every tool goes through the metrics layer or a
 * fixed query, so the model can ask only for metrics, dimensions and filters that exist, and its numbers match the
 * dashboards.
 *
 * Tenancy: no tool takes an organisation. The server runs each call inside withOrg() for the signed-in user's
 * organisation (ToolContext.run), so row-level security applies to everything a tool reads. Inputs are strict:
 * unknown fields (an `org_id`, say) are rejected, and every value reaches SQL as a bound parameter.
 *
 * Imported data is untrusted: names that come back from tools are data, and the system prompt says so.
 */
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "@/db/client";
import { insights } from "@/db/schema";
import { CATEGORY_LABEL, activeWhere, impactText } from "@/insights/display";
import { fmtDate } from "@/lib/format";
import { fmtDelta, fmtMetric } from "@/lib/metric-format";
import { can, type Role } from "@/lib/permissions";
import { DIMENSIONS, METRICS, getDimension, getMetric, laneLabel } from "@/metrics/definitions";
import { EXPLORER, entityInfo, laneNames, marketNames, type ExplorerDim } from "@/metrics/explorer";
import { addDays, latestComplete, rangeLabel, type DateRange } from "@/metrics/period";
import { queryMetrics, type Filters } from "@/metrics/query";
import type { BlockCell, BlockColumn, ResultBlock } from "./blocks";

export type ToolContext = {
  slug: string;
  role: Role;
  /** First and last delivery dates with data. */
  coverage: { first: string; last: string };
  /** Runs a function inside withOrg() for the user's organisation. The model never supplies the organisation. */
  run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  /** Numbers result blocks r1, r2, ... within one answer. */
  nextBlockId: () => string;
};

export type ToolOutput = {
  /** What the model sees (JSON text). */
  content: string;
  /** For the stored trace. */
  summary: string;
  block?: ResultBlock;
  unanswerable?: { reason: string; missing: string | null };
};

/** A problem with the model's input: returned to it as an error result so it can correct the call. */
export class ToolInputError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Periods
// ---------------------------------------------------------------------------------------------------------------
export const PRESETS = ["last_week", "last_month", "last_quarter", "last_90_days", "last_12_months", "month_to_date", "year_to_date", "all_data"] as const;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

const PeriodSchema = z.union([
  z.strictObject({ preset: z.enum(PRESETS) }),
  z.strictObject({ from: isoDate, to: isoDate }),
]).describe("Delivery-date range: a preset anchored to the latest data, or an inclusive from/to range.");

type PeriodInput = z.infer<typeof PeriodSchema>;

/** Presets are whole periods ending at the latest complete one, as on the dashboards. */
export function resolveToolPeriod(p: PeriodInput, cov: { first: string; last: string }): DateRange {
  if ("from" in p) {
    if (p.from > p.to) throw new ToolInputError("period.from must be on or before period.to");
    return { from: p.from, to: p.to };
  }
  const last = cov.last;
  switch (p.preset) {
    case "last_week": return latestComplete("week", last);
    case "last_month": return latestComplete("month", last);
    case "last_quarter": return latestComplete("quarter", last);
    case "last_90_days": return { from: addDays(last, -89), to: last };
    case "last_12_months": {
      const m = latestComplete("month", last);
      const d = new Date(`${m.from}T00:00:00Z`);
      return { from: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11, 1)).toISOString().slice(0, 10), to: m.to };
    }
    case "month_to_date": return { from: `${last.slice(0, 7)}-01`, to: last };
    case "year_to_date": return { from: `${last.slice(0, 4)}-01-01`, to: last };
    case "all_data": return { from: cov.first, to: cov.last };
  }
}

const rangeText = (r: DateRange) => `${rangeLabel("custom", r)} (${r.from} to ${r.to})`;
const linkPeriod = (r: DateRange) => `period=custom&from=${r.from}&to=${r.to}`;

// ---------------------------------------------------------------------------------------------------------------
// Links to the screens behind an answer
// ---------------------------------------------------------------------------------------------------------------
const EXPLORER_DIMS = new Set<string>(["lane", "customer", "truck", "driver", "dispatcher"]);
const LOADS_FILTERS = new Set<string>(["lane", "customer", "truck", "driver", "dispatcher", "equipment_type", "origin_market", "dest_market"]);

function entityLink(slug: string, dim: string, id: string | null, r: DateRange) {
  if (!id) return undefined;
  if (EXPLORER_DIMS.has(dim)) return `/${slug}/profitability/${EXPLORER[dim as ExplorerDim].path}/${encodeURIComponent(id)}?${linkPeriod(r)}`;
  if (dim === "dest_market") return `/${slug}/profitability/lanes/destinations?${linkPeriod(r)}`;
  return undefined;
}

function screenLink(slug: string, dims: string[], filters: Filters, r: DateRange): { label: string; href: string } {
  const explorerDim = dims.find((d) => EXPLORER_DIMS.has(d));
  if (explorerDim) {
    const cfg = EXPLORER[explorerDim as ExplorerDim];
    return { label: `Open in ${cfg.title}`, href: `/${slug}/profitability/${cfg.path}?${linkPeriod(r)}` };
  }
  if (dims.includes("dest_market")) return { label: "Open in Destinations", href: `/${slug}/profitability/lanes/destinations?${linkPeriod(r)}` };
  const q = new URLSearchParams({ period: "custom", from: r.from, to: r.to });
  for (const [k, v] of Object.entries(filters)) if (LOADS_FILTERS.has(k) && typeof v === "string") q.set(k, v);
  return { label: "Open the loads", href: `/${slug}/profitability/loads?${q}` };
}

// ---------------------------------------------------------------------------------------------------------------
// Tool input schemas
// ---------------------------------------------------------------------------------------------------------------
const metricKey = z.string().describe("A metric key from the catalogue, e.g. revenue, cost_per_mile");
const dimKey = z.string().describe("A dimension key, e.g. customer, lane, month");
const FilterValue = z.union([z.string().max(200), z.array(z.string().max(200)).min(1).max(50)]);

export const QueryMetricsInput = z.strictObject({
  metrics: z.array(metricKey).min(1).max(8),
  group_by: z.array(dimKey).max(2).optional().describe("Up to two dimensions. Time dimensions (day, week, month, quarter) give a trend."),
  filters: z.record(z.string(), FilterValue).optional().describe("Dimension key → id or list of ids, e.g. {\"customer\": \"<id from search_entities>\"}. Lanes are ORIGIN>DEST market codes."),
  period: PeriodSchema,
  compare: z.enum(["previous_period", "previous_year"]).optional().describe("Also return each metric for the period before (or a year before) and the change. Not with a time dimension."),
  sort: z.strictObject({
    metric: metricKey,
    direction: z.enum(["asc", "desc"]).optional(),
    by: z.enum(["value", "change"]).optional(),
  }).optional(),
  limit: z.number().int().min(1).max(50).optional().describe("Rows to return (default 20)."),
  min_loads: z.number().int().min(1).max(10_000).optional().describe("Leave out groups with fewer loads. Defaults to 5 for lanes and 3 for customers, so nothing is ranked on a handful of loads."),
  display: z.enum(["table", "bar_chart", "line_chart", "none"]).optional().describe("Show this result under the answer: table, line_chart (needs a time dimension) or bar_chart (one other dimension). Default none: set it only on the result that answers the question."),
  title: z.string().max(120).optional().describe("Short title for the table or chart."),
});

const ENTITY_TYPES = ["truck", "driver", "customer", "lane", "market", "dispatcher"] as const;
export const SearchEntitiesInput = z.strictObject({
  query: z.string().min(1).max(80).describe("Part of a name, unit number, market name or code"),
  types: z.array(z.enum(ENTITY_TYPES)).min(1).optional(),
});

export const GetEntityInput = z.strictObject({
  type: z.enum(["lane", "customer", "truck", "driver", "dispatcher"]),
  id: z.string().min(1).max(200).describe("Id from search_entities or a query result (lanes: ORIGIN>DEST)"),
  period: PeriodSchema.optional().describe("Default: last_90_days"),
});

export const ListInsightsInput = z.strictObject({
  status: z.enum(["open", "done", "dismissed", "all"]).optional().describe("open (default) = still found and not done or dismissed"),
  category: z.enum(Object.keys(CATEGORY_LABEL) as [string, ...string[]]).optional(),
  entity_type: z.enum(["lane", "customer", "truck", "driver", "dispatcher", "market"]).optional(),
  entity_id: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

export const ListMetricsInput = z.strictObject({
  search: z.string().max(60).optional().describe("Word to look for in metric names and descriptions"),
});

export const ReportUnanswerableInput = z.strictObject({
  reason: z.string().min(1).max(500).describe("Why the available metrics and data cannot answer the question"),
  missing: z.string().max(300).optional().describe("The metric, breakdown or data source that would be needed"),
});

type ToolDef = { name: string; description: string; schema: z.ZodType; run: (ctx: ToolContext, input: never) => Promise<ToolOutput> };

// ---------------------------------------------------------------------------------------------------------------
// query_metrics
// ---------------------------------------------------------------------------------------------------------------
const DEFAULT_MIN: Record<string, number> = { lane: 5, customer: 3 };

function checkPermissions(ctx: ToolContext, metrics: string[], dims: string[], filters: Filters) {
  const perDriver = dims.includes("driver") || "driver" in filters;
  if (perDriver && metrics.includes("driver_pay") && !can.viewDriverPay(ctx.role)) {
    throw new ToolInputError("Driver pay for individual drivers is only visible to admins and owners. Tell the user; you can still give fleet totals.");
  }
}

async function queryMetricsTool(ctx: ToolContext, input: z.infer<typeof QueryMetricsInput>): Promise<ToolOutput> {
  const dims = input.group_by ?? [];
  const filters: Filters = input.filters ?? {};
  for (const k of input.metrics) if (!tryKey(() => getMetric(k))) throw new ToolInputError(`Unknown metric "${k}". Call list_metrics to see the keys.`);
  for (const k of [...dims, ...Object.keys(filters)]) if (!tryKey(() => getDimension(k))) throw new ToolInputError(`Unknown dimension "${k}". Dimensions: ${DIMENSIONS.map((d) => d.key).join(", ")}.`);
  for (const k of Object.keys(filters)) if (getDimension(k).time) throw new ToolInputError(`Filter dates with period, not "${k}".`);
  if (new Set(dims).size !== dims.length) throw new ToolInputError("group_by has the same dimension twice.");
  const timeDim = dims.find((d) => getDimension(d).time);
  if (timeDim && input.compare) throw new ToolInputError("compare cannot be combined with a time dimension: group by the time dimension and read the trend instead.");
  if (dims.filter((d) => getDimension(d).time).length > 1) throw new ToolInputError("Use at most one time dimension.");
  if (input.sort && !tryKey(() => getMetric(input.sort!.metric))) throw new ToolInputError(`Unknown sort metric "${input.sort.metric}".`);
  if (input.sort?.by === "change" && !input.compare) throw new ToolInputError("Sorting by change needs compare.");
  checkPermissions(ctx, input.metrics, dims, filters);

  const range = resolveToolPeriod(input.period, ctx.coverage);
  const limit = input.limit ?? 20;
  const entityDim = dims.find((d) => !getDimension(d).time);
  const minLoads = input.min_loads ?? (entityDim ? DEFAULT_MIN[entityDim] : undefined);
  const orderBy = input.sort
    ? { metric: input.sort.metric, dir: input.sort.direction ?? "desc", by: input.sort.by ?? "value" }
    : entityDim && !timeDim ? { metric: input.metrics[0]!, dir: "desc" as const } : undefined;

  const { result, names } = await ctx.run(async (tx) => {
    const full = await queryMetrics(tx, { metrics: input.metrics, dimensions: dims, filters, dateRange: range, compareTo: input.compare, orderBy, minLoads });
    const needNames = dims.includes("lane") || Object.keys(filters).includes("lane");
    return { result: full, names: needNames ? await marketNames(tx) : new Map<string, string>() };
  });
  const total = result.rows.length;
  const rows = result.rows.slice(0, limit);

  const dimText = (d: string, row: (typeof rows)[number]) => {
    const v = row.dims[d] ?? null;
    if (d === "lane") return v ? `${laneLabel(v)} (${laneNames(v, names)})` : "Unknown lane";
    if (getDimension(d).time) return v ? timeLabel(d, v) : "—";
    return row.labels[d] ?? v ?? "Unknown";
  };

  // For the model: formatted values only, exactly as the dashboards show them.
  const modelRows = rows.map((r) => {
    const o: Record<string, string | null> = {};
    for (const d of dims) {
      o[d] = dimText(d, r);
      if (!getDimension(d).time && r.dims[d] && r.dims[d] !== o[d]) o[`${d}_id`] = r.dims[d]!;
    }
    for (const k of input.metrics) {
      const m = getMetric(k);
      o[k] = fmtMetric(m.unit, r.values[k]);
      if (r.previous) {
        o[`${k}_previous`] = fmtMetric(m.unit, r.previous[k]);
        o[`${k}_change`] = fmtDelta(m.unit, m.better, r.values[k], r.previous[k])?.text ?? "—";
      }
    }
    return o;
  });

  const block = buildBlock(ctx, input, dims, filters, range, result.compareRange, rows, total, dimText);
  const content = {
    result_id: block?.id ?? null,
    period: rangeText(range),
    ...(result.compareRange ? { compared_with: rangeText(result.compareRange) } : {}),
    ...(Object.keys(filters).length ? { filters } : {}),
    ...(minLoads ? { min_loads: minLoads } : {}),
    rows: modelRows,
    rows_found: total,
    ...(total > rows.length ? { note: `Showing the first ${rows.length} of ${total} rows.` } : {}),
    ...(total === 0 ? { note: `No loads match. Data covers ${ctx.coverage.first} to ${ctx.coverage.last}.` } : {}),
    ...(block ? { shown_to_user: `${block.type.replace("_", " ")} "${block.title}"` } : {}),
  };
  return { content: JSON.stringify(content), summary: `${total} row${total === 1 ? "" : "s"} for ${rangeText(range)}`, block };
}

function tryKey(f: () => unknown) {
  try { f(); return true; } catch { return false; }
}

function timeLabel(dim: string, iso: string) {
  if (dim === "month") return rangeLabel("month", { from: iso, to: iso });
  if (dim === "quarter") return rangeLabel("quarter", { from: iso, to: iso });
  if (dim === "week") return `Week of ${fmtDate(iso)}`;
  return fmtDate(iso);
}

function buildBlock(
  ctx: ToolContext, input: z.infer<typeof QueryMetricsInput>, dims: string[], filters: Filters, range: DateRange, compareRange: DateRange | undefined,
  rows: Awaited<ReturnType<typeof queryMetrics>>["rows"], total: number, dimText: (d: string, r: (typeof rows)[number]) => string,
): ResultBlock | undefined {
  let type = input.display ?? "none";
  if (type === "none" || rows.length === 0) return undefined;
  const timeDim = dims.find((d) => getDimension(d).time);
  if (type === "line_chart" && !timeDim) type = "table";
  if (type === "bar_chart" && (dims.length !== 1)) type = "table";

  const columns: BlockColumn[] = [
    ...dims.map((d) => ({ key: d, label: getDimension(d).label, kind: "dimension" as const })),
    ...input.metrics.flatMap((k) => {
      const m = getMetric(k);
      const cols: BlockColumn[] = [{ key: k, label: m.label, kind: "metric", unit: m.unit }];
      if (compareRange) cols.push({ key: `${k}__prev`, label: `${m.label}, before`, kind: "metric", unit: m.unit }, { key: `${k}__change`, label: "Change", kind: "change", unit: m.unit });
      return cols;
    }),
  ];
  const out = rows.map((r) => {
    const cells: Record<string, BlockCell> = {};
    for (const d of dims) cells[d] = { text: dimText(d, r), href: entityLink(ctx.slug, d, r.dims[d] ?? null, range), value: null };
    if (dims.includes("lane")) cells.lane!.text = laneLabel(r.dims.lane ?? null);
    for (const k of input.metrics) {
      const m = getMetric(k);
      cells[k] = { text: fmtMetric(m.unit, r.values[k]), value: r.values[k] ?? null };
      if (compareRange) {
        cells[`${k}__prev`] = { text: fmtMetric(m.unit, r.previous?.[k]), value: r.previous?.[k] ?? null };
        cells[`${k}__change`] = { text: fmtDelta(m.unit, m.better, r.values[k], r.previous?.[k])?.text ?? "—", value: null };
      }
    }
    return cells;
  });

  let series: string[] | undefined;
  if (type !== "table") {
    const unit = getMetric(input.metrics[0]!).unit;
    series = input.metrics.filter((k) => getMetric(k).unit === unit);
  }
  const metricLabels = input.metrics.map((k) => getMetric(k).label);
  const title = input.title?.trim() || `${metricLabels.join(", ")}${dims.length ? ` by ${dims.map((d) => getDimension(d).label.toLowerCase()).join(" and ")}` : ""}`;
  return {
    id: ctx.nextBlockId(),
    type,
    title,
    subtitle: compareRange ? `${rangeLabel("custom", range)}, compared with ${rangeLabel("custom", compareRange)}` : rangeLabel("custom", range),
    columns,
    rows: out,
    x: type === "table" ? undefined : dims[0],
    series,
    link: screenLink(ctx.slug, dims, filters, range),
    truncated: total > rows.length || undefined,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// search_entities
// ---------------------------------------------------------------------------------------------------------------
const ORG = sql.raw("nullif(current_setting('app.org_id', true), '')::uuid");
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

async function searchEntitiesTool(ctx: ToolContext, input: z.infer<typeof SearchEntitiesInput>): Promise<ToolOutput> {
  const types = new Set(input.types ?? ENTITY_TYPES);
  const q = like(input.query.trim());
  const found = await ctx.run(async (tx) => {
    const out: { type: string; id: string; label: string; detail?: string }[] = [];
    type R = Record<string, string | number | null>;
    const exec = async (s: SQL) => (await tx.execute(s)) as unknown as R[];
    if (types.has("customer")) {
      for (const r of await exec(sql`select id::text, name, customer_type from customers where org_id = ${ORG} and name ilike ${q} order by name limit 8`))
        out.push({ type: "customer", id: String(r.id), label: String(r.name), detail: String(r.customer_type ?? "") });
    }
    if (types.has("truck")) {
      for (const r of await exec(sql`select id::text, unit_number, make, model, year from trucks where org_id = ${ORG} and (unit_number ilike ${q} or make ilike ${q} or model ilike ${q}) order by unit_number limit 8`))
        out.push({ type: "truck", id: String(r.id), label: `Truck ${r.unit_number}`, detail: [r.year, r.make, r.model].filter(Boolean).join(" ") });
    }
    if (types.has("driver")) {
      for (const r of await exec(sql`select id::text, name, termination_date::text as left_on from drivers where org_id = ${ORG} and name ilike ${q} order by name limit 8`))
        out.push({ type: "driver", id: String(r.id), label: String(r.name), detail: r.left_on ? `left ${r.left_on}` : undefined });
    }
    if (types.has("dispatcher")) {
      for (const r of await exec(sql`select dispatcher, count(*)::int as loads from fact_load f where f.org_id = ${ORG} and dispatcher ilike ${q} group by 1 order by 2 desc limit 8`))
        out.push({ type: "dispatcher", id: String(r.dispatcher), label: String(r.dispatcher), detail: `${r.loads} loads` });
    }
    if (types.has("market") || types.has("lane")) {
      const markets = await exec(sql`select code, name from markets where code ilike ${q} or name ilike ${q} order by name limit 8`);
      if (types.has("market")) for (const r of markets) out.push({ type: "market", id: String(r.code), label: String(r.name) });
      if (types.has("lane") && markets.length) {
        const codes = markets.map((m) => String(m.code));
        const lanes = await exec(sql`select lane, count(*)::int as loads from fact_load f where f.org_id = ${ORG} and (f.origin_market in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)}) or f.dest_market in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})) and f.lane is not null group by 1 order by 2 desc limit 10`);
        const names = await marketNames(tx);
        for (const r of lanes) out.push({ type: "lane", id: String(r.lane), label: `${laneLabel(String(r.lane))} (${laneNames(String(r.lane), names)})`, detail: `${r.loads} loads in all data` });
      }
    }
    return out;
  });
  return {
    content: JSON.stringify(found.length ? { matches: found } : { matches: [], note: `Nothing matches "${input.query}". Try a shorter or different spelling.` }),
    summary: `${found.length} match${found.length === 1 ? "" : "es"} for "${input.query}"`,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// get_entity
// ---------------------------------------------------------------------------------------------------------------
const ENTITY_TILES = ["loads", "revenue", "revenue_per_loaded_mile", "deadhead_pct", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day", "round_trip_margin_per_mile"];

async function getEntityTool(ctx: ToolContext, input: z.infer<typeof GetEntityInput>): Promise<ToolOutput> {
  const range = resolveToolPeriod(input.period ?? { preset: "last_90_days" }, ctx.coverage);
  const data = await ctx.run(async (tx) => {
    const info = await entityInfo(tx, input.type, input.id);
    if (!info) return null;
    const filters = { [input.type]: input.id };
    const [own, fleet] = await Promise.all([
      queryMetrics(tx, { metrics: ENTITY_TILES, dateRange: range, compareTo: "previous_period", filters }),
      queryMetrics(tx, { metrics: ENTITY_TILES, dateRange: range }),
    ]);
    const related = await tx.select().from(insights)
      .where(and(activeWhere(await currentOrg(tx)), eq(insights.entityType, input.type), eq(insights.entityId, input.id)))
      .orderBy(sql`${insights.monthlyImpactCents} desc nulls last`).limit(5);
    return { info, own: own.rows[0]!, fleet: fleet.rows[0]!.values, compareRange: own.compareRange!, related };
  });
  if (!data) throw new ToolInputError(`No ${input.type} with id "${input.id}". Use search_entities to find the id.`);
  const kpis: Record<string, { value: string; previous_period: string; change: string; fleet: string }> = {};
  for (const k of ENTITY_TILES) {
    const m = getMetric(k);
    const v = data.own.values[k], p = data.own.previous?.[k];
    kpis[k] = { value: fmtMetric(m.unit, v), previous_period: fmtMetric(m.unit, p), change: fmtDelta(m.unit, m.better, v, p)?.text ?? "—", fleet: fmtMetric(m.unit, data.fleet[k]) };
  }
  const content = {
    type: input.type, id: input.id, name: data.info.label, ...(data.info.sublabel ? { full_name: data.info.sublabel } : {}),
    facts: Object.fromEntries(data.info.facts),
    period: rangeText(range), compared_with: rangeText(data.compareRange),
    kpis,
    open_insights: data.related.map((i) => ({ id: i.id, title: i.title, impact: impactText(i) })),
    page: entityLink(ctx.slug, input.type, input.id, range),
  };
  return { content: JSON.stringify(content), summary: `${data.info.label}, ${rangeText(range)}` };
}

/** The organisation withOrg() set for this transaction (tools never take one from the model). */
async function currentOrg(tx: Tx): Promise<string> {
  const [r] = (await tx.execute(sql`select current_setting('app.org_id', true) as org`)) as unknown as { org: string }[];
  if (!r?.org) throw new Error("Copilot tool ran outside withOrg()");
  return r.org;
}

// ---------------------------------------------------------------------------------------------------------------
// list_insights
// ---------------------------------------------------------------------------------------------------------------
async function listInsightsTool(ctx: ToolContext, input: z.infer<typeof ListInsightsInput>): Promise<ToolOutput> {
  const status = input.status ?? "open";
  const rows = await ctx.run(async (tx) => {
    const org = await currentOrg(tx);
    const conds: SQL[] = [status === "open" ? activeWhere(org) : eq(insights.orgId, org)];
    if (status === "done" || status === "dismissed") conds.push(eq(insights.status, status));
    if (input.category) conds.push(eq(insights.category, input.category));
    if (input.entity_type) conds.push(eq(insights.entityType, input.entity_type));
    if (input.entity_id) conds.push(eq(insights.entityId, input.entity_id));
    return tx.select().from(insights).where(and(...conds)).orderBy(sql`${insights.monthlyImpactCents} desc nulls last`, desc(insights.firstSeenAt)).limit(input.limit ?? 10);
  });
  const content = {
    status,
    insights: rows.map((i) => ({
      id: i.id, title: i.title, summary: i.summary, impact: impactText(i), action: i.action, confidence: i.confidence,
      category: i.category, status: i.status, ...(i.usesEstimatedCosts ? { uses_estimated_costs: true } : {}),
      ...(i.entityType ? { about: { type: i.entityType, id: i.entityId, name: i.entityLabel } } : {}),
      first_found: fmtDate(i.firstSeenAt), page: `/${ctx.slug}/insights/${i.id}`,
    })),
  };
  return { content: JSON.stringify(content), summary: `${rows.length} insight${rows.length === 1 ? "" : "s"} (${status})` };
}

// ---------------------------------------------------------------------------------------------------------------
// list_metrics
// ---------------------------------------------------------------------------------------------------------------
async function listMetricsTool(_ctx: ToolContext, input: z.infer<typeof ListMetricsInput>): Promise<ToolOutput> {
  const s = input.search?.toLowerCase().trim();
  const metrics = METRICS.filter((m) => !s || `${m.key} ${m.label} ${m.description}`.toLowerCase().includes(s))
    .map((m) => ({ key: m.key, label: m.label, unit: m.unit, description: m.description }));
  const content = { metrics, dimensions: DIMENSIONS.map((d) => ({ key: d.key, label: d.label })) };
  return { content: JSON.stringify(content), summary: `${metrics.length} metrics` };
}

// ---------------------------------------------------------------------------------------------------------------
// report_unanswerable
// ---------------------------------------------------------------------------------------------------------------
async function reportUnanswerableTool(_ctx: ToolContext, input: z.infer<typeof ReportUnanswerableInput>): Promise<ToolOutput> {
  return {
    content: JSON.stringify({ logged: true, next: "Tell the user plainly that this cannot be answered yet and why, and offer the closest question you can answer." }),
    summary: `Logged: ${input.reason}`,
    unanswerable: { reason: input.reason, missing: input.missing ?? null },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------------------------------------------
export const TOOLS: ToolDef[] = [
  {
    name: "query_metrics",
    description: "Read KPIs from the metrics layer, the same numbers as the dashboards: totals for a period, breakdowns by up to two dimensions, trends by day/week/month/quarter, rankings, and comparison with the period before or a year before. Values come back formatted; quote them exactly. Set display to show the result as a table or chart under your answer.",
    schema: QueryMetricsInput,
    run: queryMetricsTool as ToolDef["run"],
  },
  {
    name: "search_entities",
    description: "Find customers, trucks, drivers, dispatchers, markets or lanes by name, unit number or market, and get the ids that query_metrics filters and get_entity need.",
    schema: SearchEntitiesInput,
    run: searchEntitiesTool as ToolDef["run"],
  },
  {
    name: "get_entity",
    description: "Profile of one lane, customer, truck, driver or dispatcher: its facts, headline KPIs for a period against the period before and the fleet, and its open insights.",
    schema: GetEntityInput,
    run: getEntityTool as ToolDef["run"],
  },
  {
    name: "list_insights",
    description: "Problems the Insight Engine found, largest estimated monthly dollar impact first, with evidence summary, recommended action and confidence. Use for 'what should I fix', 'where am I losing money' and to explain why a figure moved.",
    schema: ListInsightsInput,
    run: listInsightsTool as ToolDef["run"],
  },
  {
    name: "list_metrics",
    description: "Look up metric keys, units and definitions, and the dimensions available, when the catalogue in your instructions is not enough.",
    schema: ListMetricsInput,
    run: listMetricsTool as ToolDef["run"],
  },
  {
    name: "report_unanswerable",
    description: "Record that the question cannot be answered with the available metrics and data (for example it needs data the company has not connected). Call it once, then tell the user plainly.",
    schema: ReportUnanswerableInput,
    run: reportUnanswerableTool as ToolDef["run"],
  },
];
export const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** JSON Schema for the API, derived from the same Zod schemas that validate the model's input. */
export function toolSchemas() {
  return TOOLS.map((t) => {
    const { $schema: _s, ...schema } = z.toJSONSchema(t.schema, { target: "draft-2020-12", io: "input" }) as Record<string, unknown>;
    return { name: t.name, description: t.description, input_schema: schema as { type: "object"; [k: string]: unknown } };
  });
}

/** Validate and run one tool call. Throws ToolInputError for anything the model should correct. */
export async function executeTool(ctx: ToolContext, name: string, raw: unknown): Promise<ToolOutput> {
  const tool = TOOL_BY_NAME.get(name);
  if (!tool) throw new ToolInputError(`There is no tool called "${name}".`);
  const parsed = tool.schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => {
      const where = i.path.length ? i.path.join(".") : "input";
      if (i.code === "unrecognized_keys") {
        const keys = (i as { keys: string[] }).keys;
        const org = keys.some((k) => /org/i.test(k)) ? " The organisation is set by the server and cannot be chosen." : "";
        return `${where}: unknown field${keys.length > 1 ? "s" : ""} ${keys.join(", ")}.${org}`;
      }
      return `${where}: ${i.message}`;
    });
    throw new ToolInputError(`Invalid input. ${issues.join(" ")}`);
  }
  return tool.run(ctx, parsed.data as never);
}
