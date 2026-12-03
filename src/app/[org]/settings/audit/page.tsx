/**
 * Settings → Activity log (PLAN.md section 12): who did what, including every action by Deep Cluster operators and
 * by the system (syncs, billing). Filter by who acted and by area; download as CSV.
 */
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { hrefWith } from "@/components/app/period-picker";
import { one, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { auditAreas, recentAudit } from "@/lib/team";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

export const metadata = { title: "Activity log" };

const ACTORS: [string, string][] = [["", "Everyone"], ["user", "Your team"], ["operator", "Deep Cluster"], ["system", "System"]];

/** "import.committed" → "Import committed"; details summarised in a few words. */
const label = (a: string) => a.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase());
function summary(d: Record<string, unknown> | null): string {
  if (!d) return "";
  return Object.entries(d).filter(([, v]) => v != null && typeof v !== "object").slice(0, 4).map(([k, v]) => `${k.replace(/_/g, " ")}: ${String(v)}`).join(" · ");
}

export default async function Audit({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(org, "admin");
  const actor = one(sp.actor) ?? "", area = one(sp.area) ?? "";
  const [rows, areas] = await Promise.all([recentAudit(ctx.org.id, 300, { actor, area }), auditAreas(ctx.org.id)]);
  const base = `/${org}/settings/audit`;
  const q = (x: Record<string, string>) => hrefWith(base, Object.fromEntries(Object.entries({ actor, area, ...x }).filter(([, v]) => v)));
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        {ACTORS.map(([k, l]) => <Link key={k} href={q({ actor: k })} className={cn("rounded-md px-2 py-1", actor === k ? "bg-surface-2 font-medium" : "text-muted hover:text-text")}>{l}</Link>)}
        <span className="mx-2 text-border">|</span>
        <Link href={q({ area: "" })} className={cn("rounded-md px-2 py-1", !area ? "bg-surface-2 font-medium" : "text-muted hover:text-text")}>All areas</Link>
        {areas.map((a) => <Link key={a} href={q({ area: a })} className={cn("rounded-md px-2 py-1", area === a ? "bg-surface-2 font-medium" : "text-muted hover:text-text")}>{label(a)}</Link>)}
        <a href={hrefWith(`${base}/csv`, Object.fromEntries(Object.entries({ actor, area }).filter(([, v]) => v)))} className="ml-auto text-brand hover:underline">Download CSV</a>
      </div>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">What</th><th className="px-4 py-2">Details</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={4} className="px-4 py-6 text-center text-muted">No activity{actor || area ? " for this filter" : " yet"}.</td></tr>}
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-4 py-2 text-muted">{fmtDateTime(r.createdAt)}</td>
                <td className="px-4 py-2">{r.actorType === "system" ? "System" : r.name ?? "Former member"} {r.actorType === "operator" && <Badge tone="warn">Deep Cluster</Badge>}</td>
                <td className="px-4 py-2">{label(r.action)}</td>
                <td className="px-4 py-2 text-xs text-muted">{summary(r.details)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">The latest 300 entries for the filter; the CSV has up to 10,000.</p>
    </>
  );
}
