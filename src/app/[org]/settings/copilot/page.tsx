/**
 * Settings → Copilot (PLAN.md 10.2 and 10.4): this month's usage against the limits, and the questions the copilot
 * could not answer, which is the roadmap for new metrics and data sources.
 */
import { desc, eq } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { unansweredQuestions } from "@/db/schema";
import { copilotUsage, limitsFor } from "@/ai/copilot/conversations";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { config } from "@/lib/config";
import { fmtDateTime, fmtNum, fmtPct } from "@/lib/format";
import { requireOrg } from "@/lib/tenant";

export const metadata = { title: "Copilot" };

export default async function CopilotSettings({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org, "admin");
  const { usage, unanswered } = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => ({
    usage: await copilotUsage(tx, ctx.org.id, null),
    unanswered: await tx.select().from(unansweredQuestions).where(eq(unansweredQuestions.orgId, ctx.org.id)).orderBy(desc(unansweredQuestions.createdAt)).limit(100),
  }));
  const limits = limitsFor(ctx.org.settings);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Usage this month" description="The copilot is included in your plan up to a monthly allowance, so one busy month cannot run up a bill. Ask Deep Cluster to raise it if you need more." />
        <CardBody className="grid gap-4 text-sm sm:grid-cols-3">
          <div><p className="text-xs text-muted">Tokens used</p><p className="num text-lg font-semibold">{fmtNum(usage.monthTokens)}</p><p className="text-xs text-muted">{fmtPct(usage.monthTokens / Math.max(1, limits.monthlyTokens), 0)} of {fmtNum(limits.monthlyTokens)}</p></div>
          <div><p className="text-xs text-muted">Questions per person</p><p className="num text-lg font-semibold">{fmtNum(limits.dailyQuestions)}</p><p className="text-xs text-muted">in any 24 hours</p></div>
          <div><p className="text-xs text-muted">Status</p><p className="text-lg font-semibold">{config.anthropicKey ? "On" : "Not set up"}</p><p className="text-xs text-muted">{config.anthropicKey ? `Model ${config.aiModelMain}` : "No Anthropic API key on this server"}</p></div>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Questions it could not answer" description="When your data or our metrics cannot answer a question, the copilot says so and logs it here. We use this list to decide which metrics and connections to add next." />
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Question</th><th className="px-4 py-2">Why not</th><th className="px-4 py-2">Would need</th></tr></thead>
          <tbody>
            {unanswered.length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-muted">None yet.</td></tr>}
            {unanswered.map((u) => (
              <tr key={u.id} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-4 py-2 text-muted">{fmtDateTime(u.createdAt)}</td>
                <td className="px-4 py-2">{u.question}</td>
                <td className="px-4 py-2 text-muted">{u.reason ?? "—"}</td>
                <td className="px-4 py-2 text-muted">{u.missing ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
