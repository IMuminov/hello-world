/**
 * Ask (Copilot, PLAN.md 5.6): questions in plain language, answered from the metrics layer with the figures, a
 * table or chart, and links to the screens behind them. Conversations are private to the person who asked.
 */
import Link from "next/link";
import { MessageSquarePlus, Trash2 } from "lucide-react";
import { withOrg } from "@/db/client";
import { blocksOf, copilotUsage, getConversation, limitsFor, listConversations, MAX_QUESTION_CHARS, traceOf } from "@/ai/copilot/conversations";
import { AskForm } from "@/components/app/ask-form";
import { AnswerText, ResultBlockView, TraceView } from "@/components/app/copilot";
import { Card, PageHeader } from "@/components/ui/card";
import { config } from "@/lib/config";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { one, type SP } from "@/lib/search-params";
import { FeatureLocked } from "@/components/app/billing";
import { hasFeature } from "@/billing/plans";
import { orgAccess } from "@/billing/access";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { dataCoverage } from "@/metrics/query";
import { askAction, deleteConversationAction } from "./actions";

/** Answers can take a while; let the server action run (PLAN.md 10.2). */
export const maxDuration = 120;

const SUGGESTIONS = [
  "Which five customers had the worst margin per mile last quarter?",
  "Why did cost per mile change last month?",
  "Which lanes lose money once the trip back is counted?",
  "How did revenue per mile trend over the last 12 months?",
  "Which dispatcher's trucks run the most empty miles?",
  "What should I fix first?",
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AskPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  if (!hasFeature(orgAccess(ctx), "copilot")) return (<><PageHeader title="Ask" /><FeatureLocked feature="copilot" slug={slug} title="Ask" /></>);
  const requested = one(sp.c);
  const cid = requested && UUID.test(requested) ? requested : null;

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const [list, conv, cov, usage] = await Promise.all([
      listConversations(tx, ctx.org.id, ctx.userId),
      cid ? getConversation(tx, ctx.org.id, ctx.userId, cid) : Promise.resolve(null),
      dataCoverage(tx),
      copilotUsage(tx, ctx.org.id, ctx.userId),
    ]);
    return { list, conv, cov, usage };
  });
  const { list, conv, cov, usage } = data;
  const limits = limitsFor(ctx.org.settings);
  const enabled = Boolean(config.anthropicKey);
  const remaining = Math.max(0, limits.dailyQuestions - usage.questionsToday);
  const disabledReason = !enabled
    ? "The copilot is not set up on this server yet (no Anthropic API key)."
    : remaining === 0 ? "You have reached today's question limit." : undefined;
  const action = askAction.bind(null, slug, conv?.conversation.id ?? null);
  const msgs = conv?.messages ?? [];

  return (
    <>
      <PageHeader
        title="Ask"
        description={<>Ask about your loads, lanes, customers, trucks, drivers and costs. Answers use the same figures as the dashboards{cov.last ? <> (loads through {fmtDate(cov.last)})</> : null} and link to the screens behind them.</>}
      />
      <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Conversations" className="space-y-1 text-sm">
          <Link href={`/${slug}/ask`} className={cn("flex items-center gap-2 rounded-md px-3 py-1.5 hover:bg-surface-2", !conv && "bg-surface-2 font-medium text-brand")}>
            <MessageSquarePlus className="h-4 w-4" aria-hidden />New question
          </Link>
          {list.length > 0 && <p className="px-3 pt-3 text-xs font-medium uppercase tracking-wide text-muted">Your conversations</p>}
          <ul className="max-h-[60vh] space-y-0.5 overflow-y-auto">
            {list.map((c) => (
              <li key={c.id}>
                <Link href={`/${slug}/ask?c=${c.id}`} className={cn("block rounded-md px-3 py-1.5 hover:bg-surface-2", c.id === conv?.conversation.id && "bg-surface-2 font-medium")} aria-current={c.id === conv?.conversation.id ? "page" : undefined}>
                  <span className="line-clamp-2">{c.title ?? "Untitled"}</span>
                  <span className="block text-xs text-muted">{fmtDateTime(c.updatedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <Card className="flex min-h-[60vh] flex-col">
          {conv && (
            <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
              <h2 className="truncate text-sm font-semibold">{conv.conversation.title}</h2>
              <form action={deleteConversationAction.bind(null, slug, conv.conversation.id)}>
                <button type="submit" className="inline-flex items-center gap-1 text-xs text-muted hover:text-bad"><Trash2 className="h-3.5 w-3.5" aria-hidden />Delete</button>
              </form>
            </div>
          )}
          <div className="flex-1 space-y-5 px-4 py-4">
            {msgs.length === 0 && (
              <div className="py-6 text-sm text-muted">
                <p className="font-medium text-text">What would you like to know?</p>
                <p className="mt-1 max-w-2xl">Ask in plain words, as you would ask an analyst. The copilot reads your metrics through the same definitions as the dashboards, shows the figures it used, and says so when your data cannot answer a question yet. It recommends; you decide.</p>
              </div>
            )}
            {msgs.map((m, i) => {
              const latest = i === msgs.length - 1;
              if (m.role === "user") {
                return <div key={m.id} className="ml-auto w-fit max-w-[85%] whitespace-pre-line rounded-lg bg-brand/10 px-3 py-2 text-sm">{m.content}</div>;
              }
              const t = traceOf(m);
              return (
                <div key={m.id} id={latest ? "latest" : undefined} className="space-y-3">
                  <AnswerText text={m.content} />
                  {blocksOf(m).map((b) => <ResultBlockView key={b.id} block={b} />)}
                  {t.unanswered && <p className="text-xs text-muted">Logged as a question your data cannot answer yet, so we know what to add.</p>}
                  <TraceView steps={t.steps} model={t.model} />
                </div>
              );
            })}
          </div>
          <div className="border-t border-border px-4 py-3">
            <AskForm
              key={`${conv?.conversation.id ?? "new"}-${msgs.length}`}
              action={action}
              suggestions={conv ? [] : SUGGESTIONS}
              disabled={Boolean(disabledReason)}
              disabledReason={disabledReason}
              maxLength={MAX_QUESTION_CHARS}
            />
            {enabled && <p className="mt-2 text-xs text-muted">{remaining} of {limits.dailyQuestions} questions left in the last 24 hours. Your conversations are visible only to you.</p>}
          </div>
        </Card>
      </div>
    </>
  );
}
