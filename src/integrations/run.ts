/**
 * Running an integration (PLAN.md 8.2): one sync of a direct connector or a shared sheet, or one inbound file drop.
 * Each run is recorded in integration_runs with what it read and wrote, so a customer (and an operator in the
 * console) can see that data arrives every day and why it did not. Provider calls happen outside any database
 * transaction; the writes, the fact rebuild and the insight run happen in one withOrg transaction, so a failed run
 * leaves no half-written day.
 *
 * Range: the first sync reads `backfillDays` (default 90) up to yesterday in the organisation's time zone; later
 * syncs re-read the last OVERLAP_DAYS days before the last synced day, because ELD providers revise recent days.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { integrationRuns, integrations, organizations } from "@/db/schema";
import { systemDb } from "@/db/system";
import { firstBriefingQuietly } from "@/ai/first-briefing";
import { READ_ONLY_MESSAGE } from "@/billing/access";
import { accessOf, canWrite, hasFeature } from "@/billing/plans";
import { runInsights } from "@/insights/engine";
import { localParts } from "@/jobs/schedule";
import { decryptJson } from "@/lib/crypto";
import { rebuildFacts } from "@/metrics/facts";
import { deliverFile, sheetCsvUrl, type DeliveryResult } from "./file-drop";
import { connectorFor } from "./registry";
import { ConnectorError, type FetchLike, type SyncResult } from "./types";
import { writeSync, type WriteStats } from "./writer";

export const OVERLAP_DAYS = 3;
export const DEFAULT_BACKFILL_DAYS = 90;
export const MAX_BACKFILL_DAYS = 365;

export type RunTrigger = "schedule" | "manual" | "setup" | "inbound";
export type RunOutcome = { runId: string; status: "ok" | "partial" | "error" | "skipped"; stats?: Record<string, unknown>; error?: string };

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

export function syncRange(opts: { today: string; lastDay: string | null; backfillDays?: number }) {
  const to = addDays(opts.today, -1);
  const back = Math.min(MAX_BACKFILL_DAYS, Math.max(1, opts.backfillDays ?? DEFAULT_BACKFILL_DAYS));
  const from = opts.lastDay ? addDays(opts.lastDay, -OVERLAP_DAYS) : addDays(to, -(back - 1));
  return { from: from > to ? to : from, to };
}

async function load(integrationId: string) {
  const [row] = await systemDb.select({ i: integrations, tz: organizations.timeZone, slug: organizations.slug, org: organizations })
    .from(integrations).innerJoin(organizations, eq(organizations.id, integrations.orgId)).where(eq(integrations.id, integrationId)).limit(1);
  if (!row) throw new Error(`Integration ${integrationId} not found`);
  return { ...row.i, timeZone: row.tz || "America/Chicago", slug: row.slug, access: accessOf(row.org) };
}

async function startRun(orgId: string, integrationId: string, trigger: RunTrigger, range?: { from: string; to: string }) {
  const [r] = await withOrg({ orgId }, (tx) => tx.insert(integrationRuns).values({ orgId, integrationId, trigger, rangeFrom: range?.from, rangeTo: range?.to }).returning({ id: integrationRuns.id }));
  return r!.id;
}

async function finishRun(orgId: string, runId: string, integrationId: string, o: { status: "ok" | "partial" | "error"; stats?: Record<string, unknown>; error?: string; lastDay?: string; auth?: boolean; wrote?: boolean }) {
  await withOrg({ orgId }, async (tx) => {
    await tx.update(integrationRuns).set({ status: o.status, stats: o.stats, error: o.error ?? null, finishedAt: new Date() }).where(eq(integrationRuns.id, runId));
    if (o.status === "error") {
      await tx.update(integrations).set({ status: "error", lastError: o.error ?? "Sync failed." }).where(eq(integrations.id, integrationId));
    } else {
      await tx.update(integrations).set({
        status: "active", lastError: o.status === "partial" ? (o.error ?? null) : null,
        // "Last data" moves only when data was written: a file waiting for review does not count.
        ...(o.wrote === false ? {} : { lastSyncAt: new Date() }),
        ...(o.lastDay ? { cursor: sql`coalesce(cursor, '{}'::jsonb) || jsonb_build_object('lastDay', ${o.lastDay}::text)` } : {}),
      }).where(eq(integrations.id, integrationId));
    }
  });
}

/** Sync a direct-API or sheet integration. `fetch` is injectable for tests. */
export async function syncIntegration(integrationId: string, opts: { trigger: RunTrigger; fetch?: FetchLike; now?: Date; insights?: boolean } = { trigger: "manual" }): Promise<RunOutcome> {
  const it = await load(integrationId);
  if (it.status === "disconnected") return { runId: "", status: "skipped", error: "Disconnected." };
  if (!canWrite(it.access)) return { runId: "", status: "skipped", error: READ_ONLY_MESSAGE };
  const f = opts.fetch ?? (fetch as unknown as FetchLike);
  if (it.method === "sheet") return syncSheet(it, opts.trigger, f);
  if (it.method !== "direct") return { runId: "", status: "skipped", error: `Method ${it.method} is not synced on a schedule.` };

  const connector = connectorFor(it.providerKey);
  if (!connector) return { runId: "", status: "skipped", error: `No direct connector for ${it.providerKey}.` };
  const today = localParts(opts.now ?? new Date(), it.timeZone).date;
  const range = syncRange({ today, lastDay: (it.cursor?.lastDay as string | undefined) ?? null, backfillDays: Number(it.config.backfillDays) || undefined });
  const runId = await startRun(it.orgId, it.id, opts.trigger, range);
  try {
    const credentials = it.credentialsEncrypted ? decryptJson<Record<string, string>>(it.credentialsEncrypted) : {};
    const data: SyncResult = await connector.sync({ credentials, config: it.config, timeZone: it.timeZone, fetch: f }, range);
    const written: WriteStats & { facts?: unknown; insights?: unknown } = await withOrg({ orgId: it.orgId }, async (tx) => {
      const w = await writeSync(tx, it.orgId, it.providerKey, data);
      const facts = await rebuildFacts(tx, it.orgId);
      const ins = opts.insights === false ? null : await runInsights(tx, it.orgId, { trigger: "import" });
      return { ...w, facts: { loads: facts.loads, truckDays: facts.truckDays }, insights: ins ? { found: ins.found, created: ins.created } : null };
    });
    const warnings = data.warnings ?? [];
    const stats = { ...written, read: { vehicles: data.vehicles?.length ?? 0, drivers: data.drivers?.length ?? 0, telematics: data.telematics?.length ?? 0, hos: data.hos?.length ?? 0, fuel: data.fuel?.length ?? 0 }, warnings };
    const status = warnings.length ? "partial" : "ok";
    await finishRun(it.orgId, runId, it.id, { status, stats, error: warnings.join(" ") || undefined, lastDay: range.to });
    if (opts.insights !== false) await firstBriefingQuietly(it.orgId);
    return { runId, status, stats };
  } catch (e) {
    const error = (e as Error).message.slice(0, 500);
    await finishRun(it.orgId, runId, it.id, { status: "error", error, auth: e instanceof ConnectorError && e.auth });
    return { runId, status: "error", error };
  }
}

