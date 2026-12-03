/**
 * Weekly Briefing content (PLAN.md 10.1): the snapshot the briefing is written from, the structured output, the
 * check that every figure in the text appears in the snapshot, and the template used when no model is available or
 * its text fails the check. Pure functions, so they are unit-tested directly.
 */
import { z } from "zod";

/** A headline figure for the week, already formatted, with the week before. */
export type SnapshotKpi = { key: string; label: string; value: string; previous: string; change: string; tone: "good" | "bad" | "neutral" };

export type SnapshotInsight = {
  id: string; title: string; summary: string; action: string; impact: string; category: string;
  /** First found during the briefing week. */
  isNew: boolean;
};

export type BriefingSnapshot = {
  company: string;
  week: { from: string; to: string; label: string };
  previousWeek: { from: string; to: string; label: string };
  /** Last delivery date with data. */
  dataThrough: string;
  kpis: SnapshotKpi[];
  insights: SnapshotInsight[];
  openInsights: { count: string; monthlyImpact: string };
  /** score is formatted as "89/100". */
  dataHealth: { score: string; problems: string[] } | null;
  /** Costs that come from the cost model rather than the carrier's data. */
  estimatedCosts: string[];
};

export const BriefingContentSchema = z.object({
  headline: z.string().describe("One sentence: the single most important thing about the week."),
  summary: z.string().describe("Two or three sentences on how the week went against the week before."),
  findings: z.array(z.object({
    title: z.string().describe("Short title."),
    detail: z.string().describe("The number, and its cause, in one or two sentences."),
    action: z.string().describe("What to do about it, in one sentence."),
    insightId: z.string().nullable().describe("The id of the insight this finding is based on, or null when it is about the week's figures."),
  })).describe("Three to five findings, most important first."),
  watchList: z.array(z.string()).describe("Up to four short items worth watching next week."),
});
export type BriefingContent = z.infer<typeof BriefingContentSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Number check
// ---------------------------------------------------------------------------------------------------------------

/** Figures in text: digits with optional thousands separators and decimals ("$12,568", "2.36", "9%", "2026"). */
const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

/** "12,568" → "12568"; "2.50" → "2.5"; "0.9" stays. Trailing separators are dropped. */
export function normalizeNumber(token: string) {
  let t = token.replace(/,/g, "").replace(/\.$/, "");
  if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
  return t.replace(/^0+(?=\d)/, "");
}

export function numbersIn(text: string): string[] {
  return (text.match(NUMBER) ?? []).map((t) => t.replace(/[.,]+$/, "")).filter(Boolean).map(normalizeNumber);
}

function collectStrings(x: unknown, out: string[]) {
  if (typeof x === "string") out.push(x);
  else if (typeof x === "number") out.push(String(x));
  else if (Array.isArray(x)) for (const v of x) collectStrings(v, out);
  else if (x && typeof x === "object") for (const v of Object.values(x)) collectStrings(v, out);
}

/** Every figure that appears anywhere in the snapshot, normalised. */
export function allowedNumbers(snapshot: BriefingSnapshot): Set<string> {
  const strings: string[] = [];
  // Insight ids are uuids: their digit runs are not figures.
  collectStrings({ ...snapshot, insights: snapshot.insights.map(({ id: _id, ...rest }) => rest) }, strings);
  return new Set(strings.flatMap(numbersIn));
}

export function contentText(c: BriefingContent): string[] {
  return [c.headline, c.summary, ...c.findings.flatMap((f) => [f.title, f.detail, f.action]), ...c.watchList];
}

/**
 * The figures in the content that do not appear in the snapshot, and insight ids that are not in it. Empty means
 * every number can be traced to the snapshot.
 */
export function checkContent(c: BriefingContent, snapshot: BriefingSnapshot): { unknownNumbers: string[]; unknownInsights: string[]; problems: string[] } {
  const allowed = allowedNumbers(snapshot);
  const unknownNumbers = [...new Set(contentText(c).flatMap(numbersIn).filter((n) => !allowed.has(n)))];
  const ids = new Set(snapshot.insights.map((i) => i.id));
  const unknownInsights = c.findings.map((f) => f.insightId).filter((id): id is string => id != null && !ids.has(id));
  const problems: string[] = [];
  if (c.findings.length < 1 || c.findings.length > 5) problems.push(`${c.findings.length} findings; expected one to five`);
  if (c.watchList.length > 4) problems.push("watch list longer than four items");
  if (!c.headline.trim()) problems.push("empty headline");
  return { unknownNumbers, unknownInsights, problems };
}

export const isClean = (r: ReturnType<typeof checkContent>) => !r.unknownNumbers.length && !r.unknownInsights.length && !r.problems.length;

// ---------------------------------------------------------------------------------------------------------------
// Template (no model, or the model's text failed the check)
// ---------------------------------------------------------------------------------------------------------------
const kpi = (s: BriefingSnapshot, key: string) => s.kpis.find((k) => k.key === key);

export function templateBriefing(s: BriefingSnapshot): BriefingContent {
  const margin = kpi(s, "net_margin"), rev = kpi(s, "revenue"), loads = kpi(s, "loads"), mpm = kpi(s, "margin_per_mile"), cpm = kpi(s, "cost_per_mile"), dh = kpi(s, "deadhead_pct");
  const top = s.insights[0];
  const headline = top
    ? `${top.title} (${top.impact}).`
    : margin ? `Net margin was ${margin.value} for the week of ${s.week.label}.` : `Your briefing for ${s.week.label}.`;
  const summary = [
    rev && loads ? `Revenue was ${rev.value} on ${loads.value} loads (${s.previousWeek.label}: ${rev.previous} on ${loads.previous}).` : "",
    margin && mpm ? `Net margin was ${margin.value}, ${mpm.value} a mile, against ${margin.previous} the week before.` : "",
    cpm && dh ? `Cost per mile ${cpm.value} (was ${cpm.previous}); empty miles ${dh.value} (was ${dh.previous}).` : "",
  ].filter(Boolean).join(" ");
  const findings: BriefingContent["findings"] = s.insights.slice(0, 4).map((i) => ({
    title: i.title, detail: `${i.summary} Estimated at ${i.impact}.`, action: i.action, insightId: i.id,
  }));
  // The biggest adverse move among the headline figures, if any.
  const worst = s.kpis.filter((k) => k.tone === "bad" && k.key !== "net_margin")[0];
  if (worst && findings.length < 5) {
    findings.push({ title: `${worst.label} moved the wrong way`, detail: `${worst.label} was ${worst.value} against ${worst.previous} the week before, a change of ${worst.change}.`, action: "Open the Overview for the week to see which lanes and customers drove it.", insightId: null });
  }
  if (!findings.length && margin) {
    findings.push({ title: "No open problems found", detail: `The Insight Engine found nothing above your thresholds. Net margin was ${margin.value} for the week.`, action: "Nothing to do this week.", insightId: null });
  }
  const watchList = [
    ...s.insights.slice(4, 7).map((i) => `${i.title} (${i.impact})`),
    ...(s.dataHealth && s.dataHealth.problems.length ? [`Data Health ${s.dataHealth.score}: ${s.dataHealth.problems[0]}`] : []),
  ].slice(0, 4);
  return { headline, summary, findings, watchList };
}
