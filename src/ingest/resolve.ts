/**
 * Entity resolution (PLAN.md 8.1): "Unit 214" in the TMS, a VIN in the ELD and "TRK0214" on the fuel card must
 * become one truck. Order of matching:
 *
 *   1. a link already decided for this source and reference (entity_links; a user's decision always wins)
 *   2. VIN (trucks)
 *   3. exact unit number / driver code / name
 *   4. normalised unit number ("TRK0214" → "214") or normalised name (case, punctuation, Inc/LLC ignored),
 *      only when exactly one existing record matches
 *   5. otherwise create it (when the source is a master source for it, e.g. a load export for trucks) or leave
 *      it unmatched for the user to decide on the Data Health page (e.g. a fuel card unit nobody knows).
 *
 * Every automatic decision is stored in entity_links (decided_by "auto") so it is visible and can be overridden.
 * Runs inside withOrg, so it only ever sees the organisation's own records.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { normalizeName, normalizeUnit } from "./values";

export type EntityType = "truck" | "driver" | "customer" | "trailer";
export type MatchHow = "link" | "vin" | "exact" | "normalized" | "created" | "unmatched";

type Rec = { id: string; key: string; norm: string; vin?: string | null; code?: string | null };

export class Resolver {
  private byType: Record<EntityType, Rec[]> = { truck: [], driver: [], customer: [], trailer: [] };
  private links = new Map<string, { id: string; by: string }>();
  private memo = new Map<string, { id: string | null; how: MatchHow }>();
  private newLinks: { entity: EntityType; ref: string; id: string }[] = [];
  /** Records created in this run. */
  readonly createdIds = new Set<string>();
  readonly stats: Record<EntityType, Record<MatchHow, number>> = {
    truck: blank(), driver: blank(), customer: blank(), trailer: blank(),
  };
  /** References that could not be matched, with how many rows used each. */
  readonly unmatched: Record<EntityType, Map<string, number>> = { truck: new Map(), driver: new Map(), customer: new Map(), trailer: new Map() };

  constructor(private tx: Tx, private orgId: string, private source: string, private dryRun = false) {}

  async load() {
    const q = async <T>(s: ReturnType<typeof sql>) => (await this.tx.execute(s)) as unknown as T[];
    const trucks = await q<{ id: string; unit_number: string; vin: string | null }>(sql`select id, unit_number, vin from trucks where org_id = ${this.orgId}`);
    this.byType.truck = trucks.map((t) => ({ id: t.id, key: t.unit_number, norm: normalizeUnit(t.unit_number), vin: t.vin ? t.vin.toUpperCase().replace(/\s/g, "") : null }));
    const trailers = await q<{ id: string; unit_number: string }>(sql`select id, unit_number from trailers where org_id = ${this.orgId}`);
    this.byType.trailer = trailers.map((t) => ({ id: t.id, key: t.unit_number, norm: normalizeUnit(t.unit_number) }));
    const drivers = await q<{ id: string; name: string; driver_ref: string | null }>(sql`select id, name, driver_ref from drivers where org_id = ${this.orgId}`);
    this.byType.driver = drivers.map((d) => ({ id: d.id, key: d.name, norm: normalizeName(d.name), code: d.driver_ref ? d.driver_ref.trim().toUpperCase() : null }));
    const customers = await q<{ id: string; name: string }>(sql`select id, name from customers where org_id = ${this.orgId}`);
    this.byType.customer = customers.map((c) => ({ id: c.id, key: c.name, norm: normalizeName(c.name) }));
    const links = await q<{ entity: EntityType; external_ref: string; entity_id: string; decided_by: string }>(
      sql`select entity, external_ref, entity_id, decided_by from entity_links where org_id = ${this.orgId} and source = ${this.source}`,
    );
    for (const l of links) this.links.set(`${l.entity}|${l.external_ref}`, { id: l.entity_id, by: l.decided_by });
  }

  private remember(entity: EntityType, ref: string, r: { id: string | null; how: MatchHow }, count = true) {
    this.memo.set(`${entity}|${ref}`, r);
    if (count) this.stats[entity][r.how]++;
    if (r.id && r.how !== "link") this.newLinks.push({ entity, ref, id: r.id });
    if (r.id && r.how === "created") this.createdIds.add(r.id);
    return r;
  }

  private uniqueNorm(entity: EntityType, norm: string) {
    if (!norm) return null;
    const hits = this.byType[entity].filter((x) => x.norm === norm);
    return hits.length === 1 ? hits[0]! : null;
  }

  /** Match a truck (or trailer) by link, VIN, exact or normalised unit number; create it if `create`. */
  async unit(entity: "truck" | "trailer", unitRef: string | null, opts: { vin?: string | null; create: boolean; countRows?: boolean }): Promise<string | null> {
    const ref = (unitRef ?? "").trim();
    const vin = (opts.vin ?? "").toUpperCase().replace(/\s/g, "");
    if (!ref && !vin) return null;
    const memoKey = `${entity}|${ref || vin}`;
    const m = this.memo.get(memoKey);
    if (m) { if (!m.id) this.bump(entity, ref); return m.id; }
    const link = this.links.get(memoKey);
    if (link) return this.remember(entity, ref || vin, { id: link.id, how: "link" }).id;
    const list = this.byType[entity];
    if (vin.length === 17) {
      const v = list.find((x) => x.vin === vin);
      if (v) return this.remember(entity, ref || vin, { id: v.id, how: "vin" }).id;
    }
    if (ref) {
      const exact = list.find((x) => x.key === ref);
      if (exact) return this.remember(entity, ref, { id: exact.id, how: "exact" }).id;
      const norm = this.uniqueNorm(entity, normalizeUnit(ref));
      if (norm) return this.remember(entity, ref, { id: norm.id, how: "normalized" }).id;
    }
    if (opts.create && ref) {
      // Tank size stays unknown (not the column default) until a truck list says otherwise.
      const id = await this.insert(entity === "truck" ? "trucks" : "trailers", { unit_number: ref, ...(entity === "truck" ? { tank_gallons: null, ...(vin ? { vin } : {}) } : {}) });
      list.push({ id, key: ref, norm: normalizeUnit(ref), vin: vin || null });
      return this.remember(entity, ref, { id, how: "created" }).id;
    }
    this.bump(entity, ref || vin);
    return this.remember(entity, ref || vin, { id: null, how: "unmatched" }).id;
  }

  /** Match a driver by link, driver code, or name; create when `create` and a name is known. */
  async driver(name: string | null, code: string | null, opts: { create: boolean }): Promise<string | null> {
    const n = (name ?? "").trim();
    const c = (code ?? "").trim().toUpperCase();
    if (!n && !c) return null;
    const ref = c || n;
    const memoKey = `driver|${ref}`;
    const m = this.memo.get(memoKey);
    if (m) { if (!m.id) this.bump("driver", ref); return m.id; }
    const link = this.links.get(memoKey);
    if (link) return this.remember("driver", ref, { id: link.id, how: "link" }).id;
    const list = this.byType.driver;
    if (c) {
      const byCode = list.find((x) => x.code === c);
      if (byCode) return this.remember("driver", ref, { id: byCode.id, how: "exact" }).id;
    }
    if (n) {
      const exact = list.find((x) => x.key === n);
      if (exact) return this.remember("driver", ref, { id: exact.id, how: "exact" }).id;
      const norm = this.uniqueNorm("driver", normalizeName(n));
      if (norm) return this.remember("driver", ref, { id: norm.id, how: "normalized" }).id;
    }
    if (opts.create && n) {
      const id = await this.insert("drivers", { name: n, driver_ref: c || null });
      list.push({ id, key: n, norm: normalizeName(n), code: c || null });
      return this.remember("driver", ref, { id, how: "created" }).id;
    }
    this.bump("driver", ref);
    return this.remember("driver", ref, { id: null, how: "unmatched" }).id;
  }

  async customer(name: string | null, opts: { create: boolean }): Promise<string | null> {
    const n = (name ?? "").trim();
    if (!n) return null;
    const memoKey = `customer|${n}`;
    const m = this.memo.get(memoKey);
    if (m) { if (!m.id) this.bump("customer", n); return m.id; }
    const link = this.links.get(memoKey);
    if (link) return this.remember("customer", n, { id: link.id, how: "link" }).id;
    const exact = this.byType.customer.find((x) => x.key === n);
    if (exact) return this.remember("customer", n, { id: exact.id, how: "exact" }).id;
    const norm = this.uniqueNorm("customer", normalizeName(n));
    if (norm) return this.remember("customer", n, { id: norm.id, how: "normalized" }).id;
    if (opts.create) {
      const id = await this.insert("customers", { name: n });
      this.byType.customer.push({ id, key: n, norm: normalizeName(n) });
      return this.remember("customer", n, { id, how: "created" }).id;
    }
    this.bump("customer", n);
    return this.remember("customer", n, { id: null, how: "unmatched" }).id;
  }

  private bump(entity: EntityType, ref: string) {
    this.unmatched[entity].set(ref, (this.unmatched[entity].get(ref) ?? 0) + 1);
  }

  private async insert(table: "trucks" | "trailers" | "drivers" | "customers", values: Record<string, unknown>): Promise<string> {
    // In a preview nothing is written: hand out a placeholder id so the preview can count what would be created.
    if (this.dryRun) return `new:${table}:${Object.values(values)[0]}`;
    const cols = Object.keys(values);
    const rows = (await this.tx.execute(sql`
      insert into ${sql.identifier(table)} (org_id, ${sql.join(cols.map((c) => sql.identifier(c)), sql`, `)})
      values (${this.orgId}, ${sql.join(cols.map((c) => sql`${values[c]}`), sql`, `)})
      returning id`)) as unknown as { id: string }[];
    return rows[0]!.id;
  }

  /** Store the automatic decisions made in this run. */
  async saveLinks() {
    if (this.dryRun || !this.newLinks.length) return;
    const rows = this.newLinks.map((l) => ({ entity: l.entity, external_ref: l.ref, entity_id: l.id }));
    for (let i = 0; i < rows.length; i += 2000) {
      await this.tx.execute(sql`
        insert into entity_links (org_id, entity, source, external_ref, entity_id, decided_by)
        select ${this.orgId}, x.entity, ${this.source}, x.external_ref, x.entity_id, 'auto'
        from jsonb_to_recordset(${JSON.stringify(rows.slice(i, i + 2000))}::jsonb) as x(entity text, external_ref text, entity_id uuid)
        on conflict (org_id, entity, source, external_ref) do nothing`);
    }
    this.newLinks = [];
  }
}

function blank(): Record<MatchHow, number> {
  return { link: 0, vin: 0, exact: 0, normalized: 0, created: 0, unmatched: 0 };
}