type Loaded = Awaited<ReturnType<typeof load>>;

async function syncSheet(it: Loaded, trigger: RunTrigger, f: FetchLike): Promise<RunOutcome> {
  const url = sheetCsvUrl(String(it.config.url ?? ""));
  const runId = await startRun(it.orgId, it.id, trigger);
  try {
    if (!url) throw new Error("The sheet link is not a valid https link.");
    const r = await f(url, { headers: { accept: "text/csv" } });
    if (!r.ok) throw new Error(`The sheet could not be read (HTTP ${r.status}). Check that it is shared as “anyone with the link can view”.`);
    const text = await r.text();
    if (/^\s*<(!doctype|html)/i.test(text)) throw new Error("The link returned a web page, not a sheet. Share it as “anyone with the link can view”.");
    const name = `${it.displayName || "Google Sheet"}.csv`;
    return await deliverAndFinish(it, runId, [{ name, bytes: new TextEncoder().encode(text) }]);
  } catch (e) {
    const error = (e as Error).message.slice(0, 500);
    await finishRun(it.orgId, runId, it.id, { status: "error", error });
    return { runId, status: "error", error };
  }
}

async function deliverAndFinish(it: Loaded, runId: string, files: { name: string; bytes: Uint8Array }[]): Promise<RunOutcome> {
  const results: DeliveryResult[] = await withOrg({ orgId: it.orgId }, async (tx) => {
    const out: DeliveryResult[] = [];
    for (const file of files) out.push(await deliverFile(tx, { orgId: it.orgId, userId: null, timeZone: it.timeZone }, it.id, file));
    if (out.some((x) => x.status === "committed")) {
      await rebuildFacts(tx, it.orgId);
      await runInsights(tx, it.orgId, { trigger: "import" });
    }
    return out;
  });
  const status = results.every((x) => x.status === "committed") ? "ok" : results.some((x) => x.status === "committed") ? "partial" : results.some((x) => x.status === "needs_review") ? "partial" : "error";
  const error = results.filter((x) => x.status !== "committed").map((x) => `${x.file}: ${x.message}`).join(" ") || undefined;
  await finishRun(it.orgId, runId, it.id, { status, stats: { files: results }, error, wrote: results.some((x) => x.status === "committed") });
  if (results.some((x) => x.status === "committed")) await firstBriefingQuietly(it.orgId);
  return { runId, status, stats: { files: results }, error };
}

