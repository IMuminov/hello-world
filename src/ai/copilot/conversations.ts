/**
 * Copilot conversations (PLAN.md 10.2 and 10.4): usage limits, conversation history, storing each answer with its
 * result blocks and tool trace, token usage in ai_usage, and the unanswered-question log.
 *
 * Every database step runs in its own withOrg() for the asking user's organisation; the model call happens between
 * them, so no transaction stays open while Claude works.
 */
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { withOrg, type Tx } from "@/db/client";
import { aiUsage, conversations, messages, unansweredQuestions } from "@/db/schema";
import { config } from "@/lib/config";
import type { Role } from "@/lib/permissions";
import { dataCoverage } from "@/metrics/query";
import { runCopilot, type CopilotModel, type CopilotResult, type HistoryTurn } from "./agent";
import type { ResultBlock, TraceStep } from "./blocks";

export type AskInput = {
  orgId: string;
  slug: string;
  userId: string;
  role: Role;
  company: string;
  /** Organisation settings: copilotMonthlyTokens and copilotDailyQuestions override the defaults. */
  settings?: Record<string, unknown>;
  conversationId?: string | null;
  question: string;
  model: CopilotModel;
  now?: Date;
};

export type AskResult =
  | { ok: true; conversationId: string; messageId: string; result: CopilotResult | null }
  | { ok: false; error: string; conversationId?: string };

export const MAX_QUESTION_CHARS = 1000;
const HISTORY_TURNS = 6;

// ---------------------------------------------------------------------------------------------------------------
// Limits
// ---------------------------------------------------------------------------------------------------------------
export type Limits = { monthlyTokens: number; dailyQuestions: number };

export function limitsFor(settings: Record<string, unknown> = {}): Limits {
  const n = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
  return { monthlyTokens: n(settings.copilotMonthlyTokens, config.copilotMonthlyTokens), dailyQuestions: n(settings.copilotDailyQuestions, config.copilotDailyQuestions) };
}

const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

export async function copilotUsage(tx: Tx, orgId: string, userId: string | null, now = new Date()) {
  const [tokens] = await tx.select({ n: sql<number>`coalesce(sum(${aiUsage.inputTokens} + ${aiUsage.outputTokens}), 0)::float8` })
    .from(aiUsage).where(and(eq(aiUsage.orgId, orgId), eq(aiUsage.feature, "copilot"), gte(aiUsage.createdAt, monthStart(now))));
  let questions = 0;
  if (userId) {
    const [q] = await tx.select({ n: sql<number>`count(*)::int` }).from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(and(eq(messages.orgId, orgId), eq(conversations.userId, userId), eq(messages.role, "user"), gte(messages.createdAt, new Date(now.getTime() - 86_400_000))));
    questions = q?.n ?? 0;
  }
  return { monthTokens: tokens?.n ?? 0, questionsToday: questions };
}

