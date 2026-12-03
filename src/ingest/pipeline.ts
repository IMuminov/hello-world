/**
 * The file importer (PLAN.md 8.2): stage → map → preview → commit.
 *
 * - stage: the parsed file is stored untouched in raw_records (one row per data row, with its row number) under an
 *   import_batches row. Raw is never modified, so any batch can be re-processed with a corrected mapping.
 * - map: a column mapping is proposed (a saved mapping whose columns are all in the file, else header heuristics,
 *   else a language model for what is left) and confirmed by the user.
 * - preview: every row is parsed and checked and entities are matched in dry-run mode. Nothing is written except
 *   the batch's mapping and statistics.
 * - commit: rows are upserted into the canonical tables keyed on (org, source, external id), so importing the same
 *   file twice changes nothing; trucks, drivers and customers are resolved (src/ingest/resolve.ts); the mapping is
 *   saved under the source name; facts are rebuilt.
 *
 * All functions take a tenant-scoped transaction (withOrg), so row-level security applies throughout.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { marketLookup } from "@/db/reference";
import { columnMappings, importBatches } from "@/db/schema";
import { rebuildFacts } from "@/metrics/facts";
import {
  ENTITIES, detectDateOrders, driverType, equipmentType, expenseCategory, fuelProduct, guessEntity, loadStatus, suggestMapping, transformRow, truckOwnership,
  type EntityKey, type Issue, type Mapping, type RowResult, type Suggestion, type Values,
} from "./entities";
import type { ParsedTable } from "./parse";
import { Resolver, type EntityType, type MatchHow } from "./resolve";

export type BatchCtx = { orgId: string; userId: string | null; timeZone: string };

/** The mapping as stored on a batch and in column_mappings. */
export type MappingState = Mapping & {
  sourceName: string;
  /** How each field's column was chosen, for the mapping screen. */
  suggestedBy?: Record<string, Suggestion["by"] | "user">;
  /** The saved mapping this proposal came from, if any. */
  savedFrom?: string;
};

export type RowIssue = { row: number; field?: string; message: string; severity: "error" | "warning" | "skipped" };

export type PreviewStats = {
  total: number;
  valid: number;
  withWarnings: number;
  rejected: number;
  duplicates: number;
  dateRange: { from: string | null; to: string | null };
  issues: { message: string; severity: RowIssue["severity"]; count: number; rows: number[] }[];
  entities: Partial<Record<EntityType, Record<MatchHow, number>>>;
  unmatched: Partial<Record<EntityType, { ref: string; rows: number }[]>>;
};

export type CommitStats = PreviewStats & { created: number; updated: number; skipped: number; factsMs: number };

export const sourceKey = (name: string) => "file:" + (name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "upload");

// ---------------------------------------------------------------------------------------------
// Stage
// ---------------------------------------------------------------------------------------------
/** Propose a mapping: the best saved mapping whose columns all appear in the file, else header heuristics. */
export async function proposeMapping(tx: Tx, orgId: string, headers: string[], fileName: string): Promise<MappingState> {
  const saved = await tx.select().from(columnMappings).where(eq(columnMappings.orgId, orgId)).orderBy(desc(columnMappings.updatedAt));
  const hs = new Set(headers);
  let best: { row: (typeof saved)[number]; n: number } | null = null;
  for (const row of saved) {
    const m = row.mapping as Partial<MappingState>;
    const cols = Object.values(m.fields ?? {});
    if (!cols.length || !cols.every((c) => hs.has(c))) continue;
    if (!best || cols.length > best.n) best = { row, n: cols.length };
  }
  if (best) {
    const m = best.row.mapping as unknown as MappingState;
    return {
      entity: best.row.entity as EntityKey, fields: m.fields, dateOrders: m.dateOrders, sourceName: best.row.sourceName, savedFrom: best.row.sourceName,
      suggestedBy: Object.fromEntries(Object.keys(m.fields).map((k) => [k, "saved" as const])),
    };
  }
  const entity = guessEntity(headers);
  const sug = suggestMapping(entity, headers);
  return {
    entity,
    fields: Object.fromEntries(sug.map((s) => [s.field, s.header])),
    suggestedBy: Object.fromEntries(sug.map((s) => [s.field, s.by])),
    sourceName: defaultSourceName(entity, fileName),
  };
}

