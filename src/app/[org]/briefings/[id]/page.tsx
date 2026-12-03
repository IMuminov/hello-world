import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { withOrg } from "@/db/client";
import { briefings } from "@/db/schema";
import { BriefingView } from "@/components/app/briefing-view";
import { PageHeader } from "@/components/ui/card";
import { fmtDate } from "@/lib/format";
import { requireOrg } from "@/lib/tenant";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BriefingPage({ params }: { params: Promise<{ org: string; id: string }> }) {
  const { org: slug, id } = await params;
  if (!UUID.test(id)) notFound();
  const ctx = await requireOrg(slug);
  const b = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const [row] = await tx.select().from(briefings).where(and(eq(briefings.orgId, ctx.org.id), eq(briefings.id, id))).limit(1);
    return row ?? null;
  });
  if (!b) notFound();
  return (
    <>
      <Link href={`/${slug}/briefings`} className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" aria-hidden />Latest briefing</Link>
      <PageHeader title={`Weekly Briefing, ${fmtDate(b.periodStart)} – ${fmtDate(b.periodEnd)}`} />
      <div className="max-w-4xl"><BriefingView b={b} slug={slug} /></div>
    </>
  );
}
