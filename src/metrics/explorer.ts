/**
 * Profitability Explorer (PLAN.md 5.3): the same margin model viewed by lane, customer, truck, driver and dispatcher.
 *
 * Every figure in a row comes from queryMetrics with the row's dimension, so a row's numbers equal what the Loads
 * list shows when filtered to it. Two columns come from elsewhere and say so:
 * - "Rate vs same lanes" compares a group's revenue per loaded mile with everyone else's on the same lanes in the
 *   same period (rateVsSameLanes below).
 * - "Days to pay" is from invoices paid in the six months to the end of the period (customerPayments below).
 *
 * Rows also carry plain-language flags ("Loses money once the trip after delivery is counted") so the problems are
 * visible to someone scanning the table without knowing what to look for.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { getDimension, getMetric, laneLabel } from "./definitions";
import { addDays, type DateRange } from "./period";
import { queryMetrics, type MetricValues } from "./query";

export type ExplorerDim = "lane" | "customer" | "truck" | "driver" | "dispatcher";

/** Extra columns that do not come from queryMetrics. */
export type ExtraKey = "rate_vs_lanes" | "days_to_pay";
export type Column = { key: string; label: string; extra?: boolean; help?: string };

type DimConfig = {
  dim: ExplorerDim; path: string; noun: string; plural: string; title: string; description: string;
  minLoads: number; sort: string; dir: "asc" | "desc"; columns: string[]; extras: ExtraKey[];
};

