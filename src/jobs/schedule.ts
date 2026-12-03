/**
 * When each organisation's scheduled work is due, in its own time zone (PLAN.md 5.5):
 * - Insights: every night from 03:00 local time, once per local day.
 * - Weekly Briefing: Monday from 06:00 local time, for the latest complete week of data, once. If the worker was
 *   down on Monday morning it catches up until the end of Tuesday; after that the week is skipped rather than sent late.
 * Pure, so it is unit-tested directly; the worker's hourly tick calls it.
 */
import { latestComplete } from "@/metrics/period";

export const INSIGHTS_LOCAL_HOUR = 3;
export const BRIEFING_LOCAL_HOUR = 6;

export type OrgScheduleState = {
  timeZone: string;
  /** Last delivery date with data, or null with no loads. */
  dataThrough: string | null;
  lastInsightRunAt: Date | null;
  /** periodEnd of briefings already written (ISO dates). */
  briefedWeeks: Set<string>;
};

/** Local calendar date (YYYY-MM-DD), ISO weekday (1 = Monday) and hour in a time zone. */
export function localParts(at: Date, timeZone: string) {
  let tz = timeZone;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); } catch { tz = "America/Chicago"; }
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday!) + 1;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday, hour: Number(parts.hour) };
}

export function dueJobs(now: Date, s: OrgScheduleState): { insights: boolean; briefing: { weekEnd: string } | null } {
  if (!s.dataThrough) return { insights: false, briefing: null };
  const local = localParts(now, s.timeZone);
  const lastRunDay = s.lastInsightRunAt ? localParts(s.lastInsightRunAt, s.timeZone).date : null;
  const insights = local.hour >= INSIGHTS_LOCAL_HOUR && lastRunDay !== local.date;
  const inWindow = (local.weekday === 1 && local.hour >= BRIEFING_LOCAL_HOUR) || local.weekday === 2;
  const week = latestComplete("week", s.dataThrough);
  const briefing = inWindow && !s.briefedWeeks.has(week.to) ? { weekEnd: week.to } : null;
  return { insights, briefing };
}