/** A file drop arrived (inbound email) for the integration with this token. */
export async function receiveFiles(token: string, files: { name: string; bytes: Uint8Array }[]): Promise<RunOutcome | null> {
  const [row] = await systemDb.select({ id: integrations.id }).from(integrations)
    .where(and(eq(integrations.inboundToken, token), eq(integrations.method, "file_drop"))).limit(1);
  if (!row) return null;
  const it = await load(row.id);
  if (it.status === "disconnected") return { runId: "", status: "skipped", error: "Disconnected." };
  const runId = await startRun(it.orgId, it.id, "inbound");
  if (!canWrite(it.access)) {
    await finishRun(it.orgId, runId, it.id, { status: "error", error: READ_ONLY_MESSAGE });
    return { runId, status: "error", error: READ_ONLY_MESSAGE };
  }
  if (!files.length) {
    await finishRun(it.orgId, runId, it.id, { status: "error", error: "The email had no CSV or Excel attachment." });
    return { runId, status: "error", error: "No attachment." };
  }
  return deliverAndFinish(it, runId, files);
}

/** Integrations due for their daily sync: active or failing, with no run yet today (local), from 01:00 local time. A failing one is retried the next day, not every hour. */
export async function dueIntegrations(now = new Date()) {
  const rows = await systemDb.select({ id: integrations.id, tz: organizations.timeZone, org: organizations, method: integrations.method,
      lastRunMs: sql<number | null>`(select (extract(epoch from max(r.started_at)) * 1000)::float8 from integration_runs r where r.integration_id = ${integrations.id} and r.trigger <> 'inbound')` })
    .from(integrations).innerJoin(organizations, eq(organizations.id, integrations.orgId))
    .where(sql`${integrations.method} in ('direct', 'sheet') and ${integrations.status} in ('active', 'error')`)
    .orderBy(desc(integrations.createdAt));
  return rows.filter((r) => {
    // Read-only accounts do not sync; direct connections need a plan that includes them.
    const access = accessOf(r.org, now);
    if (!canWrite(access) || (r.method === "direct" && !hasFeature(access, "direct_connections"))) return false;
    const tz = r.tz || "America/Chicago";
    const local = localParts(now, tz);
    if (local.hour < SYNC_LOCAL_HOUR) return false;
    return r.lastRunMs == null || localParts(new Date(Number(r.lastRunMs)), tz).date !== local.date;
  }).map((r) => r.id);
}

/** Daily syncs start at 01:00 local time, ahead of the 03:00 insight run. */
export const SYNC_LOCAL_HOUR = 1;