function defaultSourceName(entity: EntityKey, fileName: string) {
  const base = fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").replace(/\b\d{6,}\b|\b\d{4}-\d{2}-\d{2}\b/g, "").replace(/\s+/g, " ").trim();
  return (base || `${ENTITIES[entity].label} file`).slice(0, 60);
}

const rowHash = (cells: unknown) => createHash("sha256").update(JSON.stringify(cells)).digest("hex").slice(0, 32);

/** Store the parsed file as an import batch with its raw rows. Returns the batch id. */
export async function stageBatch(tx: Tx, ctx: BatchCtx, file: { name: string; size: number }, table: ParsedTable, mapping: MappingState): Promise<string> {
  const [batch] = await tx.insert(importBatches).values({
    orgId: ctx.orgId, sourceName: mapping.sourceName, entity: mapping.entity, fileName: file.name, fileSize: file.size,
    headers: table.headers, detected: { format: table.format, delimiter: table.delimiter, sheet: table.sheet, headerRow: table.headerRow },
    mapping: mapping as unknown as Record<string, unknown>, status: "uploaded", rowCount: table.rows.length, createdBy: ctx.userId,
  }).returning({ id: importBatches.id });
  const id = batch!.id;
  const CHUNK = 4000;
  for (let i = 0; i < table.rows.length; i += CHUNK) {
    const part = table.rows.slice(i, i + CHUNK).map((r) => ({
      n: r.rowNumber,
      p: Object.fromEntries(table.headers.map((h, c) => [h, r.cells[c] ?? ""])),
      h: rowHash(r.cells),
    }));
    await tx.execute(sql`
      insert into raw_records (org_id, batch_id, entity, row_number, payload, hash)
      select ${ctx.orgId}, ${id}, ${mapping.entity}, x.n, x.p, x.h
      from jsonb_to_recordset(${JSON.stringify(part)}::jsonb) as x(n int, p jsonb, h text)`);
  }
  return id;
}

export async function getBatch(tx: Tx, orgId: string, id: string) {
  const [b] = await tx.select().from(importBatches).where(and(eq(importBatches.orgId, orgId), eq(importBatches.id, id))).limit(1);
  return b ?? null;
}

export async function rawRows(tx: Tx, batchId: string, limit?: number) {
  return (await tx.execute(sql`
    select id, row_number, payload from raw_records where batch_id = ${batchId} order by row_number ${limit ? sql`limit ${limit}` : sql``}`)) as unknown as { id: number; row_number: number; payload: Record<string, string> }[];
}

/** Save a user-confirmed mapping on the batch (and retag its raw rows if the entity changed). */
export async function setBatchMapping(tx: Tx, orgId: string, batchId: string, mapping: MappingState) {
  const b = await getBatch(tx, orgId, batchId);
  if (!b) throw new Error("Import not found.");
  if (b.status === "committed" || b.status === "committing") throw new Error("This import has already been committed.");
  const records = (await rawRows(tx, batchId, 5000)).map((r) => r.payload);
  const m: MappingState = { ...mapping, dateOrders: { ...detectDateOrders(mapping.entity, mapping.fields, records), ...(mapping.dateOrders ?? {}) } };
  await tx.update(importBatches).set({ mapping: m as unknown as Record<string, unknown>, entity: m.entity, sourceName: m.sourceName, source: sourceKey(m.sourceName) }).where(eq(importBatches.id, batchId));
  if (b.entity !== m.entity) await tx.execute(sql`update raw_records set entity = ${m.entity} where batch_id = ${batchId}`);
  return m;
}

// ---------------------------------------------------------------------------------------------
// Row processing shared by preview and commit
// ---------------------------------------------------------------------------------------------
type Prepared = { rawId: number; row: number; res: RowResult; key: string; dupOf?: number };

/** External id of a row: the record's own id where the file has one, else a hash of what identifies it. */
function externalKey(entity: EntityKey, v: Values): string {
  const s = (k: string) => (v[k] instanceof Date ? (v[k] as Date).toISOString() : v[k] === null || v[k] === undefined ? "" : String(v[k]));
  switch (entity) {
    case "loads": return s("reference");
    case "fuel": return s("transaction_id") || "h:" + rowHash(["txn_at", "card", "truck", "driver_code", "gallons", "amount", "price_per_gallon", "stop_name", "city", "state", "product"].map(s));
    case "trucks": return s("unit");
    case "drivers": return s("driver_code") || s("name");
    case "expenses": return s("expense_id") || "h:" + rowHash(["expense_date", "category", "amount", "truck", "driver_code", "load_reference", "description"].map(s));
  }
}

