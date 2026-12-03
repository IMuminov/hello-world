/** Download all of the organisation's data as a ZIP of CSV files (owners and admins; audit-logged). */
import { withOrg } from "@/db/client";
import { audit } from "@/lib/audit";
import { exportOrganization } from "@/lib/data-export";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";

export async function GET(_: Request, { params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  if (!can.grantOperatorAccess(ctx.role) || (ctx.org.isDemo && !ctx.isOperator)) return new Response("Only owners and admins can export data.", { status: 403 });
  const { zip, counts } = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => exportOrganization(tx, ctx.org));
  await audit({ orgId: ctx.org.id, userId: ctx.userId, viaOperatorGrant: ctx.viaOperatorGrant }, "data.exported", "organization", ctx.org.id, { rows: Object.values(counts).reduce((a, b) => a + b, 0) });
  const name = `deep-cluster-${ctx.org.slug}-${new Date().toISOString().slice(0, 10)}.zip`;
  return new Response(new Blob([zip as BlobPart]), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
}
