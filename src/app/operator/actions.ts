"use server";
/** Operator console actions: billing changes Deep Cluster staff make without touching the database. Logged. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { extendPilot, setManualPlan } from "@/billing/service";
import { requireUser } from "@/lib/tenant";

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
