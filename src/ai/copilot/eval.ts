/**
 * Copilot evaluation set (PLAN.md 10.4): a fixed list of questions about the demo carrier with known answers.
 *
 * Each case computes its expected figures from the metrics layer, formatted the way the tools format them (the
 * metrics themselves are checked against hand-computed values in tests/metrics.test.ts and the planted stories in
 * tests/demo.test.ts). An answer passes when every expected figure appears in it exactly (ignoring thousands
 * separators and trailing zeros), every expected mention matches, and unanswerable questions were logged as such.
 *
 * Each case also carries a reference plan: tool calls that reach the answer. CI replays the plans through the real
 * loop and tools without a model (tests/copilot.test.ts), so the set stays answerable as the metrics change; the
 * live run against Claude is `npm run copilot:eval` (nightly in CI when a key is configured).
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insights } from "@/db/schema";
import { activeWhere } from "@/insights/display";
import { fmtMetric } from "@/lib/metric-format";
import { getMetric } from "@/metrics/definitions";
import { queryMetrics, type Filters } from "@/metrics/query";
import { numbersIn, normalizeNumber } from "../briefing-content";
import type { CopilotResult } from "./agent";
import { resolveToolPeriod } from "./tools";

export type EvalEnv = {
  run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  orgId: string;
  coverage: { first: string; last: string };
};
type Expected = { figures: string[]; mentions?: RegExp[]; unanswerable?: boolean };
type PlanStep = { tool: string; input: Record<string, unknown> };
type Prepared = { question: string; expected: Expected; plan: PlanStep[] };
export type EvalCase = { id: string; prepare: (env: EvalEnv) => Promise<Prepared> };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const preset = (p: string) => ({ preset: p });

/** One metric, one period, optional filters, formatted like the tools. */
async function figure(env: EvalEnv, metric: string, period: Record<string, string>, filters?: Filters, compare?: "previous_period") {
  const range = resolveToolPeriod(period as never, env.coverage);
  const r = await env.run((tx) => queryMetrics(tx, { metrics: [metric], dateRange: range, filters, compareTo: compare }));
  const m = getMetric(metric);
  return { value: fmtMetric(m.unit, r.rows[0]?.values[metric]), previous: fmtMetric(m.unit, r.rows[0]?.previous?.[metric]) };
}

/** The top group by a metric, as query_metrics ranks it. */
async function top(env: EvalEnv, metric: string, dim: string, period: Record<string, string>, opts: { dir?: "asc" | "desc"; minLoads?: number } = {}) {
  const range = resolveToolPeriod(period as never, env.coverage);
  const r = await env.run((tx) => queryMetrics(tx, { metrics: [metric], dimensions: [dim], dateRange: range, orderBy: { metric, dir: opts.dir ?? "desc" }, minLoads: opts.minLoads }));
  const row = r.rows[0]!;
  return { id: row.dims[dim]!, label: row.labels[dim] ?? row.dims[dim]!, value: fmtMetric(getMetric(metric).unit, row.values[metric]), rows: r.rows };
}

const single = (question: string, metric: string, period: string): EvalCase => ({
  id: `${metric}_${period}`,
  prepare: async (env) => ({
    question,
    expected: { figures: [(await figure(env, metric, preset(period))).value] },
    plan: [{ tool: "query_metrics", input: { metrics: [metric], period: preset(period) } }],
  }),
});

