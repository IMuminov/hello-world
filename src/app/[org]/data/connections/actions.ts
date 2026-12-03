"use server";
/**
 * Server actions for Data → Connections. Connecting needs admin (or an operator working under the customer's
 * grant, recorded as setup_by "operator"); the demo account is read-only; every change is audit-logged. A sync
 * after connecting runs after the response (next/server `after`), so the page does not wait for a 90-day backfill.
 */
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withOrg } from "@/db/client";
import { integrationRequests, integrations, providers } from "@/db/schema";
import { newInboundToken, sheetCsvUrl } from "@/integrations/file-drop";
import { connectorFor } from "@/integrations/registry";
import { syncIntegration } from "@/integrations/run";
import type { FetchLike } from "@/integrations/types";
import { requireFeature, requireWritable } from "@/billing/access";
import { audit } from "@/lib/audit";
import { encryptJson } from "@/lib/crypto";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";

type State = { ok?: string; error?: string } | null;

async function manageCtx(slug: string) {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo && !ctx.isOperator) throw new Error("The demo account is read-only. Set up your own company to connect your systems.");
  if (!can.manageIntegrations(ctx.role)) throw new Error("Only owners and admins can manage connections.");
  requireWritable(ctx);
  return { ctx, tenant: { orgId: ctx.org.id, userId: ctx.userId }, who: { orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant } };
}

async function provider(tenant: { orgId: string; userId: string }, key: string) {
  const [p] = await withOrg(tenant, (tx) => tx.select().from(providers).where(eq(providers.key, key)).limit(1));
  if (!p || p.category === "public") throw new Error("Unknown system.");
  return p;
}

const paths = (slug: string, key?: string) => { revalidatePath(`/${slug}/data/connections`); if (key) revalidatePath(`/${slug}/data/connections/${key}`); };

export async function connectDirectAction(slug: string, providerKey: string, _: State, form: FormData): Promise<State> {
  try {
    const { ctx, tenant, who } = await manageCtx(slug);
    const connector = connectorFor(providerKey);
    if (!connector) return { error: "This system does not have a direct connection yet." };
    requireFeature(ctx, "direct_connections");
    const credentials: Record<string, string> = {};
    for (const f of connector.credentialFields) {
      const v = String(form.get(f.key) ?? "").trim();
      if (!v) return { error: `Enter the ${f.label.toLowerCase()}.` };
      credentials[f.key] = v;
    }
    const backfillDays = z.coerce.number().int().min(7).max(365).catch(90).parse(form.get("backfillDays"));
    const region = String(form.get("region") ?? "us");
    const config = { backfillDays, ...(providerKey === "samsara" ? { region: ["us", "eu", "ca"].includes(region) ? region : "us" } : {}) };
    const test = await connector.test({ credentials, config, timeZone: ctx.org.timeZone || "America/Chicago", fetch: fetch as unknown as FetchLike });
    if (!test.ok) return { error: test.error };
    const id = await withOrg(tenant, async (tx) => {
      // One direct connection per provider: reconnecting replaces the key and keeps the sync position.
      const [existing] = await tx.select({ id: integrations.id }).from(integrations)
        .where(and(eq(integrations.orgId, ctx.org.id), eq(integrations.providerKey, providerKey), eq(integrations.method, "direct"))).limit(1);
      const values = { credentialsEncrypted: encryptJson(credentials), config, status: "pending", lastError: null, displayName: test.account ?? connector.name, setupBy: ctx.viaOperatorGrant ? "operator" : "customer" };
      if (existing) { await tx.update(integrations).set(values).where(eq(integrations.id, existing.id)); return existing.id; }
      const [row] = await tx.insert(integrations).values({ orgId: ctx.org.id, providerKey, method: "direct", createdBy: ctx.userId, ...values }).returning({ id: integrations.id });
      return row!.id;
    });
    await audit(who, "integration.connected", "integration", id, { provider: providerKey, method: "direct", backfillDays });
    after(() => syncIntegration(id, { trigger: "setup" }).then(() => undefined, (e) => console.error("initial sync failed", e)));
    paths(slug, providerKey);
    return { ok: `Connected. The first sync reads the last ${backfillDays} days and takes a few minutes; it then runs every night.` };
  } catch (e) { return { error: (e as Error).message }; }
}