const COMMON = ["loads", "revenue", "total_miles", "deadhead_pct", "revenue_per_mile", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day"];

export const EXPLORER: Record<ExplorerDim, DimConfig> = {
  lane: {
    dim: "lane", path: "lanes", noun: "Lane", plural: "Lanes", title: "Lanes",
    description: "Origin market to destination market. Round-trip margin also counts what it cost to get the truck to its next load after delivering.",
    minLoads: 5, sort: "loads", dir: "desc",
    columns: ["loads", "revenue", "revenue_per_loaded_mile", "deadhead_pct", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day", "avg_next_empty_miles", "round_trip_margin_per_mile", "round_trip_margin_per_day"],
    extras: [],
  },
  customer: {
    dim: "customer", path: "customers", noun: "Customer", plural: "Customers", title: "Customers",
    description: "Brokers and shippers. Rate vs same lanes compares what each customer pays per loaded mile with your other customers on the same lanes.",
    minLoads: 3, sort: "revenue", dir: "desc",
    columns: ["loads", "revenue", "revenue_per_loaded_mile", "total_miles", "deadhead_pct", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day", "round_trip_margin_per_mile"],
    extras: ["rate_vs_lanes", "days_to_pay"],
  },
  truck: {
    dim: "truck", path: "trucks", noun: "Truck", plural: "Trucks", title: "Trucks",
    description: "Each truck's loads and margin. Miles per week counts only weeks in the period.",
    minLoads: 1, sort: "net_margin", dir: "desc",
    columns: [...COMMON, "miles_per_truck_week", "mpg"],
    extras: [],
  },
  driver: {
    dim: "driver", path: "drivers", noun: "Driver", plural: "Drivers", title: "Drivers",
    description: "Each driver's loads and margin. Compare drivers only with peers on similar equipment and lanes: margin depends on the freight they were given.",
    minLoads: 1, sort: "net_margin", dir: "desc",
    columns: [...COMMON, "miles_per_truck_week"],
    extras: [],
  },
  dispatcher: {
    dim: "dispatcher", path: "dispatchers", noun: "Dispatcher", plural: "Dispatchers", title: "Dispatchers",
    description: "Loads grouped by the dispatcher who planned them. Empty miles and miles per truck show how well trucks are kept loaded.",
    minLoads: 1, sort: "revenue", dir: "desc",
    columns: ["loads", "active_trucks", "revenue", "total_miles", "deadhead_pct", "miles_per_truck_week", "revenue_per_mile", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day"],
    extras: [],
  },
};

export const EXPLORER_BY_PATH = new Map(Object.values(EXPLORER).map((c) => [c.path, c]));

const SHORT: Record<string, string> = {
  loads: "Loads", revenue: "Revenue", total_miles: "Miles", deadhead_pct: "Empty %", revenue_per_mile: "Rev / mi",
  revenue_per_loaded_mile: "Rev / loaded mi", cost_per_mile: "Cost / mi", net_margin: "Net margin", margin_per_mile: "Margin / mi",
  margin_per_day: "Margin / day", miles_per_truck_week: "Miles / wk", mpg: "MPG", active_trucks: "Trucks",
  avg_next_empty_miles: "Empty after", round_trip_margin_per_mile: "Round-trip / mi", round_trip_margin_per_day: "Round-trip / day",
};
const EXTRA_COLS: Record<ExtraKey, Column> = {
  rate_vs_lanes: { key: "rate_vs_lanes", label: "Rate vs same lanes", extra: true, help: "Revenue per loaded mile compared with your other customers on the same lanes in this period." },
  days_to_pay: { key: "days_to_pay", label: "Days to pay", extra: true, help: "Average days from invoice to payment, for invoices paid in the six months to the end of the period." },
};

export function columnsFor(dim: ExplorerDim): Column[] {
  const c = EXPLORER[dim];
  const metricCols = c.columns.map((k): Column => {
    const m = getMetric(k);
    const label = dim === "dispatcher" && k === "miles_per_truck_week" ? "Miles / truck / wk" : (SHORT[k] ?? m.label);
    return { key: k, label, help: m.description };
  });
  // Extras sit after revenue per loaded mile, where a reader compares rates.
  const at = metricCols.findIndex((x) => x.key === "revenue_per_loaded_mile");
  const out = [...metricCols];
  out.splice(at >= 0 ? at + 1 : out.length, 0, ...c.extras.map((e) => EXTRA_COLS[e]));
  return out;
}

export type Flag = { tone: "bad" | "warn" | "good"; text: string };
export type ExplorerRow = {
  id: string; label: string; sublabel?: string | null; values: MetricValues;
  extras: Partial<Record<ExtraKey, number | null>>; extraNotes: Partial<Record<ExtraKey, string>>; flags: Flag[];
};
export type ExplorerResult = {
  config: DimConfig; columns: Column[]; fleet: MetricValues; rows: ExplorerRow[]; hidden: number; minLoads: number;
};

export type ExplorerQuery = {
  dim: ExplorerDim; range: DateRange; minLoads?: number; search?: string; sort?: string; dir?: "asc" | "desc"; filters?: Record<string, string>;
};

/** Market code → name, for lane labels ("Chicago, IL → Denver, CO"). */
export async function marketNames(tx: Tx): Promise<Map<string, string>> {
  const rows = (await tx.execute(sql`select code, name from markets`)) as unknown as { code: string; name: string }[];
  return new Map(rows.map((r) => [r.code, r.name]));
}

export function laneNames(lane: string | null, names: Map<string, string>) {
  if (!lane) return "Unknown lane";
  const [o, d] = lane.split(">");
  return `${names.get(o!) ?? o} → ${names.get(d!) ?? d}`;
}

const ORG = sql.raw("nullif(current_setting('app.org_id', true), '')::uuid");

/**
 * Each group's revenue per loaded mile against everyone else on the same lanes: actual revenue ÷ the revenue the
 * same loaded miles would have earned at the other groups' average rate on each lane, minus one. Lanes no one else
 * ran are left out. Also returns the share of the group's loaded miles that could be compared.
 */
export async function rateVsSameLanes(tx: Tx, dim: Exclude<ExplorerDim, "lane">, range: DateRange) {
  const d = getDimension(dim);
  const rows = (await tx.execute(sql`
    with g as (
      select (${sql.raw(d.sql)})::text as gid, f.lane, sum(f.revenue_cents)::float8 as rev, sum(f.loaded_miles)::float8 as lm
      from fact_load f
      where f.org_id = ${ORG} and f.delivery_date between ${range.from}::date and ${range.to}::date and f.lane is not null and f.loaded_miles > 0
      group by 1, 2
    ),
    l as (select lane, sum(rev) as rev, sum(lm) as lm from g group by 1)
    select g.gid,
      sum(g.rev) filter (where l.lm - g.lm > 0) as actual,
      sum(g.lm * (l.rev - g.rev) / (l.lm - g.lm)) filter (where l.lm - g.lm > 0) as expected,
      coalesce(sum(g.lm) filter (where l.lm - g.lm > 0), 0) / nullif(sum(g.lm), 0) as coverage
    from g join l using (lane) where g.gid is not null group by 1`)) as unknown as { gid: string; actual: number | null; expected: number | null; coverage: number | null }[];
  return new Map(rows.map((r) => [r.gid, {
    index: r.actual != null && r.expected ? Number(r.actual) / Number(r.expected) - 1 : null,
    coverage: r.coverage == null ? 0 : Number(r.coverage),
  }]));
}

/** Average days to pay per customer, for invoices paid in the 182 days to `to`, and the 182 days before that. */
export async function customerPayments(tx: Tx, to: string) {
  const from = addDays(to, -181), prevFrom = addDays(to, -363), prevTo = addDays(to, -182);
  const rows = (await tx.execute(sql`
    select i.customer_id::text as id, max(c.payment_terms_days) as terms,
      avg(i.paid_on - i.issued_on) filter (where i.paid_on between ${from}::date and ${to}::date)::float8 as days,
      count(*) filter (where i.paid_on between ${from}::date and ${to}::date)::int as n,
      avg(i.paid_on - i.issued_on) filter (where i.paid_on between ${prevFrom}::date and ${prevTo}::date)::float8 as prev_days
    from invoices i left join customers c on c.id = i.customer_id
    where i.org_id = ${ORG} and i.customer_id is not null and i.issued_on is not null and i.paid_on is not null
    group by 1`)) as unknown as { id: string; terms: number | null; days: number | null; n: number; prev_days: number | null }[];
  return new Map(rows.map((r) => [r.id, { terms: r.terms, days: r.n >= 3 ? Number(r.days) : null, prevDays: r.prev_days == null ? null : Number(r.prev_days), n: r.n }]));
}

const pct = (x: number) => `${Math.round(Math.abs(x) * 100)}%`;
const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;

function flagsFor(dim: ExplorerDim, v: MetricValues, fleet: MetricValues, extras: ExplorerRow["extras"], terms: number | null): Flag[] {
  const out: Flag[] = [];
  const mpm = v.margin_per_mile, rt = v.round_trip_margin_per_mile;
  const signed = (c: number) => (c < 0 ? `−${dollars(-c)}` : dollars(c));
  if (dim === "lane" && mpm != null && rt != null && mpm > 0 && rt < 0) {
    out.push({ tone: "bad", text: `Loses money once the trip after delivery is counted (${signed(mpm)}/mi → ${signed(rt)}/mi)` });
  } else if (dim === "lane" && mpm != null && rt != null && mpm > 0 && rt < mpm - 30) {
    // A drop of more than 30¢/mi: delivering here strands the truck far from its next load.
    out.push({ tone: "warn", text: `Margin falls from ${signed(mpm)}/mi to ${signed(rt)}/mi once the trip after delivery is counted` });
  } else if (dim !== "lane" && mpm != null && mpm < 0) {
    // Lanes: the margin column already shows losses; flags are kept for what the columns do not say.
    out.push({ tone: "bad", text: "Loses money" });
  }
  if (dim !== "lane" && dim !== "customer" && v.deadhead_pct != null && fleet.deadhead_pct != null && v.deadhead_pct > fleet.deadhead_pct * 1.35 && (v.loads ?? 0) >= 10) {
    out.push({ tone: "warn", text: `Empty miles ${pct(v.deadhead_pct)} against ${pct(fleet.deadhead_pct)} for the fleet` });
  }
  if (extras.rate_vs_lanes != null && extras.rate_vs_lanes < -0.05) {
    out.push({ tone: "bad", text: `Pays ${pct(extras.rate_vs_lanes)} less than your other customers on the same lanes` });
  }
  if (extras.days_to_pay != null && terms != null && extras.days_to_pay > terms + 10) {
    out.push({ tone: "warn", text: `Pays in ${Math.round(extras.days_to_pay)} days on ${terms}-day terms` });
  }
  return out;
}

export async function explore(tx: Tx, q: ExplorerQuery): Promise<ExplorerResult> {
  const config = EXPLORER[q.dim];
  const columns = columnsFor(q.dim);
  const metrics = [...new Set([...config.columns, "loads", "deadhead_pct", "margin_per_mile", "round_trip_margin_per_mile"])];
  const minLoads = Math.max(1, q.minLoads ?? config.minLoads);
  const [grouped, total] = await Promise.all([
    queryMetrics(tx, { metrics, dimensions: [q.dim], dateRange: q.range, filters: q.filters }),
    queryMetrics(tx, { metrics, dateRange: q.range, filters: q.filters }),
  ]);
  const fleet = total.rows[0]?.values ?? {};
  const names = q.dim === "lane" ? await marketNames(tx) : null;
  const rate = config.extras.includes("rate_vs_lanes") ? await rateVsSameLanes(tx, q.dim as Exclude<ExplorerDim, "lane">, q.range) : null;
  const pay = config.extras.includes("days_to_pay") ? await customerPayments(tx, q.range.to) : null;

  let hidden = 0;
  let rows: ExplorerRow[] = [];
  for (const r of grouped.rows) {
    const id = r.dims[q.dim] ?? null;
    if ((r.values.loads ?? 0) < minLoads) { hidden++; continue; }
    const key = id ?? "";
    const extras: ExplorerRow["extras"] = {};
    const extraNotes: ExplorerRow["extraNotes"] = {};
    if (rate) {
      const x = rate.get(key);
      extras.rate_vs_lanes = x && x.coverage >= 0.3 ? x.index : null;
      if (x && x.coverage < 1 && x.coverage >= 0.3) extraNotes.rate_vs_lanes = `Compared on ${Math.round(x.coverage * 100)}% of its loaded miles; the rest were lanes no other customer ran.`;
    }
    let terms: number | null = null;
    if (pay) {
      const p = pay.get(key);
      extras.days_to_pay = p?.days ?? null;
      terms = p?.terms ?? null;
      if (p?.days != null) extraNotes.days_to_pay = `${p.n} invoices paid; terms ${p.terms ?? "—"} days${p.prevDays != null ? `; ${Math.round(p.prevDays)} days in the six months before` : ""}.`;
    }
    const label: string = q.dim === "lane" ? laneLabel(id) : id === null ? `No ${config.noun.toLowerCase()}` : (r.labels[q.dim] ?? id);
    rows.push({
      id: key, label, sublabel: q.dim === "lane" ? laneNames(id, names!) : null,
      values: r.values, extras, extraNotes, flags: flagsFor(q.dim, r.values, fleet, extras, terms),
    });
  }

  const s = q.search?.trim().toLowerCase();
  if (s) rows = rows.filter((r) => r.label.toLowerCase().includes(s) || (r.sublabel ?? "").toLowerCase().includes(s));

  const sortKey = q.sort && columns.some((c) => c.key === q.sort) ? q.sort : q.sort === "label" ? "label" : config.sort;
  const dir = q.dir ?? (q.sort ? "desc" : config.dir);
  const val = (r: ExplorerRow) => (sortKey in r.extras ? r.extras[sortKey as ExtraKey] : r.values[sortKey]) ?? null;
  rows.sort((a, b) => {
    if (sortKey === "label") return dir === "asc" ? a.label.localeCompare(b.label) : b.label.localeCompare(a.label);
    const x = val(a), y = val(b);
    if (x === null && y === null) return a.label.localeCompare(b.label);
    if (x === null) return 1;
    if (y === null) return -1;
    return dir === "asc" ? x - y : y - x;
  });

  return { config, columns, fleet, rows, hidden, minLoads };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EntityInfo = { label: string; sublabel?: string; facts: [string, string][] };

/** Name and a few descriptive facts for an entity's detail page; null when it does not exist in this organisation. */
export async function entityInfo(tx: Tx, dim: ExplorerDim, id: string): Promise<EntityInfo | null> {
  if (dim === "lane") {
    if (!/^[^>]{1,20}>[^>]{1,20}$/.test(id)) return null;
    const names = await marketNames(tx);
    const [o, d] = id.split(">") as [string, string];
    if (!names.has(o) && !names.has(d)) return null;
    return { label: laneLabel(id), sublabel: laneNames(id, names), facts: [["Origin market", names.get(o) ?? o], ["Destination market", names.get(d) ?? d]] };
  }
  if (dim === "dispatcher") {
    const rows = (await tx.execute(sql`
      select count(*)::int as loads, count(distinct truck_id)::int as trucks, min(delivery_date)::text as first, max(delivery_date)::text as last
      from fact_load f where f.org_id = ${ORG} and f.dispatcher = ${id}`)) as unknown as { loads: number; trucks: number; first: string | null; last: string | null }[];
    const r = rows[0];
    if (!r || !r.loads) return null;
    return { label: id, facts: [["Trucks dispatched", String(r.trucks)], ["Loads delivered", `${r.loads.toLocaleString("en-US")} (${r.first} to ${r.last})`]] };
  }
  if (!UUID.test(id)) return null;
  if (dim === "truck") {
    const rows = (await tx.execute(sql`select unit_number, make, model, year, ownership, status, vin from trucks where id = ${id}::uuid`)) as unknown as
      { unit_number: string; make: string | null; model: string | null; year: number | null; ownership: string | null; status: string; vin: string | null }[];
    const t = rows[0];
    if (!t) return null;
    const facts: [string, string][] = [["Equipment", [t.year, t.make, t.model].filter(Boolean).join(" ") || "—"], ["Ownership", (t.ownership ?? "—").replace("_", " ")], ["Status", t.status]];
    if (t.vin) facts.push(["VIN", t.vin]);
    return { label: `Truck ${t.unit_number}`, facts };
  }
  if (dim === "driver") {
    const rows = (await tx.execute(sql`select name, driver_type, hire_date::text, termination_date::text, home_terminal from drivers where id = ${id}::uuid`)) as unknown as
      { name: string; driver_type: string; hire_date: string | null; termination_date: string | null; home_terminal: string | null }[];
    const d = rows[0];
    if (!d) return null;
    const facts: [string, string][] = [["Type", d.driver_type.replace("_", " ")], ["Hired", d.hire_date ?? "—"]];
    if (d.termination_date) facts.push(["Left", d.termination_date]);
    if (d.home_terminal) facts.push(["Home terminal", d.home_terminal]);
    return { label: d.name, facts };
  }
  const rows = (await tx.execute(sql`select name, customer_type, mc_number, payment_terms_days, detention_free_hours, detention_rate_cents from customers where id = ${id}::uuid`)) as unknown as
    { name: string; customer_type: string; mc_number: string | null; payment_terms_days: number | null; detention_free_hours: number | null; detention_rate_cents: number | null }[];
  const c = rows[0];
  if (!c) return null;
  const facts: [string, string][] = [["Type", c.customer_type], ["Payment terms", c.payment_terms_days == null ? "—" : `${c.payment_terms_days} days`]];
  if (c.detention_rate_cents != null) facts.push(["Detention", `${c.detention_free_hours ?? 2} h free, then $${(c.detention_rate_cents / 100).toFixed(0)}/h`]);
  if (c.mc_number) facts.push(["MC", c.mc_number]);
  return { label: c.name, facts };
}
