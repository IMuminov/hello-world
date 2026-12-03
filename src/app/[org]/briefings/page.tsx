/** Weekly Briefings (PLAN.md 5.5): the latest one in full, earlier weeks, and the user's email preference. */
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { briefings, notificationPrefs } from "@/db/schema";
import { briefingContent } from "@/ai/briefing";
import { BriefingView } from "@/components/app/briefing-view";
import { ActionForm } from "@/components/app/forms";
import { ActionButton } from "@/components/app/insight-controls";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { fmtDate } from "@/lib/format";
import { atLeast } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { generateBriefingAction, setBriefingEmailAction } from "./actions";

export default async function BriefingsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const { list, wants } = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const list = await tx.select().from(briefings).where(eq(briefings.orgId, ctx.org.id)).orderBy(desc(briefings.periodEnd)).limit(26);
    const [pref] = await tx.select().from(notificationPrefs).where(and(eq(notificationPrefs.orgId, ctx.org.id), eq(notificationPrefs.userId, ctx.userId))).limit(1);
    return { list, wants: pref?.weeklyBriefing ?? true };
  });
  const latest = list[0];
  const canGenerate = atLeast(ctx.role, "admin") && (!ctx.org.isDemo || ctx.isOperator);

  return (
    <>
      <PageHeader
        title="Weekly Briefing"
        description="A one-page summary of last week: the headline numbers against the week before, the problems worth acting on and what to do about them. Written every Monday morning and emailed to your team."
        actions={canGenerate ? <ActionButton action={generateBriefingAction.bind(null, slug)} label="Write this week's now" pendingLabel="Writing…" /> : undefined}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_16rem]">
        <div>
          {latest ? <BriefingView b={latest} slug={slug} /> : (
            <EmptyState title="No briefing yet">
              The first briefing is written on the Monday after your loads are imported. It needs at least one full week of loads.
            </EmptyState>
          )}
        </div>
        <div className="space-y-4">
          <Card id="email">
            <CardHeader title="Email" />
            <CardBody>
              <ActionForm action={setBriefingEmailAction.bind(null, slug)} submit="Save">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="weeklyBriefing" defaultChecked={wants} /> Email me the briefing every Monday
                </label>
              </ActionForm>
              {ctx.org.isDemo && <p className="mt-2 text-xs text-muted">The demo fleet&apos;s briefings are not emailed.</p>}
            </CardBody>
          </Card>
          {list.length > 1 && (
            <Card>
              <CardHeader title="Earlier weeks" />
              <CardBody>
                <ul className="space-y-2 text-sm">
                  {list.slice(1).map((b) => (
                    <li key={b.id}>
                      <Link href={`/${slug}/briefings/${b.id}`} className="font-medium text-brand">{fmtDate(b.periodStart)} – {fmtDate(b.periodEnd)}</Link>
                      <p className="line-clamp-2 text-xs text-muted">{briefingContent(b).headline}</p>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