export async function createFileDropAction(slug: string, providerKey: string) {
  const { ctx, tenant, who } = await manageCtx(slug);
  const p = await provider(tenant, providerKey);
  const id = await withOrg(tenant, async (tx) => {
    const [row] = await tx.insert(integrations).values({
      orgId: ctx.org.id, providerKey, method: "file_drop", status: "active", displayName: `${p.name} email reports`, inboundToken: newInboundToken(),
      setupBy: ctx.viaOperatorGrant ? "operator" : "customer", createdBy: ctx.userId,
    }).returning({ id: integrations.id });
    return row!.id;
  });
  await audit(who, "integration.connected", "integration", id, { provider: providerKey, method: "file_drop" });
  paths(slug, providerKey);
}

export async function connectSheetAction(slug: string, providerKey: string, _: State, form: FormData): Promise<State> {
  try {
    const { ctx, tenant, who } = await manageCtx(slug);
    const p = await provider(tenant, providerKey);
    const url = String(form.get("url") ?? "").trim();
    if (!sheetCsvUrl(url) || !url.startsWith("https://")) return { error: "Paste the sheet's https link." };
    const id = await withOrg(tenant, async (tx) => {
      const [row] = await tx.insert(integrations).values({
        orgId: ctx.org.id, providerKey, method: "sheet", status: "pending", displayName: String(form.get("name") ?? "").trim().slice(0, 80) || `${p.name} sheet`,
        config: { url }, setupBy: ctx.viaOperatorGrant ? "operator" : "customer", createdBy: ctx.userId,
      }).returning({ id: integrations.id });
      return row!.id;
    });
    await audit(who, "integration.connected", "integration", id, { provider: providerKey, method: "sheet" });
    const r = await syncIntegration(id, { trigger: "setup" });
    paths(slug, providerKey);
    if (r.status === "error") return { error: r.error ?? "The sheet could not be read." };
    return { ok: r.status === "ok" ? "Connected and imported. The sheet is read again every night." : "Connected. Check the first import on Data → Imports: once its columns are confirmed, nightly reads go in automatically." };
  } catch (e) { return { error: (e as Error).message }; }
}

export async function syncNowAction(slug: string, integrationId: string) {
  const { tenant, who } = await manageCtx(slug);
  const [it] = await withOrg(tenant, (tx) => tx.select({ id: integrations.id, providerKey: integrations.providerKey }).from(integrations).where(eq(integrations.id, integrationId)).limit(1));
  if (!it) throw new Error("Connection not found.");
  await audit(who, "integration.sync_requested", "integration", it.id);
  after(() => syncIntegration(it.id, { trigger: "manual" }).then(() => undefined, (e) => console.error("sync failed", e)));
  paths(slug, it.providerKey);
}

export async function disconnectAction(slug: string, integrationId: string) {
  const { tenant, who } = await manageCtx(slug);
  const [it] = await withOrg(tenant, (tx) => tx.update(integrations)
    .set({ status: "disconnected", credentialsEncrypted: null, inboundToken: null })
    .where(eq(integrations.id, integrationId)).returning({ id: integrations.id, providerKey: integrations.providerKey }));
  if (!it) throw new Error("Connection not found.");
  // Data already imported stays; only future syncs stop and the stored key is deleted.
  await audit(who, "integration.disconnected", "integration", it.id, { provider: it.providerKey });
  paths(slug, it.providerKey);
}

export async function requestSystemAction(slug: string, _: State, form: FormData): Promise<State> {
  try {
    const ctx = await requireOrg(slug);
    if (ctx.org.isDemo && !ctx.isOperator) return { error: "The demo account is read-only." };
    const parsed = z.object({ systemName: z.string().trim().min(2).max(80), category: z.enum(["tms", "eld", "fuel", "accounting", "other"]), notes: z.string().trim().max(500).optional() })
      .safeParse({ systemName: form.get("systemName"), category: form.get("category"), notes: form.get("notes") || undefined });
    if (!parsed.success) return { error: "Enter the system's name." };
    await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => tx.insert(integrationRequests).values({ orgId: ctx.org.id, ...parsed.data, createdBy: ctx.userId }));
    await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "integration.requested", "integration_request", undefined, parsed.data);
    return { ok: "Thanks. We build direct connections in the order customers ask for them; meanwhile the file drop works with any system." };
  } catch (e) { return { error: (e as Error).message }; }
}
