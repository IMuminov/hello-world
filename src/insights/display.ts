/** Display helpers for insights, shared by the inbox, the Overview, entity pages, briefings and emails. */
import { and, eq, isNull, or, type SQL } from "drizzle-orm";
import { insights } from "@/db/schema";
import { fmtMoney } from "@/lib/format";
import type { Category, Evidence, Severity } from "./types";

export type InsightRow = typeof insights.$inferSelect;

export const CATEGORY_LABEL: Record<Category, string> = {
  profitability: "Profitability", lanes: "Lanes", customers: "Customers", utilization: "Utilization",
  fuel: "Fuel", detention: "Detention", data: "Data",
};

export const STATUS_LABEL: Record<string, string> = { open: "Open", acknowledged: "Acknowledged", done: "Done", dismissed: "Dismissed" };

export const SEVERITY_TONE: Record<Severity, "bad" | "warn" | "neutral"> = { high: "bad", medium: "warn", low: "neutral" };

export const evidenceOf = (i: Pick<InsightRow, "evidence">) => i.evidence as unknown as Evidence;

/** "$12,568 a month", "$100,505 in one month" or "Risk, no dollar figure". */
export function impactText(i: Pick<InsightRow, "monthlyImpactCents" | "evidence">, short = false) {
  const oneOff = Boolean(evidenceOf(i).oneOff);
  if (i.monthlyImpactCents == null) {
    if (oneOff) return short ? "Past month" : "A past month, no current cost";
    return short ? "Risk" : "Risk, no dollar figure";
  }
  if (short) return `${fmtMoney(i.monthlyImpactCents)}${oneOff ? " once" : "/mo"}`;
  return `${fmtMoney(i.monthlyImpactCents)} ${oneOff ? "in one month" : "a month"}`;
}

/** Insights that still need attention: open or acknowledged, and still found by the latest run. */
export function activeWhere(orgId: string): SQL {
  return and(eq(insights.orgId, orgId), isNull(insights.resolvedAt), or(eq(insights.status, "open"), eq(insights.status, "acknowledged")))!;
}
