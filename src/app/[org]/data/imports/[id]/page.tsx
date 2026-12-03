/**
 * One import, start to finish (PLAN.md 8.2): confirm what the file holds and how its columns map, preview every row
 * with problems highlighted (nothing is written yet), commit, and see what was created, updated, skipped and
 * rejected, with a downloadable file of the problem rows.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { withOrg } from "@/db/client";
import { ActionForm } from "@/components/app/forms";
import { ImportStatusBadge } from "@/components/app/import-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { ENTITIES, ENTITY_KEYS, type EntityKey, type FieldSpec } from "@/ingest/entities";
import { getBatch, rawRows, type CommitStats, type MappingState, type PreviewRow, type PreviewStats } from "@/ingest/pipeline";
import { fmtDate, fmtDateTime, fmtMoney2, fmtNum } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { changeEntityAction, commitAction, discardAction, previewAction } from "../../actions";

export const metadata = { title: "Import" };

const BY_LABEL: Record<string, string> = { saved: "saved source", name: "matched by name", ai: "suggested by AI", user: "chosen" };
const ENTITY_NOUN: Record<string, string> = { truck: "Trucks", driver: "Drivers", customer: "Customers", trailer: "Trailers" };

export default async function ImportPage({ params }: { params: Promise<{ org: string; id: string }> }) {
  const { org: slug, id } = await params;
  const ctx = await requireOrg(slug);
  const tz = ctx.org.timeZone || "America/Chicago";
  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const b = await getBatch(tx, ctx.org.id, id);
    if (!b) return null;
    return { b, samples: (await rawRows(tx, id, 5)).map((r) => r.payload) };
  });
  if (!data) notFound();
  const { b, samples } = data;
  const mapping = b.mapping as unknown as MappingState;
  const spec = ENTITIES[mapping.entity];
  const headers = b.headers ?? [];
  const editable = can.importData(ctx.role) && (!ctx.org.isDemo || ctx.isOperator) && b.status !== "committed";
  const stats = b.stats as unknown as (PreviewStats & Partial<CommitStats> & { sample?: PreviewRow[] }) | null;
  const detected = (b.detected ?? {}) as { format?: string; delimiter?: string; sheet?: string; headerRow?: number };
  const unused = headers.filter((h) => !Object.values(mapping.fields).includes(h));

  return (
    <>
      <PageHeader
        title={b.fileName ?? "Import"}
        description={
          <>
            {fmtNum(b.rowCount)} rows · {detected.format === "xlsx" ? `Excel, sheet "${detected.sheet}"` : `CSV, ${detected.delimiter === "\t" ? "tab" : `"${detected.delimiter}"`}-separated`}
            {detected.headerRow && detected.headerRow > 1 ? `, header on row ${detected.headerRow}` : ""} · uploaded {fmtDateTime(b.createdAt)}
          </>
        }
        actions={
          <>
            <ImportStatusBadge status={b.status} />
            <Link href={`/${slug}/data/imports`} className="text-sm text-muted hover:text-text">All imports</Link>
            {editable && (
              <form action={discardAction.bind(null, slug, id)}>
                <Button variant="ghost" size="sm">Discard</Button>
              </form>
            )}
          </>
        }
      />

      {b.status === "committed" && stats && <Result slug={slug} id={id} stats={stats} source={mapping.sourceName} />}

      {/* 1. What the file holds */}
      <Card className="mb-5">
        <CardHeader title="1. What's in this file" description={spec.description} />
        <CardBody>
          {editable ? (
            <form action={changeEntityAction.bind(null, slug, id)} className="flex flex-wrap items-center gap-2">
              <Select name="entity" defaultValue={mapping.entity} aria-label="File contents">
                {ENTITY_KEYS.map((k) => <option key={k} value={k}>{ENTITIES[k].label}</option>)}
              </Select>
              <Button variant="secondary" size="sm">Change</Button>
              {mapping.savedFrom && <span className="text-sm text-muted">Columns match the saved source <b>{mapping.savedFrom}</b>.</span>}
            </form>
          ) : (
            <p className="text-sm">{spec.label} · source <b>{mapping.sourceName}</b></p>
          )}
        </CardBody>
      </Card>

      {/* 2. Columns */}
      <Card className="mb-5">
        <CardHeader title="2. Columns" description="Check each field points at the right column. Fields marked * are required. Nothing is saved until you import." />
        {editable ? (
          <ActionForm action={previewAction.bind(null, slug, id)} submit={b.status === "mapped" ? "Check again" : "Check rows"} pendingLabel="Checking rows…" className="p-4">
            <label className="mb-4 block max-w-md text-sm">
              <span className="mb-1 block font-medium">Source name</span>
              <Input name="sourceName" defaultValue={mapping.sourceName} required minLength={2} maxLength={80} />
              <span className="mt-1 block text-xs text-muted">The mapping is saved under this name, so the next file from the same report is mapped automatically.</span>
            </label>
            <MappingTable spec={spec} mapping={mapping} headers={headers} samples={samples} editable />
            {unused.length > 0 && <p className="mt-3 text-xs text-muted">Not imported: {unused.join(", ")}. The original rows are kept, so they can be imported later.</p>}
          </ActionForm>
        ) : (
          <div className="p-4"><MappingTable spec={spec} mapping={mapping} headers={headers} samples={samples} /></div>
        )}
      </Card>

      {/* 3. Preview */}
      {b.status === "mapped" && stats && (
        <Card className="mb-5">
          <CardHeader title="3. Preview" description={stats.dateRange.from ? `Dates from ${fmtDate(stats.dateRange.from)} to ${fmtDate(stats.dateRange.to)}.` : undefined} />
          <CardBody>
            <Tiles items={[
              ["Rows", stats.total], ["Ready", stats.valid], ["With warnings", stats.withWarnings], ["Duplicates (skipped)", stats.duplicates], ["Rejected", stats.rejected],
            ]} />
            <Matching stats={stats} />
            <Issues stats={stats} />
            {stats.sample && <Sample rows={stats.sample} spec={spec} mapping={mapping} tz={tz} />}
            {editable && (
              <ActionForm action={commitAction.bind(null, slug, id)} submit={`Import ${fmtNum(stats.valid)} ${spec.label.toLowerCase()}`} pendingLabel="Importing…" hint="Saving rows and recalculating every number. Large files take up to a minute.">
                <p className="text-sm text-muted">
                  Rows already imported from <b>{mapping.sourceName}</b> are updated, unchanged rows are left alone{stats.rejected ? `, and the ${fmtNum(stats.rejected)} rejected rows are skipped` : ""}.
                </p>
              </ActionForm>
            )}
          </CardBody>
        </Card>
      )}
    </>
  );
}

