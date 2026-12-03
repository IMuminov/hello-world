"use server";
/**
 * Server actions for Data → Imports and Data → Data Health. Every action checks the role (imports need admin),
 * refuses writes to the read-only demo account (operators excepted), and writes to the audit log.
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { firstBriefingQuietly } from "@/ai/first-briefing";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { withOrg } from "@/db/client";
import { importBatches } from "@/db/schema";
import { suggestMappingWithAi } from "@/ingest/ai-mapping";
import { ENTITIES, ENTITY_KEYS, suggestMapping, type EntityKey } from "@/ingest/entities";
import { linkFuelUnit, runHealthCheck } from "@/ingest/health";
import { ImportFileError, MAX_FILE_BYTES, parseFile } from "@/ingest/parse";
import { commitBatch, getBatch, previewBatch, proposeMapping, setBatchMapping, stageBatch, type MappingState } from "@/ingest/pipeline";
import { requireWritable } from "@/billing/access";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { rebuildFacts } from "@/metrics/facts";
import { runInsights } from "@/insights/engine";

type State = { ok?: string; error?: string } | null;

async function importCtx(slug: string) {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) throw new Error("The demo account is read-only. Set up your own company to import data.");
  if (!can.importData(ctx.role)) throw new Error("Only owners and admins can import data.");
  requireWritable(ctx);
  return { ctx, tenant: { orgId: ctx.org.id, userId: ctx.userId }, batchCtx: { orgId: ctx.org.id, userId: ctx.userId, timeZone: ctx.org.timeZone || "America/Chicago" } };
}

const who = (ctx: Awaited<ReturnType<typeof requireOrg>>) => ({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant });

export async function uploadAction(slug: string, _: State, form: FormData): Promise<State> {
  let batchId: string;
  try {
    const { ctx, tenant, batchCtx } = await importCtx(slug);
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) return { error: "Choose a CSV or Excel file to upload." };
    if (file.size > MAX_FILE_BYTES) return { error: "The file is larger than 25 MB. Export a shorter period and import it in parts." };
    const bytes = new Uint8Array(await file.arrayBuffer());
    const table = await parseFile(file.name, bytes);
    const proposal = await withOrg(tenant, (tx) => proposeMapping(tx, ctx.org.id, table.headers, file.name));
    if (!proposal.savedFrom) {
      const samples = table.rows.slice(0, 3).map((r) => Object.fromEntries(table.headers.map((h, i) => [h, r.cells[i] ?? ""])));
      const existing = Object.entries(proposal.fields).map(([field, header]) => ({ field, header, score: 1, by: "name" as const }));
      for (const s of await suggestMappingWithAi(proposal.entity, table.headers, samples, existing)) {
        proposal.fields[s.field] = s.header;
        proposal.suggestedBy = { ...proposal.suggestedBy, [s.field]: "ai" };
      }
    }
    batchId = await withOrg(tenant, async (tx) => {
      const id = await stageBatch(tx, batchCtx, { name: file.name, size: file.size }, table, proposal);
      await setBatchMapping(tx, ctx.org.id, id, proposal);
      return id;
    });
    await audit(who(ctx), "import.uploaded", "import_batch", batchId, { file: file.name, rows: table.rows.length, entity: proposal.entity, source: proposal.sourceName });
  } catch (e) {
    if (e instanceof ImportFileError) return { error: e.message };
    return { error: (e as Error).message };
  }
  redirect(`/${slug}/data/imports/${batchId}`);
}

/** Switch what the file holds (loads, fuel, …): the mapping is re-proposed from the headers for that entity. */
export async function changeEntityAction(slug: string, batchId: string, form: FormData) {
  const { ctx, tenant } = await importCtx(slug);
  const entity = z.enum(ENTITY_KEYS as [EntityKey, ...EntityKey[]]).parse(form.get("entity"));
  await withOrg(tenant, async (tx) => {
    const b = await getBatch(tx, ctx.org.id, batchId);
    if (!b) throw new Error("Import not found.");
    const prev = b.mapping as unknown as MappingState;
    const sug = suggestMapping(entity, b.headers ?? []);
    await setBatchMapping(tx, ctx.org.id, batchId, {
      entity, sourceName: prev.sourceName, fields: Object.fromEntries(sug.map((s) => [s.field, s.header])),
      suggestedBy: Object.fromEntries(sug.map((s) => [s.field, s.by])),
    });
    await tx.update(importBatches).set({ status: "uploaded", stats: null }).where(eq(importBatches.id, batchId));
  });
  revalidatePath(`/${slug}/data/imports/${batchId}`);
}

