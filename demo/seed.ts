/**
 * Loads the synthetic demo carrier into the database as the demo organisation (slug "demo"), then builds its facts.
 *
 *   npm run demo:seed                 # full demo: 150 trucks, 18 months
 *   npm run demo:seed -- --trucks 20 --months 3   # quick, for development
 *
 * Re-running replaces the demo organisation's data and keeps its members (every user is a viewer of the demo).
 * Master and operational data are written with the owner connection (a system task); facts are built through
 * withOrg(), exactly as they are for a customer.
 */
import "dotenv/config";
import type postgres from "postgres";
import type { ISql } from "postgres";
import { eq } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { costModels, organizations } from "@/db/schema";
import { systemDb, systemSql } from "@/db/system";
import { DEFAULT_COST_MODEL } from "@/metrics/cost-model";
import { runHealthCheck } from "@/ingest/health";
import { rebuildFacts } from "@/metrics/facts";
import { runInsights } from "@/insights/engine";
import { generateBriefing } from "@/ai/briefing";
import { generateDemo, summarize, type DemoDataset, type DemoOptions } from "./generate";

/** Tenant tables cleared before a re-seed, children first. */
const DEMO_TABLES = [
  "fact_load", "fact_truck_day", "messages", "conversations", "briefings", "insights", "data_quality_runs", "unanswered_questions", "ai_usage",
  "invoices", "expenses", "load_charges", "load_stops", "loads", "fuel_transactions", "telematics_daily", "hos_daily",
  "safety_events", "maintenance_events", "entity_links", "raw_records", "import_batches", "column_mappings",
  "facilities", "customers", "drivers", "trailers", "trucks",
];

const SOURCE = "demo";

async function insertRows(sql: ISql, table: string, rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]!);
  const chunk = Math.max(1, Math.floor(60_000 / cols.length));
  for (let i = 0; i < rows.length; i += chunk) {
    // postgres.js v4 sends untyped parameters and cannot serialise a Date in a multi-row insert; the target
    // columns are timestamptz, so an ISO string is read exactly.
    const part = rows.slice(i, i + chunk).map((r) => {
      const o: Record<string, unknown> = {};
      for (const k of cols) o[k] = r[k] instanceof Date ? (r[k] as Date).toISOString() : r[k];
      return o;
    }) as Record<string, postgres.ParameterOrJSON<never>>[];
    try {
      await sql`insert into ${sql(table)} ${sql(part, cols)}`;
    } catch (e) {
      throw new Error(`Inserting into ${table} failed: ${(e as Error).message}`, { cause: e });
    }
  }
}

export async function ensureDemoOrg(ds: Pick<DemoDataset, "org">, slug = "demo") {
  const [existing] = await systemDb.select().from(organizations).where(eq(organizations.slug, slug)).limit(1);
  if (existing) return existing;
  const [org] = await systemDb
    .insert(organizations)
    .values({ name: ds.org.name, slug, dotNumber: ds.org.dotNumber, mcNumber: ds.org.mcNumber, timeZone: ds.org.timeZone, plan: "demo", isDemo: slug === "demo" })
    .returning();
  return org!;
}

