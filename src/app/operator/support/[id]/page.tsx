import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Logo } from "@/components/app/logo";
import { ActionForm } from "@/components/app/forms";
import { SupportStatus, SupportThread } from "@/components/app/support";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Select, Textarea } from "@/components/ui/input";
import { fmtDateTime } from "@/lib/format";
import { replyDueAt, staffRequest, SUPPORT_CATEGORIES, type SupportCategory } from "@/lib/support";
import { requireUser } from "@/lib/tenant";
import { supportReplyAction, supportStatusAction } from "../../actions";

export const metadata = { title: "Support request" };

export default async function OperatorSupportRequest({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!user.isOperator) redirect("/app");
  const { id } = await params;
  const r = await staffRequest(id);
  if (!r) notFound();
  const due = r.status === "open" ? replyDueAt(r.lastCustomerAt, r.priority) : null;
  return (
    <div className="mx-auto max-w-3xl px-6 py-6">
      <div className="mb-6 flex items-center justify-between"><Logo /><Link href="/operator" className="text-sm text-brand">← Operator console</Link></div>
      <PageHeader
        title={r.subject}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <SupportStatus status={r.status} staffView />
            {r.priority === "priority" && <Badge tone="warn">Priority</Badge>}
            {r.orgName} ({r.orgPlan}) · {r.requester ? `${r.requester.name} <${r.requester.email}>` : "unknown user"} · {SUPPORT_CATEGORIES[r.category as SupportCategory] ?? r.category}
            {r.pageUrl && <> · from <code className="text-xs">{r.pageUrl}</code></>}
            {due && <> · reply due {fmtDateTime(due)}</>}
          </span>
        }
        actions={
          <form key={r.status} action={supportStatusAction.bind(null, r.id)} className="flex items-center gap-1">
            <Select name="status" defaultValue={r.status} className="h-8 text-xs" aria-label="Status">
              <option value="open">Waiting on us</option><option value="answered">Waiting on customer</option><option value="resolved">Resolved</option>
            </Select>
            <Button size="sm" variant="secondary">Set</Button>
          </form>
        }
      />
      <SupportThread messages={r.messages} fmt={fmtDateTime} />
      <Card className="mt-5">
        <CardHeader title="Reply to the customer" description="Shown in their Support page and emailed to the person who asked. To look at their data, ask them to grant access from Settings → Deep Cluster access." />
        <ActionForm action={supportReplyAction.bind(null, r.id)} submit="Send reply" pendingLabel="Sending…" className="space-y-3 p-4">
          <Textarea name="body" required rows={6} aria-label="Reply" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="resolve" /> Mark resolved</label>
        </ActionForm>
      </Card>
    </div>
  );
}