/** Save the confirmed mapping and run the preview (nothing is imported yet). */
export async function previewAction(slug: string, batchId: string, _: State, form: FormData): Promise<State> {
  try {
    const { ctx, tenant, batchCtx } = await importCtx(slug);
    const sourceName = String(form.get("sourceName") ?? "").trim().slice(0, 80);
    if (sourceName.length < 2) return { error: "Give this source a name, such as \"McLeod load export\"." };
    await withOrg(tenant, async (tx) => {
      const b = await getBatch(tx, ctx.org.id, batchId);
      if (!b) throw new Error("Import not found.");
      const prev = b.mapping as unknown as MappingState;
      const spec = ENTITIES[prev.entity];
      const headers = new Set(b.headers ?? []);
      const fields: Record<string, string> = {};
      const suggestedBy: MappingState["suggestedBy"] = {};
      const dateOrders: Record<string, "MDY" | "DMY" | "YMD"> = {};
      for (const f of spec.fields) {
        const col = String(form.get(`field:${f.key}`) ?? "");
        if (col && headers.has(col)) {
          fields[f.key] = col;
          suggestedBy[f.key] = prev.fields[f.key] === col ? (prev.suggestedBy?.[f.key] ?? "user") : "user";
        }
        const order = form.get(`order:${f.key}`);
        if (order === "MDY" || order === "DMY" || order === "YMD") dateOrders[f.key] = order;
      }
      const missing = spec.fields.filter((f) => f.required && !fields[f.key]);
      if (missing.length) throw new Error(`Choose a column for: ${missing.map((f) => f.label).join(", ")}.`);
      await setBatchMapping(tx, ctx.org.id, batchId, { entity: prev.entity, fields, suggestedBy, dateOrders, sourceName, savedFrom: prev.savedFrom });
      await previewBatch(tx, batchCtx, batchId);
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath(`/${slug}/data/imports/${batchId}`);
  return { ok: "Preview ready." };
}

export async function commitAction(slug: string, batchId: string, _: State): Promise<State> {
  try {
    const { ctx, tenant, batchCtx } = await importCtx(slug);
    const stats = await withOrg(tenant, async (tx) => {
      const b = await getBatch(tx, ctx.org.id, batchId);
      if (!b) throw new Error("Import not found.");
      if (b.status !== "mapped") throw new Error("Preview the import before committing it.");
      return commitBatch(tx, batchCtx, batchId);
    });
    // Health first: the Insight Engine's data-gap detector reads its result.
    await withOrg(tenant, async (tx) => {
      await runHealthCheck(tx, ctx.org.id);
      await runInsights(tx, ctx.org.id, { trigger: "import" });
    });
    await audit(who(ctx), "import.committed", "import_batch", batchId, { created: stats.created, updated: stats.updated, skipped: stats.skipped, rejected: stats.rejected });
    // A new carrier's first briefing comes right after its first data, not next Monday.
    after(() => firstBriefingQuietly(ctx.org.id).then(() => undefined));
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath(`/${slug}`, "layout");
  return { ok: "Imported." };
}

export async function discardAction(slug: string, batchId: string) {
  const { ctx, tenant } = await importCtx(slug);
  await withOrg(tenant, (tx) => tx.delete(importBatches).where(and(eq(importBatches.id, batchId), inArray(importBatches.status, ["uploaded", "mapped", "failed"]))));
  await audit(who(ctx), "import.discarded", "import_batch", batchId);
  redirect(`/${slug}/data/imports`);
}

export async function runHealthAction(slug: string) {
  const { ctx, tenant } = await importCtx(slug);
  await withOrg(tenant, (tx) => runHealthCheck(tx, ctx.org.id));
  revalidatePath(`/${slug}/data/health`);
}

export async function linkUnitAction(slug: string, _: State, form: FormData): Promise<State> {
  try {
    const { ctx, tenant } = await importCtx(slug);
    const data = z.object({ source: z.string().min(1), ref: z.string().min(1), truckId: z.uuid({ message: "Choose a truck." }) }).parse(Object.fromEntries(form));
    const n = await withOrg(tenant, async (tx) => {
      const count = await linkFuelUnit(tx, ctx.org.id, data.source, data.ref, data.truckId);
      await rebuildFacts(tx, ctx.org.id);
      await runHealthCheck(tx, ctx.org.id);
      await runInsights(tx, ctx.org.id, { trigger: "import" });
      return count;
    });
    await audit(who(ctx), "entity.linked", "truck", data.truckId, { source: data.source, ref: data.ref, rows: n });
    revalidatePath(`/${slug}`, "layout");
    return { ok: `Linked ${n} purchases.` };
  } catch (e) {
    return { error: e instanceof z.ZodError ? e.issues[0]?.message ?? "Invalid input" : (e as Error).message };
  }
}

