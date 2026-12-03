/**
 * Data → Imports (PLAN.md 5.1, 8.2): upload a CSV or Excel export, see every past import with its counts, and the
 * saved sources whose mapping is reused on the next upload.
 */
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { FileSpreadsheet } from "lucide-react";
import { withOrg } from "@/db/client";
import { columnMappings, importBatches } from "@/db/schema";
import { ActionForm } from "@/components/app/forms";
import { ImportStatusBadge } from "@/components/app/import-status";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { ENTITIES, ENTITY_KEYS, type EntityKey } from "@/ingest/entities";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { uploadAction } from "../actions";

export const metadata = { title: "Imports" };

export default async function ImportsPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const allowed = can.importData(ctx.role) && (!ctx.org.isDemo || ctx.isOperator);
  const { batches, saved } = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => ({
    batches: await tx.select().from(importBatches).where(eq(importBatches.orgId, ctx.org.id)).orderBy(desc(importBatches.createdAt)).limit(100),
    saved: await tx.select().from(columnMappings).where(eq(columnMappings.orgId, ctx.org.id)).orderBy(desc(columnMappings.updatedAt)),
  }));

  return (
    <>
      <PageHeader
        title="Imports"
        description="Upload exports from your dispatch system, fuel card and accounting. Each file is checked before anything is saved, and importing the same file twice changes nothing."
      />

      <div className="mb-5 grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Upload a file" description="CSV or Excel (.xlsx), up to 25 MB. The columns are matched for you; you confirm them before importing." />
          <CardBody>
            {allowed ? (
              <ActionForm action={uploadAction.bind(null, slug)} submit="Upload and map columns" pendingLabel="Reading file…" hint="Large files take a few seconds.">
                <label htmlFor="file" className="flex cursor-pointer items-center gap-3 rounded-md border border-dashed border-border bg-surface-2/50 px-4 py-6 hover:border-brand/50">
                  <FileSpreadsheet className="h-6 w-6 text-muted" aria-hidden />
                  <span className="text-sm">
                    <input id="file" name="file" type="file" required accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="block text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-surface file:px-3 file:py-1 file:text-sm" />
                  </span>
                </label>
              </ActionForm>
            ) : (
              <p className="text-sm text-muted">
                {ctx.org.isDemo ? "The demo fleet is read-only. Set up your own company to import your data." : "Only owners and admins can import data. Ask one of them to upload the file, or to change your role."}
              </p>
            )}
            <div className="mt-5 grid gap-3 text-sm sm:grid-cols-2">
              {ENTITY_KEYS.map((k) => (
                <div key={k}>
                  <p className="font-medium">{ENTITIES[k].label}</p>
                  <p className="text-xs text-muted">{ENTITIES[k].description}</p>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Saved sources" description="A file whose columns match a saved source is mapped automatically." />
          <CardBody className="p-0">
            {saved.length === 0 ? (
              <p className="px-4 py-4 text-sm text-muted">None yet. The column mapping of your first import is saved here.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {saved.map((m) => (
                  <li key={m.id} className="px-4 py-2.5">
                    <p className="font-medium">{m.sourceName}</p>
                    <p className="text-xs text-muted">{ENTITIES[m.entity as EntityKey]?.label ?? m.entity} · {Object.keys((m.mapping as { fields?: object }).fields ?? {}).length} columns · updated {fmtDateTime(m.updatedAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>

      {batches.length === 0 ? (
        <EmptyState title="No imports yet">Upload a load export first: it is the one file every view needs. Fuel card purchases come next.</EmptyState>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Uploaded</th>
                <th className="px-3 py-2 font-medium">File</th>
                <th className="px-3 py-2 font-medium">Source</th>
                <th className="px-3 py-2 font-medium">Contents</th>
                <th className="px-3 py-2 text-right font-medium">Rows</th>
                <th className="px-3 py-2 text-right font-medium">New</th>
                <th className="px-3 py-2 text-right font-medium">Updated</th>
                <th className="px-3 py-2 text-right font-medium">Unchanged / duplicate</th>
                <th className="px-3 py-2 text-right font-medium">Rejected</th>
                <th className="px-3 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="num">
              {batches.map((b) => (
                <tr key={b.id} className="border-b border-border last:border-0 hover:bg-surface-2">
                  <td className="whitespace-nowrap px-3 py-2">{fmtDateTime(b.createdAt)}</td>
                  <td className="max-w-64 truncate px-3 py-2"><Link className="text-brand hover:underline" href={`/${slug}/data/imports/${b.id}`}>{b.fileName ?? "File"}</Link></td>
                  <td className="max-w-48 truncate px-3 py-2">{b.sourceName}</td>
                  <td className="px-3 py-2">{ENTITIES[b.entity as EntityKey]?.label ?? b.entity}</td>
                  <td className="px-3 py-2 text-right">{fmtNum(b.rowCount)}</td>
                  <td className="px-3 py-2 text-right">{b.status === "committed" ? fmtNum(b.createdCount) : "—"}</td>
                  <td className="px-3 py-2 text-right">{b.status === "committed" ? fmtNum(b.updatedCount) : "—"}</td>
                  <td className="px-3 py-2 text-right">{b.status === "committed" ? fmtNum(b.skippedCount) : "—"}</td>
                  <td className="px-3 py-2 text-right">{b.status === "committed" ? fmtNum(b.rejectedCount) : "—"}</td>
                  <td className="px-3 py-2"><ImportStatusBadge status={b.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
