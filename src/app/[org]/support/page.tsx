import Link from "next/link";
import { withOrg } from "@/db/client";
import { ActionForm } from "@/components/app/forms";
import { SupportStatus } from "@/components/app/support";
import { Card, CardHeader, PageHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { SUPPORT_EMAIL, SUPPORT_HOURS, SUPPORT_RESPONSE } from "@/content/site";
import { fmtDateTime } from "@/lib/format";
import { can } from "@/lib/permissions";
import { listSupportRequests, priorityFor, SUPPORT_CATEGORIES } from "@/lib/support";
import { requireOrg } from "@/lib/tenant";
import { createRequestAction } from "./actions";

export const metadata = { title: "Support" };

export default async function SupportPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<{ from?: string; category?: string; subject?: string }> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const all = can.grantOperatorAccess(ctx.role);
  const requests = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => listSupportRequests(tx, { userId: ctx.userId, all }));
  const priority = priorityFor(ctx.org.plan) === "priority";
  const category = sp.category && sp.category in SUPPORT_CATEGORIES ? sp.category : "question";
  return (
    <>
      <PageHeader
        title="Support"
        description={<>Help with set-up, connections, mappings and the numbers is included in your plan. We answer {SUPPORT_HOURS}; first reply within {priority ? SUPPORT_RESPONSE.priority : SUPPORT_RESPONSE.standard}. Many answers are already in the <Link className="text-brand" href="/help" target="_blank">help center</Link>.</>}
      />
      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Ask for help" description="Say what you were trying to do and what happened. We can see the page you came from, not your data; if we need to look at your account we will ask you to grant access." />
          {ctx.viaOperatorGrant ? (
            <p className="p-4 text-sm text-muted">You are in this account as an operator. Answer requests from the Operator Console.</p>
          ) : (
            <ActionForm action={createRequestAction.bind(null, slug)} submit="Send to support" pendingLabel="Sending…" className="space-y-4 p-4">
              <input type="hidden" name="pageUrl" value={sp.from ?? ""} />
              <Field label="What is it about?">
                <Select name="category" defaultValue={category} className="w-full">
                  {Object.entries(SUPPORT_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </Select>
              </Field>
              <Field label="Subject"><Input name="subject" required minLength={3} maxLength={200} defaultValue={sp.subject ?? ""} placeholder="For example: fuel card units do not match our trucks" /></Field>
              <Field label="Details" hint={sp.from ? `We will see that you came from ${sp.from}.` : undefined}>
                <Textarea name="body" required minLength={10} rows={7} placeholder="What were you trying to do? What did you expect, and what happened instead?" />
              </Field>
            </ActionForm>
          )}
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title={all ? "Your company's requests" : "Your requests"} description={`Or email ${SUPPORT_EMAIL}.`} />
          <ul className="divide-y divide-border text-sm">
            {requests.length === 0 && <li className="px-4 py-6 text-center text-muted">No requests yet.</li>}
            {requests.map((r) => (
              <li key={r.id} className="px-4 py-3">
                <Link href={`/${slug}/support/${r.id}`} className="font-medium text-brand hover:underline">{r.subject}</Link>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <SupportStatus status={r.status} />
                  <span>{fmtDateTime(r.updatedAt)}</span>
                  <span>{r.messages} message{r.messages === 1 ? "" : "s"}</span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