export function limitError(usage: { monthTokens: number; questionsToday: number }, limits: Limits): string | null {
  if (usage.questionsToday >= limits.dailyQuestions) return `You have asked ${limits.dailyQuestions} questions in the last 24 hours, the most allowed. Try again later.`;
  if (usage.monthTokens >= limits.monthlyTokens) return "Your company has used this month's copilot allowance. It resets on the 1st; an admin can ask Deep Cluster to raise it.";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------------------------------------------
type StoredAnswer = { blocks: ResultBlock[]; trace: TraceStep[]; outcome: string; model: string | null; unanswerable: CopilotResult["unanswerable"] };

export async function askCopilot(input: AskInput): Promise<AskResult> {
  const question = input.question.trim().slice(0, MAX_QUESTION_CHARS);
  if (!question) return { ok: false, error: "Type a question first." };
  const tenant = { orgId: input.orgId, userId: input.userId };
  const now = input.now ?? new Date();

  // 1. Limits, the conversation, the question and the history, in one transaction.
  const prep = await withOrg(tenant, async (tx) => {
    const err = limitError(await copilotUsage(tx, input.orgId, input.userId, now), limitsFor(input.settings));
    if (err) return { error: err } as const;
    let conversationId = input.conversationId ?? null;
    if (conversationId) {
      const [c] = await tx.select({ id: conversations.id }).from(conversations)
        .where(and(eq(conversations.id, conversationId), eq(conversations.orgId, input.orgId), eq(conversations.userId, input.userId))).limit(1);
      if (!c) return { error: "That conversation was not found." } as const;
    } else {
      const [c] = await tx.insert(conversations).values({ orgId: input.orgId, userId: input.userId, title: titleFor(question) }).returning({ id: conversations.id });
      conversationId = c!.id;
    }
    const prior = await tx.select({ role: messages.role, content: messages.content, blocks: messages.blocks }).from(messages)
      .where(eq(messages.conversationId, conversationId)).orderBy(desc(messages.createdAt)).limit(HISTORY_TURNS * 2);
    await tx.insert(messages).values({ orgId: input.orgId, conversationId, role: "user", content: question });
    const coverage = await dataCoverage(tx);
    return { conversationId, history: historyFrom(prior.reverse()), coverage } as const;
  });
  if ("error" in prep) return { ok: false, error: prep.error!, conversationId: input.conversationId ?? undefined };
  const { conversationId, history, coverage } = prep;

  // 2. The answer. No data yet: say so without calling the model.
  let result: CopilotResult | null = null;
  let content: string;
  let stored: StoredAnswer;
  if (!coverage.first || !coverage.last) {
    content = "There are no loads in your account yet, so I have nothing to analyse. Import a load export under Data → Imports, or explore the demo fleet, then ask again.";
    stored = { blocks: [], trace: [], outcome: "no_data", model: null, unanswerable: null };
  } else {
    try {
      result = await runCopilot({
        question, history, company: input.company, model: input.model, now,
        ctx: { slug: input.slug, role: input.role, coverage: { first: coverage.first, last: coverage.last }, run: (fn) => withOrg(tenant, fn) },
      });
      content = result.answer;
      stored = { blocks: result.blocks, trace: result.trace, outcome: result.outcome, model: result.usage.at(-1)?.model ?? null, unanswerable: result.unanswerable };
    } catch (e) {
      console.error("copilot failed", e);
      content = "Something went wrong while I was working on that, and no answer was produced. Please try again in a minute.";
      stored = { blocks: [], trace: [], outcome: "error", model: null, unanswerable: null };
    }
  }

  // 3. Store the answer, usage and any unanswered question.
  const messageId = await withOrg(tenant, async (tx) => {
    const [m] = await tx.insert(messages).values({
      orgId: input.orgId, conversationId, role: "assistant", content,
      blocks: stored.blocks as unknown[],
      toolTrace: [{ outcome: stored.outcome, model: stored.model, unanswerable: stored.unanswerable }, ...stored.trace] as unknown[],
    }).returning({ id: messages.id });
    if (result?.usage.length) {
      await tx.insert(aiUsage).values(result.usage.map((u) => ({ orgId: input.orgId, feature: "copilot", model: u.model, inputTokens: u.inputTokens, outputTokens: u.outputTokens })));
    }
    if (stored.unanswerable) {
      await tx.insert(unansweredQuestions).values({ orgId: input.orgId, question, reason: stored.unanswerable.reason, missing: stored.unanswerable.missing, userId: input.userId, conversationId });
    }
    await tx.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, conversationId));
    return m!.id;
  });
  return { ok: true, conversationId, messageId, result };
}

function titleFor(q: string) {
  const one = q.replace(/\s+/g, " ").trim();
  return one.length > 80 ? `${one.slice(0, 77)}…` : one;
}

/** Earlier turns as plain text, noting which tables or charts were shown so follow-ups can refer to them. */
function historyFrom(rows: { role: string; content: string; blocks: unknown[] | null }[]): HistoryTurn[] {
  const out: HistoryTurn[] = [];
  for (const r of rows) {
    const role = r.role === "assistant" ? "assistant" : "user";
    const shown = ((r.blocks ?? []) as ResultBlock[]).map((b) => `${b.title} (${b.subtitle})`);
    const content = shown.length ? `${r.content}\n[Shown under this answer: ${shown.join("; ")}]` : r.content;
    // The API needs alternating turns; merge if a previous attempt left two of the same in a row.
    const last = out.at(-1);
    if (last && last.role === role) last.content += `\n\n${content}`;
    else out.push({ role, content });
  }
  if (out[0]?.role === "assistant") out.shift();
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------------------
export async function listConversations(tx: Tx, orgId: string, userId: string, limit = 30) {
  return tx.select().from(conversations).where(and(eq(conversations.orgId, orgId), eq(conversations.userId, userId)))
    .orderBy(desc(conversations.updatedAt)).limit(limit);
}

export async function getConversation(tx: Tx, orgId: string, userId: string, id: string) {
  const [c] = await tx.select().from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.orgId, orgId), eq(conversations.userId, userId))).limit(1);
  if (!c) return null;
  const rows = await tx.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt));
  return { conversation: c, messages: rows };
}

export type StoredMessage = typeof messages.$inferSelect;
export const blocksOf = (m: StoredMessage) => (m.blocks ?? []) as ResultBlock[];
export const traceOf = (m: StoredMessage) => {
  const [head, ...steps] = (m.toolTrace ?? []) as [{ outcome?: string; model?: string | null; unanswerable?: unknown } | undefined, ...TraceStep[]];
  return { outcome: head?.outcome ?? null, model: head?.model ?? null, unanswered: Boolean(head?.unanswerable), steps };
};
