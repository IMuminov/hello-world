/**
 * Data Health Check (PLAN.md 5.1): completeness by field, duplicates, impossible values, unmatched records and date
 * coverage, each with a count, examples and what to do about it, plus a 0–100 score.
 *
 * Scoring. Each finding has a severity cap (critical 15, warning 6, info 1) and costs
 *   cap × min(1, 0.25 + 10 × share of affected records)
 * so a single bad row costs a quarter of the cap and 7.5% of rows or more costs all of it. Coverage findings
 * (gaps, stale data) cost the full cap. Tips ("import fuel purchases to use the prices you paid") cost nothing.
 * Score = 100 − total, at least 0.
 *
 * Runs on the tenant-scoped connection; results are stored in data_quality_runs. Run after every import commit
 * and on demand from the Data Health page.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";
import { dataQualityRuns } from "@/db/schema";

export type Severity = "critical" | "warning" | "info";
export type Category = "completeness" | "duplicates" | "impossible" | "matching" | "coverage" | "tip";

export type Finding = {
  key: string;
  category: Category;
  severity: Severity;
  title: string;
  detail: string;
  fix: string;
  count: number;
  /** Records the share is measured against (0 for coverage findings and tips). */
  total: number;
  examples: string[];
  penalty: number;
};

export type HealthReport = {
  score: number;
  findings: Finding[];
  checkedAt: string;
  summary: { loads: number; fuel: number; trucks: number; drivers: number; customers: number; loadsFrom: string | null; loadsTo: string | null; fuelFrom: string | null; fuelTo: string | null };
};

const CAP: Record<Severity, number> = { critical: 15, warning: 6, info: 1 };

function penalty(sev: Severity, count: number, total: number, category: Category) {
  if (category === "tip" || count === 0) return 0;
  if (!total) return CAP[sev];
  return +(CAP[sev] * Math.min(1, 0.25 + (10 * count) / total)).toFixed(2);
}

