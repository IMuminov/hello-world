"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createSupportRequest, customerReply, customerResolve } from "@/lib/support";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";

type State = { ok?: string; error?: string } | null;

/** Anyone in the organisation can ask for help, on every plan and in read-only accounts too. */
async function ctxFor(slug: string) {
  const c = await requireOrg(slug);
  return { ctx: { orgId: c.org.id, userId: c.userId, userName: c.userName, viaOperatorGrant: c.viaOperatorGrant }, all: can.grantOperatorAccess(c.role), viaOperatorGrant: c.viaOperatorGrant };
}

export async function createRequestAction(slug: string, _: State, form: FormData): Promise<State> {
  let id: string;
  try {
    const { ctx, viaOperatorGrant } = await ctxFor(slug);
    if (viaOperatorGrant) return { error: "Operators answer requests from the Operator Console." };
    const r = await createSupportRequest(ctx, {
      subject: String(form.get("subject") ?? ""), category: String(form.get("category") ?? "question") as "question",
      body: String(form.get("body") ?? ""), pageUrl: (form.get("pageUrl") as string) || null,
    });
    id = r.id;
  } catch (e) {
    return { error: e instanceof z.ZodError ? e.issues[0]!.message : (e as Error).message };
  }
  revalidatePath(`/${slug}/support`);
  redirect(`/${slug}/support/${id}?sent=1`);
}

export async function replyAction(slug: string, id: string, _: State, form: FormData): Promise<State> {
  try {
    const { ctx, all, viaOperatorGrant } = await ctxFor(slug);
    if (viaOperatorGrant) return { error: "Operators answer requests from the Operator Console." };
    await customerReply(ctx, id, String(form.get("body") ?? ""), { all });
    revalidatePath(`/${slug}/support/${id}`);
    return { ok: "Sent. We will reply here and by email." };
  } catch (e) {
    return { error: e instanceof z.ZodError ? e.issues[0]!.message : (e as Error).message };
  }
}

export async function resolveAction(slug: string, id: string) {
  const { ctx, all } = await ctxFor(slug);
  await customerResolve(ctx, id, { all });
  revalidatePath(`/${slug}/support/${id}`);
  revalidatePath(`/${slug}/support`);
}