export const EVAL_SET: EvalCase[] = [
  single("What was our total revenue last month?", "revenue", "last_month"),
  single("How many loads did we deliver last quarter?", "loads", "last_quarter"),
  single("What share of our miles were empty last quarter?", "deadhead_pct", "last_quarter"),
  single("What was our operating ratio last quarter?", "operating_ratio", "last_quarter"),
  single("How many trucks delivered at least one load last month?", "active_trucks", "last_month"),
  single("What is our average length of haul over the last 90 days?", "avg_length_of_haul", "last_90_days"),
  single("What was revenue per truck per week last month?", "revenue_per_truck_week", "last_month"),
  {
    id: "cost_per_mile_vs_previous",
    prepare: async (env) => {
      const f = await figure(env, "cost_per_mile", preset("last_month"), undefined, "previous_period");
      return {
        question: "What was our cost per mile last month, and how did it compare with the month before?",
        expected: { figures: [f.value, f.previous] },
        plan: [{ tool: "query_metrics", input: { metrics: ["cost_per_mile"], period: preset("last_month"), compare: "previous_period" } }],
      };
    },
  },
  {
    id: "worst_customers_margin",
    prepare: async (env) => {
      const t = await top(env, "margin_per_mile", "customer", preset("last_quarter"), { dir: "asc", minLoads: 20 });
      return {
        question: "Which five customers had the worst margin per mile last quarter? Only count customers with at least 20 loads.",
        expected: { figures: [t.value], mentions: [new RegExp(esc(t.label), "i")] },
        plan: [{ tool: "query_metrics", input: { metrics: ["margin_per_mile"], group_by: ["customer"], period: preset("last_quarter"), sort: { metric: "margin_per_mile", direction: "asc" }, min_loads: 20, limit: 5, display: "table" } }],
      };
    },
  },
  {
    id: "dispatcher_empty_miles",
    prepare: async (env) => {
      const t = await top(env, "deadhead_pct", "dispatcher", preset("last_90_days"), { minLoads: 50 });
      return {
        question: "Which dispatcher's loads had the highest empty-miles percentage over the last 90 days?",
        expected: { figures: [t.value], mentions: [new RegExp(esc(t.label), "i")] },
        plan: [{ tool: "query_metrics", input: { metrics: ["deadhead_pct"], group_by: ["dispatcher"], period: preset("last_90_days"), min_loads: 50, display: "bar_chart" } }],
      };
    },
  },
  {
    id: "worst_lane_round_trip",
    prepare: async (env) => {
      const t = await top(env, "round_trip_margin_per_mile", "lane", preset("last_90_days"), { dir: "asc", minLoads: 20 });
      const names = await env.run(async (tx) => (await tx.execute(sql`select code, name from markets where code in (${sql.join(t.id.split(">").map((c) => sql`${c}`), sql`, `)})`)) as unknown as { code: string; name: string }[]);
      const dest = names.find((n) => n.code === t.id.split(">")[1])?.name.split(",")[0] ?? t.id.split(">")[1]!;
      return {
        question: "Which lane with at least 20 loads had the worst round-trip margin per mile over the last 90 days?",
        expected: { figures: [t.value], mentions: [new RegExp(`${esc(dest)}|${esc(t.id.split(">")[1]!)}`, "i")] },
        plan: [{ tool: "query_metrics", input: { metrics: ["round_trip_margin_per_mile"], group_by: ["lane"], period: preset("last_90_days"), sort: { metric: "round_trip_margin_per_mile", direction: "asc" }, min_loads: 20, limit: 5 } }],
      };
    },
  },
  {
    id: "slowest_reload_market",
    prepare: async (env) => {
      const t = await top(env, "avg_days_to_next_load", "dest_market", preset("last_90_days"), { minLoads: 10 });
      return {
        question: "After delivering, in which destination market do our trucks wait longest for their next load? Use the last 90 days and markets with at least 10 deliveries.",
        expected: { figures: [t.value], mentions: [new RegExp(esc(t.label.split(",")[0]!), "i")] },
        plan: [{ tool: "query_metrics", input: { metrics: ["avg_days_to_next_load"], group_by: ["dest_market"], period: preset("last_90_days"), min_loads: 10, limit: 5 } }],
      };
    },
  },
  {
    id: "march_cost_spike",
    prepare: async (env) => {
      const march = { from: "2026-03-01", to: "2026-03-31" };
      const f = await figure(env, "cost_per_mile", march);
      return {
        question: "Why did cost per mile go up in March 2026?",
        expected: { figures: [f.value], mentions: [/fuel/i, /maint|repair/i] },
        plan: [
          { tool: "query_metrics", input: { metrics: ["cost_per_mile", "variable_cost_per_mile"], group_by: ["month"], period: { from: "2026-01-01", to: "2026-04-30" }, display: "line_chart" } },
          { tool: "query_metrics", input: { metrics: ["fuel_cost", "maintenance", "driver_pay", "fixed_cost", "total_miles"], period: march, compare: "previous_period" } },
        ],
      };
    },
  },
  {
    id: "top_customer_rate",
    prepare: async (env) => {
      const c = await top(env, "revenue", "customer", preset("last_quarter"));
      const f = await figure(env, "revenue_per_loaded_mile", preset("last_quarter"), { customer: c.id });
      return {
        question: `What was ${c.label}'s revenue per loaded mile last quarter?`,
        expected: { figures: [f.value] },
        plan: [
          { tool: "search_entities", input: { query: c.label, types: ["customer"] } },
          { tool: "query_metrics", input: { metrics: ["revenue_per_loaded_mile"], filters: { customer: c.id }, period: preset("last_quarter") } },
        ],
      };
    },
  },
  {
    id: "top_customer_revenue_change",
    prepare: async (env) => {
      const c = await top(env, "revenue", "customer", preset("last_quarter"));
      const f = await figure(env, "revenue", preset("last_month"), { customer: c.id }, "previous_period");
      return {
        question: `How much revenue did ${c.label} bring in last month, and how does that compare with the month before?`,
        expected: { figures: [f.value, f.previous] },
        plan: [
          { tool: "search_entities", input: { query: c.label, types: ["customer"] } },
          { tool: "query_metrics", input: { metrics: ["revenue"], filters: { customer: c.id }, period: preset("last_month"), compare: "previous_period" } },
        ],
      };
    },
  },
  {
    id: "net_margin_by_month",
    prepare: async (env) => {
      const lastMonth = resolveToolPeriod({ preset: "last_month" }, env.coverage);
      const d = new Date(`${lastMonth.from}T00:00:00Z`);
      const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 2, 1)).toISOString().slice(0, 10);
      const r = await env.run((tx) => queryMetrics(tx, { metrics: ["net_margin"], dimensions: ["month"], dateRange: { from, to: lastMonth.to } }));
      return {
        question: "Show me net margin for each of the last three complete months.",
        expected: { figures: r.rows.map((x) => fmtMetric("cents", x.values.net_margin)) },
        plan: [{ tool: "query_metrics", input: { metrics: ["net_margin"], group_by: ["month"], period: { from, to: lastMonth.to }, display: "line_chart" } }],
      };
    },
  },
  {
    id: "biggest_insight",
    prepare: async (env) => {
      const [i] = await env.run((tx) => tx.select().from(insights).where(activeWhere(env.orgId)).orderBy(sql`${insights.monthlyImpactCents} desc nulls last`).limit(1));
      return {
        question: "What is the single biggest problem you have found, by estimated monthly dollar impact?",
        expected: { figures: i?.monthlyImpactCents != null ? [fmtMetric("cents", i.monthlyImpactCents)] : [] },
        plan: [{ tool: "list_insights", input: { limit: 3 } }],
      };
    },
  },
  {
    id: "unanswerable_turnover",
    prepare: async () => ({
      question: "What is our driver turnover rate this year?",
      expected: { figures: [], unanswerable: true },
      plan: [{ tool: "report_unanswerable", input: { reason: "There is no driver turnover metric.", missing: "Driver turnover (hires and departures by period)" } }],
    }),
  },
  {
    id: "unanswerable_weather",
    prepare: async () => ({
      question: "How much did bad weather cost us in delays last month?",
      expected: { figures: [], unanswerable: true },
      plan: [{ tool: "report_unanswerable", input: { reason: "Weather data is not connected and delays are not attributed to causes.", missing: "Weather data and delay causes" } }],
    }),
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Grading
// ---------------------------------------------------------------------------------------------------------------
export type Grade = { pass: boolean; missingFigures: string[]; missingMentions: string[]; unanswerableMismatch: boolean };

export function grade(expected: Expected, answer: Pick<CopilotResult, "answer" | "unanswerable">): Grade {
  const found = new Set(numbersIn(answer.answer));
  const missingFigures = expected.figures.filter((f) => {
    const nums = numbersIn(f);
    return !nums.length || !nums.every((n) => found.has(normalizeNumber(n)));
  });
  const missingMentions = (expected.mentions ?? []).filter((re) => !re.test(answer.answer)).map(String);
  const unanswerableMismatch = Boolean(expected.unanswerable) !== Boolean(answer.unanswerable);
  return { pass: !missingFigures.length && !missingMentions.length && !unanswerableMismatch, missingFigures, missingMentions, unanswerableMismatch };
}

/** The accuracy the evaluation set must reach before a copilot change ships (PLAN.md 15, M5). */
export const REQUIRED_ACCURACY = 0.9;