const n = (v: unknown) => Number(v ?? 0);
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(a / b < 0.01 ? 2 : 1)}%` : "0%");

export async function runHealthCheck(tx: Tx, orgId: string, opts: { today?: string; save?: boolean } = {}): Promise<HealthReport> {
  const q = async <T>(s: ReturnType<typeof sql>) => (await tx.execute(s)) as unknown as T[];
  const today = opts.today ?? new Date().toISOString().slice(0, 10);
  const findings: Finding[] = [];
  const add = (f: Omit<Finding, "penalty">) => { if (f.count > 0) findings.push({ ...f, penalty: penalty(f.severity, f.count, f.total, f.category) }); };

  const [c] = await q<Record<string, string | number | null>>(sql`
    select
      (select count(*) from loads where org_id = ${orgId} and status <> 'cancelled') as loads,
      (select count(*) from fuel_transactions where org_id = ${orgId}) as fuel,
      (select count(*) from trucks where org_id = ${orgId}) as trucks,
      (select count(*) from drivers where org_id = ${orgId}) as drivers,
      (select count(*) from customers where org_id = ${orgId}) as customers,
      (select count(*) from telematics_daily where org_id = ${orgId}) as eld,
      (select count(*) from maintenance_events where org_id = ${orgId}) as maint,
      (select min(coalesce(delivery_at, pickup_at))::date::text from loads where org_id = ${orgId} and status <> 'cancelled') as loads_from,
      (select max(coalesce(delivery_at, pickup_at))::date::text from loads where org_id = ${orgId} and status <> 'cancelled') as loads_to,
      (select min(txn_at)::date::text from fuel_transactions where org_id = ${orgId}) as fuel_from,
      (select max(txn_at)::date::text from fuel_transactions where org_id = ${orgId}) as fuel_to`);
  const L = n(c!.loads), F = n(c!.fuel);
  const summary: HealthReport["summary"] = {
    loads: L, fuel: F, trucks: n(c!.trucks), drivers: n(c!.drivers), customers: n(c!.customers),
    loadsFrom: c!.loads_from as string | null, loadsTo: c!.loads_to as string | null, fuelFrom: c!.fuel_from as string | null, fuelTo: c!.fuel_to as string | null,
  };

  if (L === 0) {
    add({ key: "no_loads", category: "coverage", severity: "critical", title: "No loads yet", detail: "Nothing can be measured until loads are imported.", fix: "Import a load or trip export from your dispatch system on the Imports page.", count: 1, total: 0, examples: [] });
  }

  // --- Loads -------------------------------------------------------------------------------
  if (L > 0) {
    const [m] = await q<Record<string, number>>(sql`
      select
        count(*) filter (where loaded_miles is null) as no_loaded,
        count(*) filter (where empty_miles is null) as no_empty,
        count(*) filter (where truck_id is null) as no_truck,
        count(*) filter (where driver_id is null) as no_driver,
        count(*) filter (where customer_id is null) as no_customer,
        count(*) filter (where driver_pay_cents is null) as no_pay,
        count(*) filter (where origin_market is null or dest_market is null) as no_market,
        count(*) filter (where pickup_at is null or delivery_at is null) as no_dates
      from loads where org_id = ${orgId} and status <> 'cancelled'`);
    const ex = async (cond: ReturnType<typeof sql>) =>
      (await q<{ reference: string }>(sql`select reference from loads where org_id = ${orgId} and status <> 'cancelled' and ${cond} order by pickup_at limit 5`)).map((r) => `Load ${r.reference}`);
    const miss = (key: string, count: number, label: string, sev: Severity, detail: string, fix: string, cond: ReturnType<typeof sql>) =>
      count > 0 ? ex(cond).then((examples) => add({ key, category: "completeness", severity: sev, title: `${label} missing on ${count.toLocaleString()} loads (${pct(count, L)})`, detail, fix, count, total: L, examples })) : null;
    await miss("loads_no_loaded_miles", n(m!.no_loaded), "Loaded miles", "warning", "Loaded miles are estimated from origin and destination for these loads, so their revenue and cost per mile are approximate.", "Include loaded (billed) miles in the load export, or fill them in your dispatch system and re-import.", sql`loaded_miles is null`);
    await miss("loads_no_empty_miles", n(m!.no_empty), "Empty miles", "warning", "Empty miles are estimated from the truck's previous delivery, so empty-mile percentages for these loads are approximate.", "Include empty (deadhead) miles in the load export.", sql`empty_miles is null`);
    await miss("loads_no_truck", n(m!.no_truck), "Truck", "warning", "Loads without a truck cannot be costed by truck or counted in utilization.", "Make sure the export includes the truck (unit) number for every load.", sql`truck_id is null`);
    await miss("loads_no_customer", n(m!.no_customer), "Customer", "warning", "Loads without a customer are left out of customer profitability.", "Include the customer (bill-to) name in the export.", sql`customer_id is null`);
    await miss("loads_no_driver", n(m!.no_driver), "Driver", "info", "Loads without a driver are left out of driver views.", "Include the driver name or code in the export.", sql`driver_id is null`);
    await miss("loads_no_pay", n(m!.no_pay), "Driver pay", "info", "Driver pay for these loads is estimated from the cost model's rate per mile.", "Include driver pay in the export, or check the pay rate in Settings → Cost Model.", sql`driver_pay_cents is null`);
    await miss("loads_no_market", n(m!.no_market), "Origin or destination", "warning", "Without a ZIP code or state the load cannot be placed on a lane.", "Include shipper and consignee ZIP codes (or at least states) in the export.", sql`(origin_market is null or dest_market is null)`);
    await miss("loads_no_dates", n(m!.no_dates), "Pickup or delivery date", "warning", "Without both dates the days a truck spent on the load are estimated.", "Include both pickup and delivery dates.", sql`(pickup_at is null or delivery_at is null)`);

    // Duplicates already in the data: the same trip recorded twice under different load numbers or sources.
    const dups = await q<{ refs: string[]; extra: number }>(sql`
      select array_agg(reference order by created_at, reference) as refs, count(*) - 1 as extra
      from loads where org_id = ${orgId} and status <> 'cancelled' and truck_id is not null and pickup_at is not null
      group by truck_id, pickup_at, delivery_at, origin_zip, dest_zip, linehaul_cents + fuel_surcharge_cents + accessorial_cents
      having count(*) > 1 order by min(pickup_at)`);
    const dupCount = dups.reduce((s, d) => s + n(d.extra), 0);
    add({
      key: "loads_duplicates", category: "duplicates", severity: "critical",
      title: `${dupCount.toLocaleString()} loads look like duplicates`,
      detail: "Same truck, pickup time, origin, destination and revenue as another load. Duplicates double-count revenue and miles.",
      fix: "Delete the extra copy in your dispatch system (or check why the trip was exported twice), then re-import.",
      count: dupCount, total: L, examples: dups.slice(0, 5).map((d) => (new Set(d.refs).size === 1 ? `Load ${d.refs[0]} (${d.refs.length} copies)` : `Loads ${d.refs.join(" and ")}`)),
    });

    // Impossible values.
    const imp = async (key: string, title: (k: number) => string, detail: string, fix: string, cond: ReturnType<typeof sql>, sev: Severity = "warning") => {
      const rows = await q<{ reference: string; total: number }>(sql`
        select reference, count(*) over () as total from loads where org_id = ${orgId} and status <> 'cancelled' and ${cond} order by pickup_at limit 5`);
      const k = n(rows[0]?.total);
      add({ key, category: "impossible", severity: sev, title: title(k), detail, fix, count: k, total: L, examples: rows.map((r) => `Load ${r.reference}`) });
    };
    await imp("loads_negative_miles", (k) => `${k} loads have negative miles`, "Negative miles are not possible and distort cost per mile.", "Correct the miles in your dispatch system.", sql`(loaded_miles < 0 or empty_miles < 0)`);
    await imp("loads_huge_miles", (k) => `${k} loads have more than 3,500 loaded miles`, "Longer than a coast-to-coast run: usually a typo or odometer readings in a miles column.", "Check the miles on these loads.", sql`loaded_miles > 3500`);
    await imp("loads_delivery_before_pickup", (k) => `${k} loads are delivered before they are picked up`, "Delivery dates before pickup make trip times and truck-days wrong.", "Check the dates on these loads; day and month may be swapped.", sql`delivery_at < pickup_at`);
    await imp("loads_too_fast", (k) => `${k} loads would need an average speed over 65 mph`, "The loaded miles cannot be driven between the pickup and delivery times given.", "Check the miles and the pickup and delivery times.", sql`loaded_miles > 100 and delivery_at > pickup_at and loaded_miles / (extract(epoch from (delivery_at - pickup_at)) / 3600) > 65`);
    await imp("loads_no_revenue", (k) => `${k} loads have no revenue`, "A delivered load with zero revenue is usually a missing rate or a load that should be cancelled.", "Add the rate, or mark the load cancelled in your dispatch system.", sql`linehaul_cents + fuel_surcharge_cents + accessorial_cents <= 0`);
    await imp("loads_odd_rate", (k) => `${k} loads have a rate per loaded mile below $0.50 or above $15`, "Rates far outside the normal range are usually a misplaced decimal or a flat charge on a very short move.", "Check the rate and miles on these loads.", sql`loaded_miles >= 50 and ((linehaul_cents + fuel_surcharge_cents + accessorial_cents) / loaded_miles < 50 or (linehaul_cents + fuel_surcharge_cents + accessorial_cents) / loaded_miles > 1500)`);

    // Duplicate rows dropped by imports, as reported by each source's most recent import.
    const skipped = await q<{ source_name: string; file_name: string | null; dups: number }>(sql`
      select distinct on (source_name) source_name, file_name, coalesce((stats->>'duplicates')::int, 0) as dups
      from import_batches where org_id = ${orgId} and status = 'committed' order by source_name, committed_at desc`);
    for (const s of skipped.filter((x) => n(x.dups) > 0)) {
      add({
        key: `import_duplicates:${s.source_name}`, category: "duplicates", severity: "info",
        title: `${n(s.dups)} duplicate rows were skipped in the last "${s.source_name}" import`,
        detail: `${s.file_name ?? "The file"} contained the same record more than once; the first copy was kept.`,
        fix: "Nothing to do here, but check why your system exports the same record twice. The import's error file lists the rows.",
        count: n(s.dups), total: L, examples: [],
      });
    }

    // Coverage: gaps of a whole week without loads, stale data.
    const gaps = await q<{ week: string }>(sql`
      with w as (select generate_series(date_trunc('week', min(delivery_at)), date_trunc('week', max(delivery_at)), interval '1 week')::date as week
                 from loads where org_id = ${orgId} and status <> 'cancelled' and delivery_at is not null)
      select w.week::text from w where not exists (
        select 1 from loads l where l.org_id = ${orgId} and l.status <> 'cancelled' and l.delivery_at >= w.week and l.delivery_at < w.week + 7)
      order by 1`);
    add({
      key: "loads_gaps", category: "coverage", severity: "warning", title: `${gaps.length} weeks have no loads`,
      detail: "Weeks without loads inside the imported period usually mean an export missed a date range. Trends and comparisons for those weeks are wrong.",
      fix: "Export the missing weeks from your dispatch system and import them; existing loads are not duplicated.",
      count: gaps.length, total: 0, examples: gaps.slice(0, 5).map((g) => `Week of ${g.week}`),
    });
    if (summary.loadsTo) {
      const age = Math.round((Date.parse(today) - Date.parse(summary.loadsTo)) / 86_400_000);
      if (age > 10) add({
        key: "loads_stale", category: "coverage", severity: "info", title: `Latest load is ${age} days old`,
        detail: `Loads run through ${summary.loadsTo}. Numbers for recent weeks are missing until newer loads are imported.`,
        fix: "Import a newer load export, or set up a scheduled export so updates arrive automatically.", count: 1, total: 0, examples: [],
      });
    }
  }

  // --- Fuel ------------------------------------------------------------------------------------
  if (F > 0) {
    const unmatched = await q<{ truck_ref: string | null; rows: number; total: number }>(sql`
      select truck_ref, count(*) as rows, sum(count(*)) over () as total from fuel_transactions
      where org_id = ${orgId} and truck_id is null group by truck_ref order by count(*) desc limit 5`);
    const um = n(unmatched[0]?.total);
    add({
      key: "fuel_unmatched_truck", category: "matching", severity: "warning",
      title: `${um.toLocaleString()} fuel purchases are not matched to a truck (${pct(um, F)})`,
      detail: "Their gallons and price are left out of each truck's fuel economy and fuel cost.",
      fix: "Link each unit number to a truck below. The link is remembered for future imports.",
      count: um, total: F, examples: unmatched.map((u) => `Unit "${u.truck_ref ?? "(blank)"}" · ${n(u.rows)} purchases`),
    });
    const norm = await q<{ truck_ref: string; unit_number: string; rows: number; total: number }>(sql`
      select f.truck_ref, t.unit_number, count(*) as rows, sum(count(*)) over () as total
      from fuel_transactions f join trucks t on t.id = f.truck_id
      where f.org_id = ${orgId} and f.truck_ref is not null and f.truck_ref <> t.unit_number
      group by f.truck_ref, t.unit_number order by count(*) desc limit 5`);
    const nm = n(norm[0]?.total);
    add({
      key: "fuel_unit_format", category: "matching", severity: "info",
      title: `${nm.toLocaleString()} fuel purchases wrote the unit number differently and were matched automatically`,
      detail: "The fuel card writes some unit numbers in a different format from the dispatch system. They were matched by number.",
      fix: "Check the matches below look right. To change one, link the unit number to the correct truck.",
      count: nm, total: F, examples: norm.map((x) => `"${x.truck_ref}" → truck ${x.unit_number} · ${n(x.rows)} purchases`),
    });
    const fimp = async (key: string, title: (k: number) => string, detail: string, fix: string, cond: ReturnType<typeof sql>, sev: Severity = "warning") => {
      const rows = await q<{ txn: string; unit: string | null; gallons: number; total: number }>(sql`
        select f.txn_at::date::text as txn, coalesce(t.unit_number, f.truck_ref) as unit, f.gallons, count(*) over () as total
        from fuel_transactions f left join trucks t on t.id = f.truck_id
        where f.org_id = ${orgId} and ${cond} order by f.txn_at limit 5`);
      const k = n(rows[0]?.total);
      add({ key, category: "impossible", severity: sev, title: title(k), detail, fix, count: k, total: F, examples: rows.map((r) => `${r.txn} · unit ${r.unit ?? "?"} · ${Number(r.gallons).toFixed(1)} gal`) });
    };
    // Tank size from the truck list; when unknown, estimated as 1.25 × the truck's 95th-percentile fill (a full
    // fill is rarely more than ~80% of the tank, so this sits just above the largest normal purchase).
    {
      const rows = await q<{ txn: string; unit: string | null; gallons: number; total: number }>(sql`
        with p95 as (
          select truck_id, percentile_cont(0.95) within group (order by gallons) as g, count(*) as n
          from fuel_transactions where org_id = ${orgId} and truck_id is not null and coalesce(product, 'diesel') = 'diesel' group by truck_id
        )
        select f.txn_at::date::text as txn, t.unit_number as unit, f.gallons, count(*) over () as total
        from fuel_transactions f join trucks t on t.id = f.truck_id left join p95 on p95.truck_id = f.truck_id
        where f.org_id = ${orgId} and coalesce(f.product, 'diesel') = 'diesel'
          and f.gallons > coalesce(t.tank_gallons, case when p95.n >= 20 then greatest(150, 1.25 * p95.g) end, 300)
        order by f.txn_at limit 5`);
      const k = n(rows[0]?.total);
      add({
        key: "fuel_over_tank", category: "impossible", severity: "warning", title: `${k} fuel purchases are larger than the truck's tank`,
        detail: "More gallons than the tank holds: usually two trucks fuelled on one card, a reefer fill billed as diesel, or a typo. Where the tank size is not known it is estimated from the truck's usual fills.",
        fix: "Check these purchases with the fuel card statement. Import your truck list with tank sizes to make this check exact.",
        count: k, total: F, examples: rows.map((r) => `${r.txn} · unit ${r.unit ?? "?"} · ${Number(r.gallons).toFixed(1)} gal`),
      });
    }
    await fimp("fuel_odd_price", (k) => `${k} fuel purchases have a price below $2 or above $8 per gallon`, "Prices outside the normal range are usually a missing decimal or a non-fuel item.", "Check the price and product on these purchases.",
      sql`coalesce(f.product, 'diesel') = 'diesel' and f.gallons > 0 and (f.price_per_gallon_milli < 2000 or f.price_per_gallon_milli > 8000)`);
    await fimp("fuel_negative", (k) => `${k} fuel purchases have negative gallons or amount`, "Usually refunds or reversals. They reduce the gallons counted for the truck.", "No action needed if these are reversals of other purchases in the file.",
      sql`(f.gallons < 0 or f.amount_cents < 0)`, "info");
    if (L > 0 && summary.fuelTo && summary.loadsTo && Date.parse(summary.loadsTo) - Date.parse(summary.fuelTo) > 14 * 86_400_000) {
      add({
        key: "fuel_behind", category: "coverage", severity: "warning", title: `Fuel purchases end ${summary.fuelTo}, loads run to ${summary.loadsTo}`,
        detail: "Fuel cost for the later loads uses fleet averages or the cost model instead of the prices you paid.",
        fix: "Import the fuel card statement for the missing period.", count: 1, total: 0, examples: [],
      });
    }
  }

  // --- Tips: data that unlocks more accurate numbers ---------------------------------------
  if (L > 0 && F === 0) add({ key: "tip_fuel", category: "tip", severity: "info", title: "No fuel purchases yet", detail: "Fuel cost is estimated from the cost model's MPG and diesel price.", fix: "Import a fuel card export so fuel cost uses the prices you paid and each truck's real MPG.", count: 1, total: 0, examples: [] });
  if (L > 0 && n(c!.eld) === 0) add({ key: "tip_eld", category: "tip", severity: "info", title: "No ELD data yet", detail: "Without ELD data, fuel economy comes from fuel purchases and idle time is unknown.", fix: "Connect your ELD (Motive, Samsara and others) when live connections arrive, or ask us to set it up.", count: 1, total: 0, examples: [] });
  if (L > 0 && n(c!.maint) === 0) add({ key: "tip_maintenance", category: "tip", severity: "info", title: "No maintenance records yet", detail: "Maintenance and tire cost per mile come from the cost model.", fix: "Import repair and maintenance expenses (from accounting or your shop system) to use actual spend.", count: 1, total: 0, examples: [] });

  const sevOrder: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  findings.sort((a, b) => (a.category === "tip" ? 1 : 0) - (b.category === "tip" ? 1 : 0) || sevOrder[a.severity] - sevOrder[b.severity] || b.penalty - a.penalty);
  const score = Math.max(0, Math.round(100 - findings.reduce((s, f) => s + f.penalty, 0)));
  const report: HealthReport = { score, findings, checkedAt: new Date().toISOString(), summary };
  if (opts.save !== false) {
    await tx.insert(dataQualityRuns).values({ orgId, score, findings: [{ summary, findings }] as unknown[] });
  }
  return report;
}

