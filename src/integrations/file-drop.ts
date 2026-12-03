/**
 * Scheduled file drop (PLAN.md 8.2): for systems without an API, the carrier schedules the system's own report to be
 * emailed to a private inbound address, or shares a Google Sheet; each file goes through the same import pipeline
 * as an upload (src/ingest/pipeline.ts). When a saved column mapping matches the file and the rows are clean, it is
 * committed straight away; otherwise it waits on Data → Imports for someone to check the mapping. Nobody has to
 * remember to upload.
 */
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { importBatches } from "@/db/schema";
import { ImportFileError, MAX_FILE_BYTES, parseFile } from "@/ingest/parse";
import { commitBatch, previewBatch, proposeMapping, setBatchMapping, stageBatch, type BatchCtx } from "@/ingest/pipeline";

/** Committed without review only when at most this share of rows is rejected. */
export const AUTO_COMMIT_MAX_REJECTED = 0.05;

export const newInboundToken = () => randomBytes(15).toString("hex");
export const inboundDomain = () => process.env.INBOUND_EMAIL_DOMAIN || "inbound.deepcluster.local";
export const inboundAddress = (token: string) => `drop+${token}@${inboundDomain()}`;

/** The token in an inbound address, e.g. drop+3f9a…@inbound.example.com or 3f9a…@inbound.example.com. */
export function tokenFromAddress(addr: string): string | null {
  const m = /(?:^|[<\s,"])(?:[a-z0-9._-]+\+)?([a-f0-9]{30})@/i.exec(addr);
  return m ? m[1]!.toLowerCase() : null;
}

export type DeliveryResult = { file: string; batchId?: string; status: "committed" | "needs_review" | "rejected"; rows?: number; message?: string };

export async function deliverFile(tx: Tx, ctx: BatchCtx, integrationId: string, file: { name: string; bytes: Uint8Array }): Promise<DeliveryResult> {
  if (file.bytes.length > MAX_FILE_BYTES) return { file: file.name, status: "rejected", message: "Larger than 25 MB." };
  let table;
  try { table = await parseFile(file.name, file.bytes); }
  catch (e) { return { file: file.name, status: "rejected", message: e instanceof ImportFileError ? e.message : "Could not read the file." }; }
  const proposal = await proposeMapping(tx, ctx.orgId, table.headers, file.name);
  const batchId = await stageBatch(tx, ctx, { name: file.name, size: file.bytes.length }, table, proposal);
  await tx.update(importBatches).set({ integrationId }).where(eq(importBatches.id, batchId));
  await setBatchMapping(tx, ctx.orgId, batchId, proposal);
  const { stats } = await previewBatch(tx, ctx, batchId);
  const clean = stats.valid > 0 && stats.rejected <= stats.total * AUTO_COMMIT_MAX_REJECTED;
  if (!proposal.savedFrom || !clean) {
    const why = !proposal.savedFrom ? "No saved column mapping matches this file yet: check the mapping once and later files go in automatically." : `${stats.rejected} of ${stats.total} rows have errors.`;
    return { file: file.name, batchId, status: "needs_review", rows: stats.total, message: why };
  }
  const c = await commitBatch(tx, ctx, batchId, { rebuild: false });
  return { file: file.name, batchId, status: "committed", rows: c.created + c.updated };
}

/** A Google Sheets link → its CSV export URL (the sheet must be shared as "anyone with the link can view"). */
export function sheetCsvUrl(url: string): string | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (u.hostname === "docs.google.com") {
    const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(u.pathname);
    if (!m) return null;
    const gid = u.searchParams.get("gid") ?? /gid=(\d+)/.exec(u.hash)?.[1] ?? "0";
    return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=${gid}`;
  }
  // Any other https link that serves a CSV file (a published sheet or a file share).
  return u.toString();
}
