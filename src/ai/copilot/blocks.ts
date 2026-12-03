/**
 * Typed result blocks the copilot shows under its answer (PLAN.md 10.2): a table or a chart specification, each
 * with a link to the screen it came from. Built by the server from tool results, never written by the model, so
 * every figure in a block is a metrics-layer figure. Plain data: shared by the server and the chat UI.
 */
import type { MetricUnit } from "@/metrics/definitions";

export type BlockColumn = {
  key: string;
  label: string;
  kind: "dimension" | "metric" | "change";
  unit?: MetricUnit;
};

export type BlockCell = {
  /** As displayed, formatted the same way as the dashboards. */
  text: string;
  /** Raw value for charts and sorting (cents, ratios, miles...). */
  value?: number | null;
  href?: string;
};

export type ResultBlock = {
  id: string;
  type: "table" | "bar_chart" | "line_chart";
  title: string;
  /** "Mar 1 – Mar 31, 2026", plus the comparison period when there is one. */
  subtitle: string;
  columns: BlockColumn[];
  rows: Record<string, BlockCell>[];
  /** For charts: the dimension on the x axis and the metrics plotted (one unit per chart). */
  x?: string;
  series?: string[];
  link?: { label: string; href: string };
  /** Set when rows were cut to the display limit. */
  truncated?: boolean;
};

/** One step the copilot took, stored with the answer so anyone can see where the numbers came from. */
export type TraceStep = {
  tool: string;
  input: unknown;
  ok: boolean;
  /** Short description of the result, or the error the model was given. */
  summary: string;
  ms: number;
};
