import "server-only";
/**
 * The live demo on the public home page: the demo fleet's latest complete month and its largest open findings,
 * read through the same metrics layer and insights as the app. The demo organisation holds synthetic data only.
 * Returns null when there is no demo organisation (a fresh install) so the page still renders.
 */
import { desc, eq, isNotNull, and } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { insights, organizations } from "@/db/schema";
import { systemDb } from "@/db/system";
import { activeWhere, impactText } from "@/insights/display";
import { latestComplete, rangeLabel, previousRange } from "@/metrics/period";
import { dataCoverage, queryMetrics } from "@/metrics/query";

export type Showcase = {
  periodLabel: string;
  tiles: { metric: string; value: number | null; previous: number | null }[];
  findings: { title: string; impact: string; category: string }[];
  monthlyTotalCents: number;
  trucks: number | null;
};

const METRICS = ["revenue", "margin_per_mile", "operating_ratio", "deadhead_pct"];

export async function demoShowcase(): Promise<Showcase | null> {
  try {
    const [demo] = await systemDb.select({ id: organizations.id }).from(organizations).where(eq(organizations.isDemo, true)).limit(1);
    if (!demo) return null;
    return await withOrg({ orgId: demo.id }, async (tx) => {
      const cov = await dataCoverage(tx);
      if (!cov.last) return null;
      const range = latestComplete("month", cov.last);
      const r = await queryMetrics(tx, { metrics: [...METRICS, "active_trucks"], dateRange: range, compareTo: previousRange("month", range) });
      const row = r.rows[0];
      const rows = await tx.select().from(insights).where(and(activeWhere(demo.id), isNotNull(insights.monthlyImpactCents))).orderBy(desc(insights.monthlyImpactCents)).limit(4);
      const all = await tx.select({ c: insights.monthlyImpactCents, e: insights.evidence }).from(insights).where(activeWhere(demo.id));
      const monthlyTotalCents = all.filter((x) => !(x.e as { oneOff?: boolean }).oneOff).reduce((s, x) => s + (x.c ?? 0), 0);
      return {
        periodLabel: rangeLabel("month", range),
        tiles: METRICS.map((m) => ({ metric: m, value: row?.values[m] ?? null, previous: row?.previous?.[m] ?? null })),
        findings: rows.map((i) => ({ title: i.title, impact: impactText(i), category: i.category })),
        monthlyTotalCents,
        trucks: row?.values.active_trucks ?? null,
      };
    });
  } catch (e) {
    console.error("demo showcase unavailable:", (e as Error).message);
    return null;
  }
}