export async function seedDemo(ds: DemoDataset, opts: { slug?: string; briefing?: boolean } = {}) {
  const org = await ensureDemoOrg(ds, opts.slug);
  const orgId = org.id;
  const sql = systemSql;

  await sql.begin(async (tx) => {
    for (const t of DEMO_TABLES) await tx`delete from ${tx(t)} where org_id = ${orgId}`;
    await tx`delete from cost_models where org_id = ${orgId}`;
    await tx`insert into cost_models ${tx({ org_id: orgId, effective_from: "2000-01-01", params: JSON.stringify(DEFAULT_COST_MODEL), created_by: "demo-seed" })}`;

    await insertRows(tx, "trucks", ds.trucks.map((t) => ({
      id: t.id, org_id: orgId, unit_number: t.unitNumber, vin: t.vin, make: t.make, model: t.model, year: t.year, status: t.status,
      ownership: t.ownership, tank_gallons: t.tankGallons, external_ids: JSON.stringify({ tms: t.unitNumber }),
    })));
    await insertRows(tx, "drivers", ds.drivers.map((d) => ({
      id: d.id, org_id: orgId, name: d.name, driver_ref: d.driverRef, driver_type: "company", hire_date: d.hireDate, termination_date: d.terminationDate,
      pay_rule: JSON.stringify({ kind: "per_mile", centsPerMile: d.centsPerMile }), home_terminal: d.homeTerminal, external_ids: JSON.stringify({ tms: d.driverRef }),
    })));
    await insertRows(tx, "customers", ds.customers.map((c) => ({
      id: c.id, org_id: orgId, name: c.name, customer_type: c.customerType, mc_number: c.mcNumber, payment_terms_days: c.paymentTermsDays,
      detention_free_hours: c.detentionFreeHours, detention_rate_cents: c.detentionRateCents, external_ids: JSON.stringify({}),
    })));
    await insertRows(tx, "facilities", ds.facilities.map((f) => ({
      id: f.id, org_id: orgId, name: f.name, address: f.address, city: f.city, state: f.state, zip: f.zip, lat: f.lat, lon: f.lon, market_code: f.marketCode,
    })));
    await insertRows(tx, "loads", ds.loads.map((l) => ({
      id: l.id, org_id: orgId, reference: l.reference, customer_id: l.customerId, status: "delivered", equipment_type: l.equipmentType,
      truck_id: l.truckId, driver_id: l.driverId, dispatcher: l.dispatcher, loaded_miles: l.loadedMiles, empty_miles: l.emptyMiles,
      linehaul_cents: l.linehaulCents, fuel_surcharge_cents: l.fuelSurchargeCents, accessorial_cents: l.accessorialCents, driver_pay_cents: l.driverPayCents,
      pickup_at: l.pickupAt, delivery_at: l.deliveryAt, origin_facility_id: l.originFacilityId, dest_facility_id: l.destFacilityId,
      origin_city: l.originCity, origin_state: l.originState, origin_zip: l.originZip, dest_city: l.destCity, dest_state: l.destState, dest_zip: l.destZip,
      origin_market: l.originMarket, dest_market: l.destMarket, source: SOURCE, external_id: l.externalId,
    })));
    await insertRows(tx, "load_stops", ds.loads.flatMap((l) => l.stops.map((s) => ({
      id: s.id, org_id: orgId, load_id: l.id, seq: s.seq, stop_type: s.stopType, facility_id: s.facilityId,
      appt_start: s.apptStart, appt_end: s.apptEnd, arrived_at: s.arrivedAt, departed_at: s.departedAt,
    }))));
    await insertRows(tx, "load_charges", ds.loads.flatMap((l) => l.charges.map((c) => ({ id: c.id, org_id: orgId, load_id: l.id, charge_type: c.chargeType, amount_cents: c.amountCents }))));
    await insertRows(tx, "fuel_transactions", ds.fuel.map((f) => ({
      id: f.id, org_id: orgId, truck_id: f.truckId, driver_id: f.driverId, truck_ref: f.truckRef, driver_ref: f.driverRef, txn_at: f.txnAt,
      stop_name: f.stopName, city: f.city, state: f.state, lat: f.lat, lon: f.lon, gallons: f.gallons, price_per_gallon_milli: f.pricePerGallonMilli,
      amount_cents: f.amountCents, product: "diesel", vendor: "Fleet fuel card", card_last4: f.cardLast4, source: SOURCE, external_id: f.externalId,
    })));
    await insertRows(tx, "telematics_daily", ds.telematics.map((t) => ({
      org_id: orgId, truck_id: t.truckId, day: t.day, miles: t.miles, engine_hours: t.engineHours, idle_hours: t.idleHours,
      fuel_used_gallons: t.fuelUsedGallons, odometer_start: t.odometerStart, odometer_end: t.odometerEnd, source: SOURCE,
    })));
    await insertRows(tx, "hos_daily", ds.hos.map((h) => ({
      org_id: orgId, driver_id: h.driverId, day: h.day, driving_hours: h.drivingHours, on_duty_hours: h.onDutyHours, off_duty_hours: h.offDutyHours,
      sleeper_hours: h.sleeperHours, violations: h.violations, source: SOURCE,
    })));
    await insertRows(tx, "maintenance_events", ds.maintenance.map((m) => ({
      id: m.id, org_id: orgId, truck_id: m.truckId, service_date: m.serviceDate, odometer: m.odometer, category: m.category, description: m.description,
      parts_cents: m.partsCents, labor_cents: m.laborCents, vendor: m.vendor, planned: m.planned, source: SOURCE,
    })));
    await insertRows(tx, "invoices", ds.invoices.map((i) => ({
      id: i.id, org_id: orgId, customer_id: i.customerId, load_id: i.loadId, invoice_number: i.invoiceNumber, issued_on: i.issuedOn,
      due_on: i.dueOn, paid_on: i.paidOn, amount_cents: i.amountCents, source: SOURCE,
    })));
    await insertRows(tx, "safety_events", ds.safety.map((e) => ({
      id: e.id, org_id: orgId, truck_id: e.truckId, driver_id: e.driverId, occurred_at: e.occurredAt, event_type: e.eventType, severity: e.severity, lat: e.lat, lon: e.lon, source: SOURCE,
    })));
    // Diesel prices are not seeded: diesel_prices is shared reference data and will hold real EIA prices (M6).
  });

  const facts = await withOrg({ orgId }, (tx) => rebuildFacts(tx, orgId));
  // The demo's Data Health page shows the planted data problems (story 10), as a customer's would after an import.
  const health = await withOrg({ orgId }, (tx) => runHealthCheck(tx, orgId, { today: ds.end.toISOString().slice(0, 10) }));
  // Insights and a first briefing, so the demo's Insights and Briefings pages are filled in (M4). The briefing uses
  // Claude when ANTHROPIC_API_KEY is set and the template otherwise; opts.briefing === false skips it.
  const insightRun = await withOrg({ orgId }, (tx) => runInsights(tx, orgId, { trigger: "seed" }));
  if (opts.briefing !== false) await withOrg({ orgId }, (tx) => generateBriefing(tx, orgId, ds.org.name));
  return { orgId, facts, health: health.score, insights: insightRun.found };
}

function parseArgs(argv: string[]): DemoOptions {
  const o: DemoOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i + 1];
    if (argv[i] === "--trucks" && v) o.trucks = Number(v);
    if (argv[i] === "--months" && v) o.months = Number(v);
    if (argv[i] === "--seed" && v) o.seed = Number(v);
  }
  return o;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  (async () => {
    const t0 = Date.now();
    const ds = generateDemo(parseArgs(process.argv.slice(2)));
    console.log("Generated", summarize(ds));
    const r = await seedDemo(ds);
    console.log(`Seeded demo organisation ${r.orgId}; built ${r.facts.loads} fact rows in ${r.facts.ms} ms; data health ${r.health}/100; ${r.insights} insights. Total ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
    process.exit(0);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
