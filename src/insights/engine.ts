/**
 * Insight Engine runner (PLAN.md 5.5 and 9). Runs every detector for one organisation and keeps the `insights`
 * table in step with what they find:
 *
 * - One row per problem: the fingerprint `${detector}:${key}` is stable, so a lane flagged every night is one
 *   insight whose figures are refreshed, not a new one each run.
 * - Statuses are the user's: a run never changes open/acknowledged/done, with one exception: a dismissed insight is
 *   raised again (back to open) only when its monthly impact has grown to at least 1.5× what it was when dismissed,
 *   and by at least $500. Risk flags without a dollar figure stay dismissed.
 * - When a run no longer finds a problem, the insight gets `resolved_at` and drops out of open lists. If it comes back
 *   the date is cleared. A detector that fails leaves its insights untouched.
 * - Done insights keep being measured, so "savings realised" is the impact when marked done minus the impact now
 *   (all of it once the problem is no longer found).
 * - Dismissals feed back into thresholds: each dismissal of a detector's insight as "too small" or "not a problem" in
 *   the last 180 days raises that detector's minimum monthly impact by half, up to 4×.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { insightRuns, insights } from "@/db/schema";
import { addDays } from "@/metrics/period";
import { dataCoverage, queryMetrics } from "@/metrics/query";
import { DETECTORS } from "./detectors";
import { severityFor, THRESHOLD_REASONS, type Detector, type DetectorContext, type Finding } from "./types";

export const WINDOW_DAYS = 90;
export const REOPEN_FACTOR = 1.5;
export const REOPEN_MIN_CENTS = 50_000;
const DAYS_PER_MONTH = 30.4;

export type RunTrigger = "schedule" | "manual" | "import" | "cost_model" | "seed";
export type RunResult = {
  asOf: string | null; found: number; created: number; updated: number; resolved: number; reopened: number;
  suppressed: number; errors: { detector: string; message: string }[]; ms: number;
};

const FLEET_METRICS = [
  "loads", "revenue", "total_miles", "deadhead_pct", "variable_cost_per_mile", "margin_per_mile", "round_trip_margin_per_mile",
  "avg_days_to_next_load", "avg_next_empty_miles", "reposition_cost_per_load",
];

/** Minimum monthly impact per detector after dismissal feedback. */
export async function detectorThresholds(tx: Tx, orgId: string, asOfDate = new Date()): Promise<Map<string, { min: number; dismissals: number }>> {
  const since = new Date(asOfDate.getTime() - 180 * 86_400_000);
  const rows = await tx
    .select({ detector: insights.detector, reason: insights.statusReason })
    .from(insights)
    .where(and(eq(insights.orgId, orgId), eq(insights.status, "dismissed"), gte(insights.statusChangedAt, since)));
  const counts = new Map<string, number>();
  for (const r of rows) {
    const code = (r.reason ?? "").split(":")[0]!.trim();
    if ((THRESHOLD_REASONS as string[]).includes(code)) counts.set(r.detector, (counts.get(r.detector) ?? 0) + 1);
  }
  return new Map(DETECTORS.map((d) => {
    const n = counts.get(d.key) ?? 0;
    const base = d.minImpactCents;
    return [d.key, { min: Math.round(base * Math.min(4, 1 + 0.5 * n)), dismissals: n }];
  }));
}

