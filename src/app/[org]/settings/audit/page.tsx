import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { requireOrg } from "@/lib/tenant";
import { recentAudit } from "@/lib/team";
import { fmtDateTime } from "@/lib/format";

export const metadata = { title: "Activity log" };

export default async function Audit({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org, "admin");
  const rows = await recentAudit(ctx.org.id);
  return (
    <Card>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">What</th></tr></thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={3} className="px-4 py-6 text-center text-muted">No activity yet.</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              <td className="px-4 py-2 text-muted">{fmtDateTime(r.createdAt)}</td>
              <td className="px-4 py-2">{r.name ?? "System"} {r.actorType === "operator" && <Badge tone="warn">Deep Cluster</Badge>}</td>
              <td className="px-4 py-2">{r.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