function prepare(mapping: MappingState, raws: { id: number; row_number: number; payload: Record<string, string> }[], tz: string): Prepared[] {
  const seen = new Map<string, { row: number; hash: string }>();
  const out: Prepared[] = [];
  for (const r of raws) {
    const res = transformRow(mapping, r.payload, tz);
    if (mapping.entity === "loads" && !res.errors.length) {
      const v = res.values;
      if (v.linehaul !== null && v.total_rate !== null) {
        const sum = (v.linehaul as number) + ((v.fuel_surcharge as number) ?? 0) + ((v.accessorials as number) ?? 0);
        if (Math.abs(sum - (v.total_rate as number)) > 100) res.warnings.push({ field: "total_rate", message: "Total does not equal line haul + fuel surcharge + accessorials" });
      }
    }
    const key = res.errors.length ? "" : externalKey(mapping.entity, res.values);
    const p: Prepared = { rawId: r.id, row: r.row_number, res, key };
    if (key) {
      const h = rowHash(Object.values(r.payload));
      const prev = seen.get(key);
      if (prev) p.dupOf = prev.row;
      else seen.set(key, { row: r.row_number, hash: h });
    }
    out.push(p);
  }
  return out;
}

function issuesOf(prepared: Prepared[], mapping: MappingState): RowIssue[] {
  const label = { loads: "load number", fuel: "transaction", trucks: "unit number", drivers: "driver", expenses: "expense" }[mapping.entity];
  const out: RowIssue[] = [];
  for (const p of prepared) {
    for (const e of p.res.errors) out.push({ row: p.row, field: e.field, message: e.message, severity: "error" });
    if (p.dupOf) out.push({ row: p.row, message: `Duplicate: same ${label} as an earlier row; the earlier row was kept`, severity: "skipped" });
    if (!p.res.errors.length && !p.dupOf) for (const w of p.res.warnings) out.push({ row: p.row, field: w.field, message: w.message, severity: "warning" });
  }
  return out;
}

function summarize(prepared: Prepared[], issues: RowIssue[], resolver: Resolver | null, mapping: MappingState): PreviewStats {
  const groups = new Map<string, { message: string; severity: RowIssue["severity"]; count: number; rows: number[] }>();
  for (const i of issues) {
    // Group by message without the cell value, e.g. 'Pickup date: "13/45/2026" is not a date' → 'Pickup date: … is not a date'.
    const msg = i.message.replace(/"[^"]*"/, "…");
    const k = `${i.severity}|${msg}`;
    const g = groups.get(k) ?? { message: msg, severity: i.severity, count: 0, rows: [] };
    g.count++;
    if (g.rows.length < 8) g.rows.push(i.row);
    groups.set(k, g);
  }
  const ok = prepared.filter((p) => !p.res.errors.length && !p.dupOf);
  const dateField = { loads: "delivery_at", fuel: "txn_at", trucks: "", drivers: "hire_date", expenses: "expense_date" }[mapping.entity];
  let from: string | null = null, to: string | null = null;
  if (dateField) {
    for (const p of ok) {
      const v = p.res.values[dateField] ?? (mapping.entity === "loads" ? p.res.values.pickup_at : null);
      const d = v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === "string" ? v : null;
      if (!d) continue;
      if (!from || d < from) from = d;
      if (!to || d > to) to = d;
    }
  }
  const sevOrder = { error: 0, skipped: 1, warning: 2 };
  const entities: PreviewStats["entities"] = {};
  const unmatched: PreviewStats["unmatched"] = {};
  if (resolver) {
    for (const t of ["truck", "driver", "customer", "trailer"] as EntityType[]) {
      const s = resolver.stats[t];
      if (Object.values(s).some((n) => n > 0)) entities[t] = { ...s };
      const u = [...resolver.unmatched[t].entries()].sort((a, b) => b[1] - a[1]).map(([ref, rows]) => ({ ref, rows }));
      if (u.length) unmatched[t] = u.slice(0, 50);
    }
  }
  return {
    total: prepared.length,
    valid: ok.length,
    withWarnings: ok.filter((p) => p.res.warnings.length).length,
    rejected: prepared.filter((p) => p.res.errors.length).length,
    duplicates: prepared.filter((p) => !p.res.errors.length && p.dupOf).length,
    dateRange: { from, to },
    issues: [...groups.values()].sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity] || b.count - a.count),
    entities, unmatched,
  };
}

