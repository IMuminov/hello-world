/**
 * Support reply-time targets in business hours (src/content/site.ts): one business day, or four business hours with
 * priority support, counting Monday to Friday, 7 am to 6 pm Central. No public holidays yet.
 */
const TZ = "America/Chicago";
const OPEN_H = 7, CLOSE_H = 18;
const STEP_MIN = 15;
const BUSINESS_MINUTES = { normal: (CLOSE_H - OPEN_H) * 60, priority: 4 * 60 } as const;
const localParts = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", hourCycle: "h23" });

export function inBusinessHours(t: Date) {
  const parts = localParts.formatToParts(t);
  const wd = parts.find((p) => p.type === "weekday")!.value;
  const h = Number(parts.find((p) => p.type === "hour")!.value);
  return wd !== "Sat" && wd !== "Sun" && h >= OPEN_H && h < CLOSE_H;
}

/** When the first reply is due after the customer wrote at `from`. Walks in 15-minute steps (a few hundred at most). */
export function replyDueAt(from: Date, priority: string): Date {
  let need = BUSINESS_MINUTES[priority === "priority" ? "priority" : "normal"];
  // Start at the next step boundary, so a request at 9:07 counts from 9:15.
  let t = Math.ceil(from.getTime() / (STEP_MIN * 60_000)) * STEP_MIN * 60_000;
  while (need > 0) {
    if (inBusinessHours(new Date(t))) need -= STEP_MIN;
    t += STEP_MIN * 60_000;
  }
  return new Date(t);
}
