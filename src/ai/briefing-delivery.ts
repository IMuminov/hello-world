/**
 * Emailing a briefing to the organisation's members who have not turned it off (notification_prefs). A briefing is
 * emailed once: emailed_at is set after sending, and a later regeneration of the same week does not send it again.
 */
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { briefings, memberships, notificationPrefs, user } from "@/db/schema";
import { config } from "@/lib/config";
import { sendEmail, type Mailer } from "@/lib/email";
import { briefingContent, briefingSnapshot, type StoredBriefing } from "./briefing";
import { renderBriefingEmail } from "./briefing-email";

export async function emailBriefing(tx: Tx, b: StoredBriefing, slug: string, mailer: Mailer = sendEmail) {
  if (b.emailedAt) return { sent: 0, failed: 0, skipped: true };
  const rows = await tx
    .select({ email: user.email, wants: notificationPrefs.weeklyBriefing })
    .from(memberships)
    .innerJoin(user, eq(user.id, memberships.userId))
    .leftJoin(notificationPrefs, and(eq(notificationPrefs.orgId, memberships.orgId), eq(notificationPrefs.userId, memberships.userId)))
    .where(eq(memberships.orgId, b.orgId));
  // No preference row means the default: emails on.
  const to = rows.filter((r) => r.wants !== false && r.email).map((r) => r.email);
  let sent = 0, failed = 0;
  const content = briefingContent(b), snapshot = briefingSnapshot(b);
  for (const email of to) {
    const r = await mailer(renderBriefingEmail({ to: email, content, snapshot, appUrl: config.appUrl, slug, briefingId: b.id }));
    if (r.ok) sent++; else { failed++; console.warn(`Briefing email to a member of ${slug} failed: ${r.error}`); }
  }
  if (sent > 0 || to.length === 0) await tx.update(briefings).set({ emailedAt: new Date(), emailedTo: sent }).where(eq(briefings.id, b.id));
  return { sent, failed, skipped: false };
}