export async function runInsights(tx: Tx, orgId: string, opts: { trigger: RunTrigger; detectors?: Detector[] } = { trigger: "manual" }): Promise<RunResult> {
  const t0 = Date.now();
  const result: RunResult = { asOf: null, found: 0, created: 0, updated: 0, resolved: 0, reopened: 0, suppressed: 0, errors: [], ms: 0 };
  const cov = await dataCoverage(tx);
  const detectors = opts.detectors ?? DETECTORS;

  const findings: Finding[] = [];
  const ran = new Set<string>();
  if (cov.last) {
    result.asOf = cov.last;
    const window = { from: addDays(cov.last, -(WINDOW_DAYS - 1)), to: cov.last };
    const fleet = (await queryMetrics(tx, { metrics: FLEET_METRICS, dateRange: window })).rows[0]?.values ?? {};
    const ctx: DetectorContext = { tx, orgId, asOf: cov.last, window, fleet, monthly: (x) => (x * DAYS_PER_MONTH) / WINDOW_DAYS };
    const thresholds = await detectorThresholds(tx, orgId);
    for (const d of detectors) {
      try {
        // A savepoint, so a detector's SQL error does not abort the run's transaction.
        const found = await tx.transaction((sp) => d.run({ ...ctx, tx: sp }));
        ran.add(d.key);
        const min = thresholds.get(d.key)?.min ?? d.minImpactCents;
        for (const f of found) {
          if (f.monthlyImpactCents != null && f.monthlyImpactCents < min) { result.suppressed++; continue; }
          findings.push(f);
        }
      } catch (e) {
        result.errors.push({ detector: d.key, message: (e as Error).message.slice(0, 500) });
      }
    }
  }
  result.found = findings.length;

  const existing = await tx.select().from(insights).where(eq(insights.orgId, orgId));
  const byFp = new Map(existing.map((i) => [i.fingerprint, i]));
  const now = new Date();
  const seen = new Set<string>();

  for (const f of findings) {
    const fingerprint = `${f.detector}:${f.key}`;
    seen.add(fingerprint);
    const values = {
      severity: f.severity ?? severityFor(f.monthlyImpactCents),
      category: f.category,
      entityType: f.entityType ?? null,
      entityId: f.entityId ?? null,
      entityLabel: f.entityLabel ?? null,
      title: f.title,
      summary: f.summary,
      action: f.action,
      evidence: f.evidence as unknown as Record<string, unknown>,
      monthlyImpactCents: f.monthlyImpactCents,
      confidence: f.confidence,
      usesEstimatedCosts: f.usesEstimatedCosts,
      periodFrom: f.evidence.window.from,
      periodTo: f.evidence.window.to,
      lastSeenAt: now,
      resolvedAt: null,
    };
    const prev = byFp.get(fingerprint);
    if (!prev) {
      await tx.insert(insights).values({ orgId, detector: f.detector, fingerprint, status: "open", ...values });
      result.created++;
      continue;
    }
    let status = prev.status, statusReason = prev.statusReason, statusChangedAt = prev.statusChangedAt, statusChangedBy = prev.statusChangedBy;
    if (prev.status === "dismissed" && f.monthlyImpactCents != null && prev.dismissedImpactCents != null
      && f.monthlyImpactCents >= prev.dismissedImpactCents * REOPEN_FACTOR && f.monthlyImpactCents - prev.dismissedImpactCents >= REOPEN_MIN_CENTS) {
      status = "open";
      statusReason = `Raised again: about ${Math.round(f.monthlyImpactCents / 100).toLocaleString("en-US")} dollars a month now, against ${Math.round(prev.dismissedImpactCents / 100).toLocaleString("en-US")} when dismissed.`;
      statusChangedAt = now;
      statusChangedBy = null;
      result.reopened++;
    }
    await tx.update(insights).set({ ...values, status, statusReason, statusChangedAt, statusChangedBy }).where(eq(insights.id, prev.id));
    result.updated++;
  }

  // Problems no longer found, by detectors that ran successfully.
  const gone = existing.filter((i) => !seen.has(i.fingerprint) && !i.resolvedAt && (ran.has(i.detector) || (cov.last === null)));
  if (gone.length) {
    await tx.update(insights).set({ resolvedAt: now }).where(inArray(insights.id, gone.map((i) => i.id)));
    result.resolved = gone.length;
  }

  result.ms = Date.now() - t0;
  await tx.insert(insightRuns).values({
    orgId, asOf: result.asOf, trigger: opts.trigger, found: result.found, created: result.created, resolved: result.resolved,
    suppressed: result.suppressed, errors: result.errors, ms: result.ms,
  });
  return result;
}

/** Savings realised on an insight marked done: impact then minus impact now (all of it once resolved). */
export function savingsRealised(i: { status: string; doneImpactCents: number | null; monthlyImpactCents: number | null; resolvedAt: Date | null }) {
  if (i.status !== "done" || i.doneImpactCents == null) return null;
  const now = i.resolvedAt ? 0 : (i.monthlyImpactCents ?? 0);
  return i.doneImpactCents - now;
}

/** Last run, for "checked n hours ago" on the insights page. */
export async function lastRun(tx: Tx, orgId: string) {
  const [r] = await tx.select().from(insightRuns).where(eq(insightRuns.orgId, orgId)).orderBy(sql`${insightRuns.createdAt} desc`).limit(1);
  return r ?? null;
}
