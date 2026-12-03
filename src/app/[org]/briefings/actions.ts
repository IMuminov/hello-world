"use server";
import { revalidatePath } from "next/cache";
import { sql } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { notificationPrefs } from "@/db/schema";
import { generateBriefing } from "@/ai/briefing";
import { runInsights } from "@/insights/engine";
import { audit } from "@/lib/audit";
import { atLeast } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";

type State = { ok?: string; error?: string } | null;

/** Re-check insights and write this week's briefing now (it is otherwise written on Monday morning). Not emailed. */
export async function generateBriefingAction(slug: string, _: State): Promise<State> {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) return { error: "The demo account is read-only. Set up your own company to get briefings." };
  if (!atLeast(ctx.role, "admin")) return { error: "Only admins and owners can write the briefing early. It arrives every Monday." };
  const b = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    await runInsights(tx, ctx.org.id, { trigger: "manual" });
    return generateBriefing(tx, ctx.org.id, ctx.org.name);
  });
  if (!b) return { error: "No loads yet: import a load export first." };
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "briefing.generated", "briefing", b.id, { generator: b.generator });
  revalidatePath(`/${slug}/briefings`, "layout");
  return { ok: `Written for ${b.periodStart} to ${b.periodEnd}${b.generator === "template" ? " (from the template)" : ""}.` };
}

export async function setBriefingEmailAction(slug: string, _: State, form: FormData): Promise<State> {
  const ctx = await requireOrg(slug);
  const on = form.get("weeklyBriefing") === "on";
  await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) =>
    tx.insert(notificationPrefs).values({ orgId: ctx.org.id, userId: ctx.userId, weeklyBriefing: on })
      .onConflictDoUpdate({ target: [notificationPrefs.orgId, notificationPrefs.userId], set: { weeklyBriefing: on, updatedAt: sql`now()` } }));
  revalidatePath(`/${slug}/briefings`);
  return { ok: on ? "You will get the briefing by email every Monday." : "You will no longer get the briefing by email." };
}
