"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { withOrg } from "@/db/client";
import { insights } from "@/db/schema";
import { runInsights } from "@/insights/engine";
import { DISMISS_REASONS, INSIGHT_STATUSES, type InsightStatus } from "@/insights/types";
import { audit } from "@/lib/audit";
import { atLeast, can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";

type State = { ok?: string; error?: string } | null;

const DEMO_READ_ONLY = "The demo account is read-only. Set up your own company to track insights.";

export async function updateInsightStatusAction(slug: string, id: string, _: State, form: FormData): Promise<State> {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) return { error: DEMO_READ_ONLY };
  if (!can.updateInsight(ctx.role)) return { error: "Viewers cannot change insights. Ask an admin for member access." };
  const status = String(form.get("status") ?? "") as InsightStatus;
  if (!INSIGHT_STATUSES.includes(status)) return { error: "Unknown status." };
  const code = String(form.get("reason") ?? "").trim();
  const note = String(form.get("note") ?? "").trim().slice(0, 500);
  if (status === "dismissed" && !DISMISS_REASONS.some((r) => r.code === code)) return { error: "Choose why you are dismissing it." };
  if (status === "dismissed" && code === "other" && !note) return { error: "Say briefly why you are dismissing it." };
  // Stored as "code: note" so the engine can read the code (engine.ts, dismissal feedback).
  const statusReason = status === "dismissed" ? (note ? `${code}: ${note}` : code) : note || null;

  const result = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const [cur] = await tx.select().from(insights).where(and(eq(insights.orgId, ctx.org.id), eq(insights.id, id))).limit(1);
    if (!cur) return { error: "Insight not found." };
    if (cur.status === status && !note) return { ok: "No change." };
    await tx.update(insights).set({
      status, statusReason, statusChangedBy: ctx.userName, statusChangedAt: new Date(),
      dismissedImpactCents: status === "dismissed" ? cur.monthlyImpactCents : cur.dismissedImpactCents,
      doneImpactCents: status === "done" ? cur.monthlyImpactCents : status === "open" ? null : cur.doneImpactCents,
    }).where(eq(insights.id, id));
    return { ok: status === "dismissed" ? "Dismissed. It will only come back if it gets much worse." : status === "done" ? "Marked done. The savings will be tracked from the next run." : "Updated.", from: cur.status };
  });
  if (result.error) return result;
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "insight.status_changed", "insight", id, { from: result.from, to: status, reason: statusReason });
  revalidatePath(`/${slug}`, "layout");
  return { ok: result.ok };
}

export async function runInsightsAction(slug: string, _: State): Promise<State> {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) return { error: DEMO_READ_ONLY };
  if (!atLeast(ctx.role, "admin")) return { error: "Only admins and owners can run the Insight Engine by hand. It also runs every night." };
  const r = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => runInsights(tx, ctx.org.id, { trigger: "manual" }));
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "insights.run", "organization", ctx.org.id, { found: r.found, created: r.created, resolved: r.resolved });
  revalidatePath(`/${slug}`, "layout");
  if (r.errors.length) return { error: `Checked, but ${r.errors.length} detector${r.errors.length === 1 ? "" : "s"} failed: ${r.errors.map((e) => e.detector).join(", ")}.` };
  return { ok: `Checked in ${(r.ms / 1000).toFixed(1)} s: ${r.found} problems found, ${r.created} new, ${r.resolved} no longer found.` };
}
