"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { conversations } from "@/db/schema";
import { claudeModel } from "@/ai/copilot/agent";
import { askCopilot } from "@/ai/copilot/conversations";
import { config } from "@/lib/config";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { requireFeature } from "@/billing/access";

export type AskState = { error?: string; question?: string } | null;

export async function askAction(slug: string, conversationId: string | null, _: AskState, form: FormData): Promise<AskState> {
  const ctx = await requireOrg(slug);
  const question = String(form.get("question") ?? "");
  if (!can.askCopilot(ctx.role)) return { error: "Your role cannot use the copilot.", question };
  try { requireFeature(ctx, "copilot"); } catch (e) { return { error: (e as Error).message, question }; }
  if (!config.anthropicKey) return { error: "The copilot is not set up on this server yet (no Anthropic API key).", question };
  const r = await askCopilot({
    orgId: ctx.org.id, slug, userId: ctx.userId, role: ctx.role, company: ctx.org.name, settings: ctx.org.settings,
    conversationId, question, model: claudeModel(),
  });
  if (!r.ok) return { error: r.error, question };
  revalidatePath(`/${slug}/ask`);
  redirect(`/${slug}/ask?c=${r.conversationId}#latest`);
}

export async function deleteConversationAction(slug: string, id: string) {
  const ctx = await requireOrg(slug);
  await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) =>
    tx.delete(conversations).where(and(eq(conversations.id, id), eq(conversations.orgId, ctx.org.id), eq(conversations.userId, ctx.userId))));
  revalidatePath(`/${slug}/ask`);
  redirect(`/${slug}/ask`);
}