function MappingTable({ spec, mapping, headers, samples, editable }: { spec: (typeof ENTITIES)[EntityKey]; mapping: MappingState; headers: string[]; samples: Record<string, string>[]; editable?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm">
        <thead className="text-left text-xs text-muted">
          <tr><th className="py-1.5 pr-3 font-medium">Field</th><th className="py-1.5 pr-3 font-medium">Column in your file</th><th className="py-1.5 pr-3 font-medium">Sample values</th></tr>
        </thead>
        <tbody>
          {spec.fields.map((f) => {
            const col = mapping.fields[f.key];
            const by = col ? mapping.suggestedBy?.[f.key] : undefined;
            return (
              <tr key={f.key} className="border-t border-border align-top">
                <td className="py-2 pr-3">
                  <span className="font-medium">{f.label}{f.required && <span className="text-bad"> *</span>}</span>
                  {f.help && <span className="block text-xs text-muted">{f.help}</span>}
                </td>
                <td className="py-2 pr-3">
                  {editable ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Select name={`field:${f.key}`} defaultValue={col ?? ""} aria-label={f.label} className="w-56">
                        <option value="">— not in file —</option>
                        {headers.map((h) => <option key={h} value={h}>{h}</option>)}
                      </Select>
                      {(f.type === "date" || f.type === "datetime") && col && (
                        <Select name={`order:${f.key}`} defaultValue={mapping.dateOrders?.[f.key] ?? "MDY"} aria-label={`${f.label} date order`} className="w-40">
                          <option value="MDY">Month/Day/Year</option><option value="DMY">Day/Month/Year</option><option value="YMD">Year-Month-Day</option>
                        </Select>
                      )}
                      {by && <Badge tone={by === "ai" ? "warn" : "neutral"}>{BY_LABEL[by] ?? by}</Badge>}
                    </div>
                  ) : (col ?? <span className="text-muted">—</span>)}
                </td>
                <td className="max-w-72 truncate py-2 pr-3 text-xs text-muted">{col ? samples.map((s) => s[col]).filter(Boolean).slice(0, 3).join(" · ") : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Tiles({ items }: { items: [string, number | undefined][] }) {
  return (
    <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-md border border-border px-3 py-2">
          <dt className="text-xs text-muted">{k}</dt>
          <dd className="num text-lg font-semibold">{fmtNum(v ?? 0)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Matching({ stats }: { stats: PreviewStats }) {
  const ents = Object.entries(stats.entities ?? {});
  if (!ents.length) return null;
  return (
    <div className="mb-4">
      <h3 className="mb-1.5 text-sm font-semibold">Matching to your records</h3>
      <ul className="space-y-1 text-sm">
        {ents.map(([t, s]) => {
          const matched = s.link + s.vin + s.exact + s.normalized;
          return (
            <li key={t}>
              <b>{ENTITY_NOUN[t] ?? t}:</b> {fmtNum(matched)} matched{s.normalized ? ` (${fmtNum(s.normalized)} written differently, matched by number or name)` : ""}
              {s.created ? `, ${fmtNum(s.created)} new` : ""}
              {s.unmatched ? <span className="text-warn">, {fmtNum(s.unmatched)} not found</span> : ""}
              {stats.unmatched?.[t as keyof typeof stats.unmatched]?.length ? (
                <span className="text-muted"> ({stats.unmatched[t as keyof typeof stats.unmatched]!.slice(0, 6).map((u) => `"${u.ref}"`).join(", ")}). Link them on the Data Health page after importing.</span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Issues({ stats }: { stats: PreviewStats }) {
  if (!stats.issues.length) return <p className="mb-4 text-sm text-good">No problems found.</p>;
  const tone = { error: "bad", skipped: "neutral", warning: "warn" } as const;
  const word = { error: "Rejected", skipped: "Skipped", warning: "Warning" } as const;
  return (
    <div className="mb-4">
      <h3 className="mb-1.5 text-sm font-semibold">Problems</h3>
      <table className="w-full text-sm">
        <tbody>
          {stats.issues.slice(0, 20).map((i) => (
            <tr key={i.severity + i.message} className="border-t border-border">
              <td className="w-24 py-1.5"><Badge tone={tone[i.severity]}>{word[i.severity]}</Badge></td>
              <td className="py-1.5">{i.message}</td>
              <td className="num py-1.5 text-right">{fmtNum(i.count)} rows</td>
              <td className="py-1.5 pl-3 text-xs text-muted">row {i.rows.slice(0, 5).join(", ")}{i.count > 5 ? ", …" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function fmtValue(f: FieldSpec, v: unknown, tz: string) {
  if (v === null || v === undefined || v === "") return "";
  if (f.type === "money") return fmtMoney2(Number(v));
  if (f.type === "datetime") return new Date(String(v)).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  if (f.type === "date") return fmtDate(String(v));
  if (f.type === "number" || f.type === "integer") return Number(v).toLocaleString("en-US", { maximumFractionDigits: 3 });
  return String(v);
}

function Sample({ rows, spec, mapping, tz }: { rows: PreviewRow[]; spec: (typeof ENTITIES)[EntityKey]; mapping: MappingState; tz: string }) {
  const fields = spec.fields.filter((f) => mapping.fields[f.key]).slice(0, 10);
  return (
    <div className="mb-2">
      <h3 className="mb-1.5 text-sm font-semibold">Rows as they will be imported</h3>
      <p className="mb-2 text-xs text-muted">Rows with problems are shown first. Times are in {tz.replace("_", " ")}.</p>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[900px] text-xs">
          <thead className="bg-surface-2 text-left text-muted">
            <tr><th className="px-2 py-1.5 font-medium">Row</th><th className="min-w-56 px-2 py-1.5 font-medium">Problems</th>{fields.map((f) => <th key={f.key} className="whitespace-nowrap px-2 py-1.5 font-medium">{f.label}</th>)}</tr>
          </thead>
          <tbody className="num">
            {rows.map((r) => {
              const bad = new Set(r.errors.map((e) => e.field));
              const warn = new Set(r.warnings.map((e) => e.field));
              return (
                <tr key={r.row} className={cn("border-t border-border", r.errors.length && "bg-bad/5", r.duplicate && "opacity-60")}>
                  <td className="px-2 py-1">{r.row}</td>
                  <td className={cn("px-2 py-1 text-left", r.errors.length ? "text-bad" : "text-warn")}>
                    {r.duplicate ? "Duplicate, skipped" : [...r.errors.map((e) => e.message), ...r.warnings.map((w) => w.message)].join("; ")}
                  </td>
                  {fields.map((f) => (
                    <td key={f.key} className={cn("whitespace-nowrap px-2 py-1", bad.has(f.key) && "font-medium text-bad", !bad.has(f.key) && warn.has(f.key) && "text-warn")}>
                      {fmtValue(f, r.values[f.key], tz)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Result({ slug, id, stats, source }: { slug: string; id: string; stats: PreviewStats & Partial<CommitStats>; source: string }) {
  return (
    <Card className="mb-5 border-good/40">
      <CardHeader title="Imported" description={`From source "${source}". Every number in the app has been recalculated and the Data Health Check has run.`} />
      <CardBody>
        <Tiles items={[["Rows", stats.total], ["New", stats.created], ["Updated", stats.updated], ["Unchanged or duplicate", stats.skipped], ["Rejected", stats.rejected]]} />
        <Matching stats={stats} />
        <Issues stats={stats} />
        <div className="flex flex-wrap gap-3 text-sm">
          {stats.issues.length > 0 && (
            <a href={`/${slug}/data/imports/${id}/errors`} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 hover:bg-surface-2">
              <Download className="h-4 w-4" aria-hidden /> Download problem rows (CSV)
            </a>
          )}
          <Link href={`/${slug}/data/health`} className="rounded-md border border-border bg-surface px-3 py-1.5 hover:bg-surface-2">Data Health</Link>
          <Link href={`/${slug}`} className="rounded-md bg-brand px-3 py-1.5 text-brand-fg hover:opacity-90">See the Overview</Link>
          <Link href={`/${slug}/data/imports`} className="rounded-md px-3 py-1.5 text-brand hover:underline">Import another file</Link>
        </div>
      </CardBody>
    </Card>
  );
}
