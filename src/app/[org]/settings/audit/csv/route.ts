/** The activity log as CSV (owners and admins), with the same filters as the page. */
import Papa from "papaparse";
import { requireOrg } from "@/lib/tenant";
import { recentAudit } from "@/lib/team";

export async function GET(req: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org, "admin");
  const u = new URL(req.url);
  const rows = await recentAudit(ctx.org.id, 10_000, { actor: u.searchParams.get("actor") ?? undefined, area: u.searchParams.get("area") ?? undefined });
  const csv = Papa.unparse(rows.map((r) => ({ at: r.createdAt.toISOString(), actor_type: r.actorType, who: r.name ?? "", action: r.action, entity: r.entity ?? "", entity_id: r.entityId ?? "", details: r.details ? JSON.stringify(r.details) : "" })));
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="activity-${ctx.org.slug}.csv"`, "cache-control": "no-store" } });
}