// ---------------------------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------------------------
export type PreviewRow = { row: number; values: Values; errors: Issue[]; warnings: Issue[]; duplicate: boolean };

export async function previewBatch(tx: Tx, ctx: BatchCtx, batchId: string): Promise<{ stats: PreviewStats; sample: PreviewRow[] }> {
  const b = await getBatch(tx, ctx.orgId, batchId);
  if (!b) throw new Error("Import not found.");
  const mapping = b.mapping as unknown as MappingState;
  const prepared = prepare(mapping, await rawRows(tx, batchId), ctx.timeZone);
  const resolver = new Resolver(tx, ctx.orgId, sourceKey(mapping.sourceName), true);
  await resolver.load();
  for (const p of prepared) if (!p.res.errors.length && !p.dupOf) await resolveRow(resolver, mapping.entity, p.res.values);
  const issues = issuesOf(prepared, mapping);
  const stats = summarize(prepared, issues, resolver, mapping);
  // Rows with problems first, so the preview shows what needs attention.
  const flagged = prepared.filter((p) => p.res.errors.length || p.dupOf || p.res.warnings.length).slice(0, 15);
  const clean = prepared.filter((p) => !p.res.errors.length && !p.dupOf && !p.res.warnings.length).slice(0, 25 - flagged.length);
  const sample = [...flagged, ...clean].sort((a, b) => a.row - b.row).map((p) => ({ row: p.row, values: p.res.values, errors: p.res.errors, warnings: p.res.warnings, duplicate: Boolean(p.dupOf) }));
  await tx.update(importBatches).set({ status: "mapped", stats: { ...stats, sample } as unknown as Record<string, unknown> }).where(eq(importBatches.id, batchId));
  return { stats, sample };
}

/** Which master data each entity matches and whether it may create it. */
type Refs = { customerId?: string | null; truckId?: string | null; trailerId?: string | null; driverId?: string | null };
async function resolveRow(r: Resolver, entity: EntityKey, v: Values): Promise<Refs> {
  const s = (k: string) => (typeof v[k] === "string" ? (v[k] as string) : null);
  switch (entity) {
    case "loads":
      return {
        customerId: await r.customer(s("customer"), { create: true }),
        truckId: await r.unit("truck", s("truck"), { create: true }),
        trailerId: await r.unit("trailer", s("trailer"), { create: true }),
        driverId: await r.driver(s("driver"), s("driver_code"), { create: true }),
      };
    case "fuel":
      // A fuel card never creates trucks or drivers: an unknown unit is usually a typo or a different format.
      return { truckId: await r.unit("truck", s("truck"), { create: false }), driverId: await r.driver(null, s("driver_code"), { create: false }) };
    case "trucks":
      return { truckId: await r.unit("truck", s("unit"), { vin: s("vin"), create: true }) };
    case "drivers":
      return { driverId: await r.driver(s("name"), s("driver_code"), { create: true }) };
    case "expenses":
      return { truckId: await r.unit("truck", s("truck"), { create: false }), driverId: await r.driver(null, s("driver_code"), { create: false }) };
  }
}

// ---------------------------------------------------------------------------------------------
// Commit
// ---------------------------------------------------------------------------------------------
type Col = [name: string, pgType: string];

