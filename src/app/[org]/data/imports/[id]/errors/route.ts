/**
 * The import's problem rows as CSV (PLAN.md 8.2, step 4): row number, what is wrong, and the original row, so the
 * user can fix the rows in their system or the file and import again.
 */
import Papa from "papaparse";
import { withOrg } from "@/db/client";
import { getBatch, rawRows } from "@/ingest/pipeline";
import { audit } from "@/lib/audit";
import { requireOrg } from "@/lib/tenant";

export async function GET(_req: Request, ctx: RouteContext<"/[org]/data/imports/[id]/errors">) {
  const { org: slug, id } = await ctx.params;
  const o = await requireOrg(slug, "member");
  const out = await withOrg({ orgId: o.org.id, userId: o.userId }, async (tx) => {
    const b = await getBatch(tx, o.org.id, id);
    if (!b) return null;
    const errors = b.errors ?? [];
    const wanted = new Set(errors.map((e) => e.row));
    const raws = new Map((await rawRows(tx, id)).filter((r) => wanted.has(r.row_number)).map((r) => [r.row_number, r.payload]));
    const headers = b.headers ?? [];
    const word = { error: "Rejected", skipped: "Skipped", warning: "Warning" } as const;
    const rows = errors
      .slice()
      .sort((a, c) => a.row - c.row)
      .map((e) => [e.row, word[e.severity ?? "error"], e.message, ...headers.map((h) => raws.get(e.row)?.[h] ?? "")]);
    return { name: b.fileName ?? "import", csv: Papa.unparse({ fields: ["Row", "Result", "Problem", ...headers], data: rows }) };
  });
  if (!out) return new Response("Not found", { status: 404 });
  await audit({ orgId: o.org.id, userId: o.userId, viaOperatorGrant: o.viaOperatorGrant }, "import.errors_exported", "import_batch", id);
  const fileName = out.name.replace(/\.[a-z0-9]+$/i, "").replace(/[^a-zA-Z0-9 _-]/g, "") + " - problems.csv";
  return new Response("﻿" + out.csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${fileName}"`, "Cache-Control": "no-store" },
  });
}
