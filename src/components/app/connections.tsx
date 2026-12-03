/** Shared pieces of Data → Connections: status badge and the connection row with its actions. */
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { IntegrationRow } from "@/integrations/queries";
import { METHOD_LABEL } from "@/integrations/queries";
import { fmtDateTime } from "@/lib/format";

export function IntegrationStatus({ status, lastRun }: { status: string; lastRun?: { status: string } | null }) {
  if (status === "disconnected") return <Badge>Disconnected</Badge>;
  if (status === "error") return <Badge tone="bad">Failing</Badge>;
  if (status === "pending") return <Badge tone="brand">{lastRun?.status === "running" ? "First sync running" : "Waiting for first sync"}</Badge>;
  if (lastRun?.status === "partial") return <Badge tone="warn">Needs a look</Badge>;
  return <Badge tone="good">Active</Badge>;
}

export function RunStatus({ status }: { status: string }) {
  const tone = status === "ok" ? "good" : status === "error" ? "bad" : status === "partial" ? "warn" : "brand";
  const label = { ok: "OK", error: "Failed", partial: "Partly done", running: "Running" }[status] ?? status;
  return <Badge tone={tone}>{label}</Badge>;
}

export function ConnectionRow({ slug, it, manage, sync, disconnect }: {
  slug: string; it: IntegrationRow; manage: boolean; sync: () => Promise<void>; disconnect: () => Promise<void>;
}) {
  const syncable = it.method === "direct" || it.method === "sheet";
  return (
    <tr className="border-b border-border align-top last:border-0">
      <td className="px-4 py-3">
        <Link href={`/${slug}/data/connections/${it.providerKey}`} className="font-medium hover:text-brand hover:underline">{it.displayName || it.providerName}</Link>
        <p className="text-xs text-muted">{it.providerName} · {METHOD_LABEL[it.method] ?? it.method}{it.setupBy === "operator" ? " · set up by Deep Cluster" : ""}</p>
        {it.inboundAddress && it.status !== "disconnected" && <p className="mt-1 font-mono text-xs">{it.inboundAddress}</p>}
      </td>
      <td className="whitespace-nowrap px-4 py-3"><IntegrationStatus status={it.status} lastRun={it.lastRun} /></td>
      <td className="px-4 py-3 text-sm">
        {it.lastSyncAt ? fmtDateTime(it.lastSyncAt) : <span className="text-muted">Not yet</span>}
        {it.lastError && it.status !== "disconnected" && <p className="mt-1 max-w-md text-xs text-bad">{it.lastError}</p>}
      </td>
      <td className="px-4 py-3 text-right">
        {manage && it.status !== "disconnected" && (
          <div className="flex justify-end gap-2">
            {syncable && <form action={sync}><Button size="sm" variant="secondary">Sync now</Button></form>}
            <form action={disconnect}><Button size="sm" variant="ghost">Disconnect</Button></form>
          </div>
        )}
      </td>
    </tr>
  );
}