/** Bulk upsert keyed on `key`; a row only counts as updated when one of its values actually changed. */
async function upsert(tx: Tx, table: string, key: string[], cols: Col[], rows: Record<string, unknown>[], extraSet = "") {
  let created = 0, updated = 0;
  const names = cols.map((c) => c[0]);
  const compare = names.filter((n) => !key.includes(n) && n !== "raw_record_id");
  const setList = names.filter((n) => !key.includes(n) && n !== "org_id").map((n) => `${n} = excluded.${n}`).join(", ");
  for (let i = 0; i < rows.length; i += 3000) {
    const res = (await tx.execute(sql`
      insert into ${sql.identifier(table)} (${sql.raw(names.join(", "))})
      select ${sql.raw(names.map((n) => `x.${n}`).join(", "))}
      from jsonb_to_recordset(${JSON.stringify(rows.slice(i, i + 3000))}::jsonb) as x(${sql.raw(cols.map(([n, t]) => `${n} ${t}`).join(", "))})
      on conflict (${sql.raw(key.join(", "))}) do update set ${sql.raw(setList + extraSet)}
      where (${sql.raw(compare.map((n) => `${table}.${n}`).join(", "))}) is distinct from (${sql.raw(compare.map((n) => `excluded.${n}`).join(", "))})
      returning (${sql.raw(table)}.xmax = 0) as inserted`)) as unknown as { inserted: boolean }[];
    for (const r of res) r.inserted ? created++ : updated++;
  }
  return { created, updated };
}

type V = Values[string] | undefined;
const iso = (v: V) => (v instanceof Date ? v.toISOString() : null);
const str = (v: V) => (typeof v === "string" && v !== "" ? v : null);
const numv = (v: V) => (typeof v === "number" ? v : null);

