"use server";
/** Operator console actions: billing changes Deep Cluster staff make without touching the database. Logged. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { extendPilot, setManualPlan } from "@/billing/service";
import { requireUser } from "@/lib/tenant";
import { staffReply, staffSetStatus } from "@/lib/support";

async function operator() {
  const u = await requireUser();
  if (!u.isOperator) throw new Error("Operators only.");
  return u;
}

export async function extendPilotAction(orgId: string, form: FormData) {
  const u = await operator();
  const days = z.coerce.number().int().min(1).max(180).parse(form.get("days"));
  await extendPilot(orgId, days, u.id);
  revalidatePath("/operator");
}

export async function manualPlanAction(orgId: string, form: FormData) {
  const u = await operator();
  const d = z.object({ plan: z.enum(["starter", "growth", "scale", "enterprise"]), until: z.iso.date() }).parse(Object.fromEntries(form));
  await setManualPlan(orgId, d.plan, new Date(`${d.until}T23:59:59Z`), u.id);
  revalidatePath("/operator");
}

type State = { ok?: string; error?: string } | null;

export async function supportReplyAction(id: string, _: State, form: FormData): Promise<State> {
  try {
    const u = await operator();
    const r = await staffReply(id, { userId: u.id, name: u.name }, String(form.get("body") ?? ""), { resolve: form.get("resolve") === "on" });
    revalidatePath(`/operator/support/${id}`);
    revalidatePath("/operator");
    return { ok: r.emailed ? "Sent and emailed to the customer." : "Sent. The customer could not be emailed; they will see it in the app." };
  } catch (e) {
    return { error: e instanceof z.ZodError ? e.issues[0]!.message : (e as Error).message };
  }
}

export async function supportStatusAction(id: string, form: FormData) {
  await operator();
  await staffSetStatus(id, z.enum(["open", "answered", "resolved"]).parse(form.get("status")));
  revalidatePath(`/operator/support/${id}`);
  revalidatePath("/operator");
}
