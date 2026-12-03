/**
 * CSV of an explorer view: the same rows, sort and filters as on screen, plus the fleet total and any flags.
 * Money in dollars, ratios in percent. Exports are audit-logged (PLAN.md section 12).
 */
import Papa from "papaparse";
import { withOrg } from "@/db/client";
import { audit } from "@/lib/audit";
import { csvCell, csvHeading } from "@/lib/explorer-format";
import { requireOrg } from "@/lib/tenant";
import { EXPLORER, explore, type ExplorerDim } from "@/metrics/explorer";
import { resolvePeriod } from "@/metrics/period";
import { dataCoverage } from "@/metrics/query";

export async function GET(req: Request, ctx: RouteContext<"/[org]/profitability/export">) {
  const { org: slug } = await ctx.params;
  const o = await requireOrg(slug);
  const q = new URL(req.url).searchParams;
  const dim = q.get("dimension") as ExplorerDim;
  if (!(dim in EXPLORER)) return new Response("Unknown dimension", { status: 400 });
  const dirRaw = q.get("dir");
  const min = Number(q.get("min"));

  const out = await withOrg({ orgId: o.org.id, userId: o.userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    const period = resolvePeriod({ period: q.get("period"), from: q.get("from"), to: q.get("to"), end: q.get("end") }, cov.last);
    const r = await explore(tx, {
      dim, range: period.range, search: q.get("q") ?? undefined, sort: q.get("sort") ?? undefined,
      dir: dirRaw === "asc" || dirRaw === "desc" ? dirRaw : undefined, minLoads: Number.isFinite(min) && min > 0 ? min : undefined,
    });
    const cfg = EXPLORER[dim];
    const fields = [cfg.noun, ...(dim === "lane" ? ["Markets"] : []), ...r.columns.map((c) => csvHeading(c.key, c.label)), "Flags"];
    const lead = (label: string, sub?: string | null) => (dim === "lane" ? [label, sub ?? ""] : [label]);
    const data = [
      [...lead("All loads", "Fleet total"), ...r.columns.map((c) => (c.extra ? "" : csvCell(c.key, { values: r.fleet, extras: {} }))), ""],
      ...r.rows.map((x) => [...lead(x.label, x.sublabel), ...r.columns.map((c) => csvCell(c.key, x)), x.flags.map((f) => f.text).join("; ")]),
    ];
    return { csv: Papa.unparse({ fields, data }), name: `${cfg.plural} ${period.range.from} to ${period.range.to}.csv` };
  });
  if (!out) return new Response("No data", { status: 404 });
  await audit({ orgId: o.org.id, userId: o.userId, viaOperatorGrant: o.viaOperatorGrant }, "explorer.exported", "explorer", dim, { query: Object.fromEntries(q) });
  return new Response("﻿" + out.csv, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${out.name}"`, "Cache-Control": "no-store" },
  });
}