export async function commitBatch(tx: Tx, ctx: BatchCtx, batchId: string, opts: { rebuild?: boolean } = {}): Promise<CommitStats> {
  const b = await getBatch(tx, ctx.orgId, batchId);
  if (!b) throw new Error("Import not found.");
  if (b.status === "committed") throw new Error("This import has already been committed.");
  const mapping = b.mapping as unknown as MappingState;
  const source = sourceKey(mapping.sourceName);
  const prepared = prepare(mapping, await rawRows(tx, batchId), ctx.timeZone);
  const resolver = new Resolver(tx, ctx.orgId, source);
  await resolver.load();
  const good = prepared.filter((p) => !p.res.errors.length && !p.dupOf);
  const refs: Refs[] = [];
  for (const p of good) refs.push(await resolveRow(resolver, mapping.entity, p.res.values));
  await resolver.saveLinks();

  let created = 0, updated = 0;
  const e = mapping.entity;
  if (e === "loads") {
    const markets = marketLookup();
    const rows = good.map((p, i) => {
      const v = p.res.values;
      const fsc = numv(v.fuel_surcharge) ?? 0, acc = numv(v.accessorials) ?? 0;
      const linehaul = numv(v.linehaul) ?? (numv(v.total_rate) ?? 0) - fsc - acc;
      const r = refs[i]!;
      return {
        org_id: ctx.orgId, reference: v.reference, customer_id: r.customerId, status: loadStatus(str(v.status)), equipment_type: equipmentType(str(v.equipment)),
        truck_id: r.truckId, trailer_id: r.trailerId, driver_id: r.driverId, dispatcher: str(v.dispatcher),
        loaded_miles: numv(v.loaded_miles), empty_miles: numv(v.empty_miles),
        linehaul_cents: linehaul, fuel_surcharge_cents: fsc, accessorial_cents: acc, driver_pay_cents: numv(v.driver_pay),
        pickup_at: iso(v.pickup_at), delivery_at: iso(v.delivery_at),
        origin_city: str(v.origin_city), origin_state: str(v.origin_state), origin_zip: str(v.origin_zip),
        dest_city: str(v.dest_city), dest_state: str(v.dest_state), dest_zip: str(v.dest_zip),
        origin_market: markets.resolve(str(v.origin_zip), str(v.origin_state)), dest_market: markets.resolve(str(v.dest_zip), str(v.dest_state)),
        source, external_id: p.key, raw_record_id: p.rawId,
      };
    });
    ({ created, updated } = await upsert(tx, "loads", ["org_id", "source", "external_id"], [
      ["org_id", "uuid"], ["reference", "text"], ["customer_id", "uuid"], ["status", "text"], ["equipment_type", "text"], ["truck_id", "uuid"], ["trailer_id", "uuid"],
      ["driver_id", "uuid"], ["dispatcher", "text"], ["loaded_miles", "float8"], ["empty_miles", "float8"], ["linehaul_cents", "int"], ["fuel_surcharge_cents", "int"],
      ["accessorial_cents", "int"], ["driver_pay_cents", "int"], ["pickup_at", "timestamptz"], ["delivery_at", "timestamptz"], ["origin_city", "text"], ["origin_state", "text"],
      ["origin_zip", "text"], ["dest_city", "text"], ["dest_state", "text"], ["dest_zip", "text"], ["origin_market", "text"], ["dest_market", "text"], ["source", "text"],
      ["external_id", "text"], ["raw_record_id", "bigint"],
    ], rows, ", updated_at = now()"));
  } else if (e === "fuel") {
    const rows = good.map((p, i) => {
      const v = p.res.values;
      const gallons = numv(v.gallons) ?? 0;
      const ppg = numv(v.price_per_gallon);
      const amount = numv(v.amount) ?? Math.round(gallons * (ppg ?? 0) * 100);
      const ppgMilli = ppg !== null ? Math.round(ppg * 1000) : gallons ? Math.round((amount * 10) / gallons) : 0;
      const card = str(v.card);
      return {
        org_id: ctx.orgId, truck_id: refs[i]!.truckId, driver_id: refs[i]!.driverId, truck_ref: str(v.truck), driver_ref: str(v.driver_code), txn_at: iso(v.txn_at),
        stop_name: str(v.stop_name), city: str(v.city), state: str(v.state), gallons, price_per_gallon_milli: ppgMilli, amount_cents: amount,
        product: fuelProduct(str(v.product)), vendor: str(v.vendor), card_last4: card ? card.replace(/\D/g, "").slice(-4) || null : null,
        source, external_id: p.key, raw_record_id: p.rawId,
      };
    });
    ({ created, updated } = await upsert(tx, "fuel_transactions", ["org_id", "source", "external_id"], [
      ["org_id", "uuid"], ["truck_id", "uuid"], ["driver_id", "uuid"], ["truck_ref", "text"], ["driver_ref", "text"], ["txn_at", "timestamptz"], ["stop_name", "text"],
      ["city", "text"], ["state", "text"], ["gallons", "float8"], ["price_per_gallon_milli", "int"], ["amount_cents", "int"], ["product", "text"], ["vendor", "text"],
      ["card_last4", "text"], ["source", "text"], ["external_id", "text"], ["raw_record_id", "bigint"],
    ], rows));
  } else if (e === "trucks" || e === "drivers") {
    const rows = good.map((p, i) => ({ id: e === "trucks" ? refs[i]!.truckId : refs[i]!.driverId, v: p.res.values }));
    const changed = (e === "trucks"
      ? await tx.execute(sql`
          update trucks t set vin = coalesce(x.vin, t.vin), make = coalesce(x.make, t.make), model = coalesce(x.model, t.model), year = coalesce(x.year, t.year),
            status = coalesce(x.status, t.status), ownership = coalesce(x.ownership, t.ownership), tank_gallons = coalesce(x.tank_gallons, t.tank_gallons)
          from jsonb_to_recordset(${JSON.stringify(rows.map(({ id, v }) => ({
            id, vin: str(v.vin)?.toUpperCase().replace(/\s/g, "") ?? null, make: str(v.make), model: str(v.model), year: numv(v.year),
            status: str(v.status) ? (/inact|sold|retire|out of service|terminat|no$|false|0/i.test(str(v.status)!) ? "inactive" : "active") : null,
            ownership: truckOwnership(str(v.ownership)), tank_gallons: numv(v.tank_gallons),
          })))}::jsonb) as x(id uuid, vin text, make text, model text, year int, status text, ownership text, tank_gallons int)
          where t.id = x.id and (t.vin, t.make, t.model, t.year, t.status, t.ownership, t.tank_gallons) is distinct from
            (coalesce(x.vin, t.vin), coalesce(x.make, t.make), coalesce(x.model, t.model), coalesce(x.year, t.year), coalesce(x.status, t.status), coalesce(x.ownership, t.ownership), coalesce(x.tank_gallons, t.tank_gallons))
          returning t.id`)
      : await tx.execute(sql`
          update drivers d set driver_ref = coalesce(x.driver_ref, d.driver_ref), driver_type = coalesce(x.driver_type, d.driver_type), hire_date = coalesce(x.hire_date, d.hire_date),
            termination_date = coalesce(x.termination_date, d.termination_date), home_terminal = coalesce(x.home_terminal, d.home_terminal), pay_rule = coalesce(x.pay_rule, d.pay_rule)
          from jsonb_to_recordset(${JSON.stringify(rows.map(({ id, v }) => ({
            id, driver_ref: str(v.driver_code), driver_type: str(v.driver_type) ? driverType(str(v.driver_type)) : null, hire_date: str(v.hire_date), termination_date: str(v.termination_date),
            home_terminal: str(v.home_terminal), pay_rule: numv(v.pay_per_mile) !== null ? { kind: "per_mile", centsPerMile: Math.round(numv(v.pay_per_mile)! * (numv(v.pay_per_mile)! < 5 ? 100 : 1)) } : null,
          })))}::jsonb) as x(id uuid, driver_ref text, driver_type text, hire_date date, termination_date date, home_terminal text, pay_rule jsonb)
          where d.id = x.id and (d.driver_ref, d.driver_type, d.hire_date, d.termination_date, d.home_terminal, d.pay_rule) is distinct from
            (coalesce(x.driver_ref, d.driver_ref), coalesce(x.driver_type, d.driver_type), coalesce(x.hire_date, d.hire_date), coalesce(x.termination_date, d.termination_date), coalesce(x.home_terminal, d.home_terminal), coalesce(x.pay_rule, d.pay_rule))
          returning d.id`)) as unknown as { id: string }[];
    created = resolver.createdIds.size;
    updated = new Set(changed.map((r) => r.id).filter((id) => !resolver.createdIds.has(id))).size;
  } else if (e === "expenses") {
    const loadIds = new Map<string, string>();
    const refsWanted = [...new Set(good.map((p) => str(p.res.values.load_reference)).filter(Boolean))] as string[];
    if (refsWanted.length) {
      const rs = (await tx.execute(sql`select reference, id from loads where org_id = ${ctx.orgId} and reference = any(${refsWanted}::text[])`)) as unknown as { reference: string; id: string }[];
      for (const r of rs) loadIds.set(r.reference, r.id);
    }
    const rows = good.map((p, i) => {
      const v = p.res.values;
      return {
        org_id: ctx.orgId, expense_date: str(v.expense_date), category: expenseCategory(str(v.category)), amount_cents: numv(v.amount),
        truck_id: refs[i]!.truckId, driver_id: refs[i]!.driverId, load_id: loadIds.get(str(v.load_reference) ?? "") ?? null,
        description: [str(v.category), str(v.description)].filter(Boolean).join(" · ") || null, source, external_id: p.key, raw_record_id: p.rawId,
      };
    });
    ({ created, updated } = await upsert(tx, "expenses", ["org_id", "source", "external_id"], [
      ["org_id", "uuid"], ["expense_date", "date"], ["category", "text"], ["amount_cents", "int"], ["truck_id", "uuid"], ["driver_id", "uuid"], ["load_id", "uuid"],
      ["description", "text"], ["source", "text"], ["external_id", "text"], ["raw_record_id", "bigint"],
    ], rows));
  }

  const issues = issuesOf(prepared, mapping);
  const pre = summarize(prepared, issues, resolver, mapping);
  const skipped = pre.valid - created - updated + pre.duplicates;
  const facts = opts.rebuild === false ? { ms: 0 } : await rebuildFacts(tx, ctx.orgId);
  const stats: CommitStats = { ...pre, created, updated, skipped, factsMs: facts.ms };

  await tx.update(importBatches).set({
    status: "committed", source, stats: stats as unknown as Record<string, unknown>,
    createdCount: created, updatedCount: updated, skippedCount: skipped, rejectedCount: pre.rejected, warningCount: issues.filter((i) => i.severity === "warning").length,
    errors: issues.slice(0, 50_000), committedAt: new Date(),
  }).where(eq(importBatches.id, batchId));

  // Save the mapping for the next upload from the same source ("the second upload is one click").
  const saved = { entity: mapping.entity, fields: mapping.fields, dateOrders: mapping.dateOrders, sourceName: mapping.sourceName };
  await tx.insert(columnMappings).values({ orgId: ctx.orgId, sourceName: mapping.sourceName, entity: mapping.entity, mapping: saved })
    .onConflictDoUpdate({ target: [columnMappings.orgId, columnMappings.sourceName, columnMappings.entity], set: { mapping: saved, updatedAt: new Date() } });
  return stats;
}
