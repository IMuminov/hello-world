"use server";
import { revalidatePath } from "next/cache";
import { withOrg } from "@/db/client";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { COST_MODEL_FIELDS, costModelSchema, DEFAULT_COST_MODEL, fromFormValue, type CostModel } from "@/metrics/cost-model";
import { getCostModel, saveCostModel } from "@/metrics/facts";
import { runInsights } from "@/insights/engine";

type State = { ok?: string; error?: string } | null;

async function save(slug: string, build: (current: CostModel) => CostModel | string): Promise<State> {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) return { error: "The demo account is read-only. Set up your own company to edit its cost model." };
  if (!can.editCostModel(ctx.role)) return { error: "Only admins and owners can change the cost model." };
  const t0 = Date.now();
  const result = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const current = await getCostModel(tx, ctx.org.id);
    const next = build(current);
    if (typeof next === "string") return { error: next };
    const parsed = costModelSchema.safeParse(next);
    if (!parsed.success) {
      const f = COST_MODEL_FIELDS.find((x) => x.key === parsed.error.issues[0]?.path[0]);
      return { error: `${f?.label ?? "A value"} is out of range.` };
    }
    const changed = COST_MODEL_FIELDS.filter((f) => current[f.key] !== parsed.data[f.key]).map((f) => ({ field: f.key, from: current[f.key], to: parsed.data[f.key] }));
    if (!changed.length) return { ok: "Nothing changed." };
    const r = await saveCostModel(tx, ctx.org.id, parsed.data, ctx.userName);
    // Insight dollar figures rest on the same margins, so refresh them with the facts.
    await runInsights(tx, ctx.org.id, { trigger: "cost_model" });
    return { ok: `Saved. Margins on ${r.loads.toLocaleString("en-US")} loads were recalculated in ${((Date.now() - t0) / 1000).toFixed(1)} s.`, changed };
  });
  if ("changed" in result && result.changed) {
    await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "cost_model.updated", "cost_model", ctx.org.id, { changed: result.changed });
    revalidatePath(`/${slug}`, "layout");
  }
  return { ok: result.ok, error: result.error };
}

export async function saveCostModelAction(slug: string, _: State, form: FormData): Promise<State> {
  return save(slug, (current) => {
    const next = { ...current };
    for (const f of COST_MODEL_FIELDS) {
      const raw = form.get(f.key);
      if (raw === null) continue;
      const v = fromFormValue(f.unit, String(raw));
      if (v === null) return `${f.label}: enter a number.`;
      next[f.key] = v;
    }
    return next;
  });
}

export async function resetCostModelAction(slug: string, _: State): Promise<State> {
  return save(slug, () => ({ ...DEFAULT_COST_MODEL }));
}
