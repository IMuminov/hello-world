/**
 * Insight Engine types (PLAN.md section 9). A detector is a small function over the metrics layer that returns
 * findings; the engine (engine.ts) turns findings into stored insights, keeping one row per problem.
 */
import type { Tx } from "@/db/client";
import type { DateRange } from "@/metrics/period";
import type { MetricValues } from "@/metrics/query";

export type Severity = "low" | "medium" | "high";
export type Confidence = "low" | "medium" | "high";
export type Category = "profitability" | "lanes" | "customers" | "utilization" | "fuel" | "detention" | "data";
export type EntityType = "lane" | "customer" | "truck" | "driver" | "dispatcher" | "market" | "fleet" | "facility" | "model";

/** One line of evidence: a figure, and what it is compared with. Values are already formatted for display. */
export type EvidenceFact = { label: string; value: string; compare?: string };

/** A link into the product that shows the data behind the finding. `path` is relative to the organisation. */
export type EvidenceLink = { label: string; path: string };

export type Evidence = {
  facts: EvidenceFact[];
  /** How the dollar impact was estimated, in one sentence. */
  basis: string;
  window: DateRange;
  links: EvidenceLink[];
  /** Loads behind the finding (for confidence). */
  loads?: number;
  /** Raw figures the finding was computed from (cents, miles, ratios), for tracing and the briefing snapshot. */
  raw?: Record<string, number | string | null | undefined>;
  /** The dollar figure is a one-time cost (one month), not a recurring monthly one. */
  oneOff?: boolean;
};

export type Finding = {
  detector: string;
  /** Stable within the detector, e.g. the lane or customer id. The fingerprint is `${detector}:${key}`. */
  key: string;
  category: Category;
  severity?: Severity;
  entityType?: EntityType;
  entityId?: string;
  entityLabel?: string;
  title: string;
  summary: string;
  action: string;
  evidence: Evidence;
  /** Estimated dollars per month, in cents. null for risk flags with no dollar figure. */
  monthlyImpactCents: number | null;
  confidence: Confidence;
  /** True when the figures rest on cost-model estimates rather than the carrier's own costs. */
  usesEstimatedCosts: boolean;
};

export type DetectorContext = {
  tx: Tx;
  orgId: string;
  /** Last delivery date with data. Detectors look back from here, not from today, so stale data still works. */
  asOf: string;
  /** The trailing window most detectors use (90 days to asOf). */
  window: DateRange;
  /** Scale a total over `window` to a monthly figure. */
  monthly: (x: number) => number;
  /** Fleet totals over the window. */
  fleet: MetricValues;
};

export type Detector = {
  key: string;
  label: string;
  category: Category;
  /** What it looks for, shown on the insights page. */
  description: string;
  /** Findings below this monthly impact (cents) are not raised. Dismissals raise it (engine.ts). */
  minImpactCents: number;
  run: (ctx: DetectorContext) => Promise<Finding[]>;
};

export const INSIGHT_STATUSES = ["open", "acknowledged", "done", "dismissed"] as const;
export type InsightStatus = (typeof INSIGHT_STATUSES)[number];

/** Reasons offered when dismissing. The first two tell the engine the detector is too sensitive. */
export const DISMISS_REASONS = [
  { code: "too_small", label: "Too small to act on" },
  { code: "not_a_problem", label: "Not a problem for us" },
  { code: "known", label: "Already known or being handled" },
  { code: "wrong_data", label: "The numbers look wrong" },
  { code: "other", label: "Other" },
] as const;
export type DismissReason = (typeof DISMISS_REASONS)[number]["code"];
export const THRESHOLD_REASONS: DismissReason[] = ["too_small", "not_a_problem"];

export function severityFor(monthlyCents: number | null): Severity {
  if (monthlyCents == null) return "medium";
  if (monthlyCents >= 500_000) return "high";
  if (monthlyCents >= 100_000) return "medium";
  return "low";
}

export function confidenceFor(loads: number, opts: { min?: number; good?: number } = {}): Confidence {
  const { min = 20, good = 60 } = opts;
  return loads >= good ? "high" : loads >= min ? "medium" : "low";
}