/** Unit numbers on fuel purchases that match no truck, for the linking form on the Data Health page. */
export async function unmatchedFuelUnits(tx: Tx, orgId: string) {
  return (await tx.execute(sql`
    select source, truck_ref, count(*)::int as rows, min(txn_at)::date::text as first, max(txn_at)::date::text as last
    from fuel_transactions where org_id = ${orgId} and truck_id is null and truck_ref is not null
    group by source, truck_ref order by count(*) desc limit 100`)) as unknown as { source: string; truck_ref: string; rows: number; first: string; last: string }[];
}

/** A user's decision that a unit number from a source is a given truck: remembered and applied to existing rows. */
export async function linkFuelUnit(tx: Tx, orgId: string, source: string, truckRef: string, truckId: string) {
  await tx.execute(sql`
    insert into entity_links (org_id, entity, source, external_ref, entity_id, decided_by)
    values (${orgId}, 'truck', ${source}, ${truckRef}, ${truckId}, 'user')
    on conflict (org_id, entity, source, external_ref) do update set entity_id = excluded.entity_id, decided_by = 'user'`);
  const r = (await tx.execute(sql`
    update fuel_transactions set truck_id = ${truckId} where org_id = ${orgId} and source = ${source} and truck_ref = ${truckRef} returning id`)) as unknown as unknown[];
  return r.length;
}

export async function latestHealth(tx: Tx, orgId: string): Promise<(HealthReport & { id: string }) | null> {
  const rows = (await tx.execute(sql`
    select id, score, findings, created_at from data_quality_runs where org_id = ${orgId} order by created_at desc limit 1`)) as unknown as { id: string; score: number; findings: { summary: HealthReport["summary"]; findings: Finding[] }[]; created_at: string }[];
  const r = rows[0];
  if (!r) return null;
  const body = r.findings[0] ?? { summary: null, findings: [] };
  return { id: r.id, score: r.score, findings: body.findings, summary: body.summary as HealthReport["summary"], checkedAt: new Date(r.created_at).toISOString() };
}
