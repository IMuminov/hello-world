import Link from "next/link";
import { notFound } from "next/navigation";
import { withOrg } from "@/db/client";
import { ActionForm } from "@/components/app/forms";
import { SupportStatus, SupportThread } from "@/components/app/support";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { getSupportRequest, SUPPORT_CATEGORIES, type SupportCategory } from "@/lib/support";
import { requireOrg } from "@/lib/tenant";
import { replyAction, resolveAction } from "../actions";

export const metadata = { title: "Support request" };

export default async function SupportRequestPage({ params, searchParams }: { params: Promise<{ org: string; id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { org: slug, id } = await params;
  const { sent } = await searchParams;
  const ctx = await requireOrg(slug);
  const r = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => getSupportRequest(tx, id, { userId: ctx.userId, all: can.grantOperatorAccess(ctx.role) }));
  if (!r) notFound();
  return (
    <div className="max-w-3xl">
      <p className="mb-2 text-sm"><Link href={`/${slug}/support`} className="text-brand">← Support</Link></p>
      <PageHeader
        title={r.subject}
        description={<span className="inline-flex flex-wrap items-center gap-2"><SupportStatus status={r.status} /> {SUPPORT_CATEGORIES[r.category as SupportCategory] ?? r.category} · opened {fmtDateTime(r.createdAt)}{r.priority === "priority" ? " · priority support" : ""}</span>}
        actions={r.status !== "resolved" && !ctx.viaOperatorGrant ? <form action={resolveAction.bind(null, slug, r.id)}><Button variant="secondary" size="sm">Mark resolved</Button></form> : undefined}
      />
      {sent && <p role="status" className="mb-4 rounded-md border border-brand/30 bg-brand/5 px-3 py-2 text-sm">Thanks, your request is with our team. We will reply here and by email.</p>}
      <SupportThread messages={r.messages} fmt={fmtDateTime} />
      {!ctx.viaOperatorGrant && (
        <Card className="mt-5">
          <CardHeader title={r.status === "resolved" ? "Reopen with a reply" : "Reply"} />
          <ActionForm action={replyAction.bind(null, slug, r.id)} submit="Send reply" pendingLabel="Sending…" className="p-4">
            <Textarea name="body" required rows={4} aria-label="Your reply" />
          </ActionForm>
        </Card>
      )}
    </div>
  );
}
