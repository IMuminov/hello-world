/**
 * Canonical data model (PLAN.md section 7).
 *
 * Conventions
 * - Every tenant table has `org_id`. Row-level security is applied automatically to every table with an
 *   `org_id` column by src/db/sql/rls.sql (run by `npm run db:migrate`).
 * - Money is integer cents. Distances are miles. Timestamps are UTC (timestamptz).
 * - Reference tables (markets, diesel_prices, providers, fmcsa_*) have no org_id and are read-only for the app role.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const orgId = () => uuid("org_id").notNull().references(() => organizations.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

// ---------------------------------------------------------------------------------------------
// Auth (Better Auth core tables). Not tenant-scoped.
// ---------------------------------------------------------------------------------------------
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  isOperator: boolean("is_operator").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: ts("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: ts("access_token_expires_at"),
  refreshTokenExpiresAt: ts("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ---------------------------------------------------------------------------------------------
// Tenancy and access
// ---------------------------------------------------------------------------------------------
export const roleEnum = pgEnum("member_role", ["owner", "admin", "member", "viewer"]);

export const organizations = pgTable("organizations", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  dotNumber: text("dot_number"),
  mcNumber: text("mc_number"),
  timeZone: text("time_zone").notNull().default("America/Chicago"),
  /** pilot | starter | growth | scale | enterprise | demo (src/billing/plans.ts). */
  plan: text("plan").notNull().default("pilot"),
  isDemo: boolean("is_demo").notNull().default(false),
  pilotEndsAt: ts("pilot_ends_at"),
  /** Stripe subscription status (active, past_due, canceled, …), or "manual" for an invoice-billed plan set by an operator. */
  subscriptionStatus: text("subscription_status"),
  billingInterval: text("billing_interval"), // month | year
  /** End of the period paid for (Stripe), or the paid-until date of a manual plan. */
  currentPeriodEnd: ts("current_period_end"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  stripeSubscriptionId: text("stripe_subscription_id").unique(),
  /** Inbound email address token for scheduled file drops (section 8.3). */
  inboundToken: text("inbound_token").notNull().default(sql`encode(gen_random_bytes(9), 'hex')`),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
});

/** Stripe webhook events received, by event id: makes processing idempotent and leaves a trail. */
export const billingEvents = pgTable("billing_events", {
  id: text("id").primaryKey(),
  orgId: uuid("org_id").references(() => organizations.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull().default("member"),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index("memberships_user_idx").on(t.userId)],
);

/** Time-limited access a customer grants to a Deep Cluster operator for done-for-you set-up or support. */
export const operatorGrants = pgTable("operator_grants", {
  id: id(),
  orgId: orgId(),
  operatorUserId: text("operator_user_id").references(() => user.id, { onDelete: "set null" }),
  grantedBy: text("granted_by").references(() => user.id, { onDelete: "set null" }),
  reason: text("reason"),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
  createdAt: createdAt(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orgId: uuid("org_id").references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id"),
    actorType: text("actor_type").notNull().default("user"), // user | operator | system
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    details: jsonb("details").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_org_idx").on(t.orgId, t.createdAt)],
);

// ---------------------------------------------------------------------------------------------
// Reference data (not tenant-scoped)
// ---------------------------------------------------------------------------------------------
export const markets = pgTable("markets", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  state: text("state").notNull(),
  region: text("region").notNull(),
  lat: doublePrecision("lat").notNull(),
  lon: doublePrecision("lon").notNull(),
  zip3: text("zip3").array().notNull().default(sql`'{}'::text[]`),
});

export const dieselPrices = pgTable(
  "diesel_prices",
  {
    week: date("week").notNull(),
    region: text("region").notNull(), // EIA PADD region code or "US"
    priceMilli: integer("price_milli").notNull(), // $/gal × 1000
    source: text("source").notNull().default("eia"),
  },
  (t) => [primaryKey({ columns: [t.week, t.region] })],
);

export const providers = pgTable("providers", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(), // tms | eld | fuel | accounting | public
  /** Connection methods that work today: file | file_drop | sheet | direct | aggregator | api */
  methods: text("methods").array().notNull(),
  /** Status of a direct API connector for this provider: none | planned | beta | available */
  directStatus: text("direct_status").notNull().default("none"),
  description: text("description"),
  exportInstructions: text("export_instructions"),
  website: text("website"),
  sortOrder: integer("sort_order").notNull().default(100),
});

export const fmcsaCarriers = pgTable("fmcsa_carriers", {
  dotNumber: text("dot_number").primaryKey(),
  legalName: text("legal_name"),
  dbaName: text("dba_name"),
  mcNumber: text("mc_number"),
  powerUnits: integer("power_units"),
  drivers: integer("drivers"),
  authorityStatus: text("authority_status"),
  authorityGrantedOn: date("authority_granted_on"),
  phyCity: text("phy_city"),
  phyState: text("phy_state"),
  data: jsonb("data").$type<Record<string, unknown>>(),
  fetchedAt: ts("fetched_at").notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// Master data
// ---------------------------------------------------------------------------------------------
export const trucks = pgTable(
  "trucks",
  {
    id: id(),
    orgId: orgId(),
    unitNumber: text("unit_number").notNull(),
    vin: text("vin"),
    make: text("make"),
    model: text("model"),
    year: integer("year"),
    status: text("status").notNull().default("active"),
    ownership: text("ownership").default("owned"), // owned | leased | owner_operator
    tankGallons: integer("tank_gallons").default(250),
    externalIds: jsonb("external_ids").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("trucks_org_unit_uq").on(t.orgId, t.unitNumber)],
);

export const trailers = pgTable(
  "trailers",
  {
    id: id(),
    orgId: orgId(),
    unitNumber: text("unit_number").notNull(),
    trailerType: text("trailer_type"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("trailers_org_unit_uq").on(t.orgId, t.unitNumber)],
);

export type PayRule =
  | { kind: "per_mile"; centsPerMile: number; emptyCentsPerMile?: number }
  | { kind: "percent"; percent: number }
  | { kind: "hourly"; centsPerHour: number };

export const drivers = pgTable(
  "drivers",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    driverRef: text("driver_ref"), // the carrier's own driver code
    driverType: text("driver_type").notNull().default("company"), // company | owner_operator | lease
    hireDate: date("hire_date"),
    terminationDate: date("termination_date"),
    payRule: jsonb("pay_rule").$type<PayRule>(),
    homeTerminal: text("home_terminal"),
    externalIds: jsonb("external_ids").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("drivers_org_name_uq").on(t.orgId, t.name)],
);

export const customers = pgTable(
  "customers",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    customerType: text("customer_type").notNull().default("broker"), // broker | shipper
    dotNumber: text("dot_number"),
    mcNumber: text("mc_number"),
    paymentTermsDays: integer("payment_terms_days").default(30),
    detentionFreeHours: doublePrecision("detention_free_hours").default(2),
    detentionRateCents: integer("detention_rate_cents").default(5000), // per hour
    externalIds: jsonb("external_ids").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("customers_org_name_uq").on(t.orgId, t.name)],
);

export const facilities = pgTable(
  "facilities",
  {
    id: id(),
    orgId: orgId(),
    name: text("name").notNull(),
    address: text("address"),
    city: text("city"),
    state: text("state"),
    zip: text("zip"),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    marketCode: text("market_code"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("facilities_org_key_uq").on(t.orgId, t.name, t.city, t.state)],
);

// ---------------------------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------------------------
export const loads = pgTable(
  "loads",
  {
    id: id(),
    orgId: orgId(),
    reference: text("reference").notNull(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    status: text("status").notNull().default("delivered"),
    equipmentType: text("equipment_type").default("dry_van"),
    truckId: uuid("truck_id").references(() => trucks.id, { onDelete: "set null" }),
    trailerId: uuid("trailer_id").references(() => trailers.id, { onDelete: "set null" }),
    driverId: uuid("driver_id").references(() => drivers.id, { onDelete: "set null" }),
    teamDriverId: uuid("team_driver_id").references(() => drivers.id, { onDelete: "set null" }),
    dispatcher: text("dispatcher"),
    loadedMiles: doublePrecision("loaded_miles"),
    emptyMiles: doublePrecision("empty_miles"),
    linehaulCents: integer("linehaul_cents").notNull().default(0),
    fuelSurchargeCents: integer("fuel_surcharge_cents").notNull().default(0),
    accessorialCents: integer("accessorial_cents").notNull().default(0),
    driverPayCents: integer("driver_pay_cents"),
    pickupAt: ts("pickup_at"),
    deliveryAt: ts("delivery_at"),
    originFacilityId: uuid("origin_facility_id").references(() => facilities.id, { onDelete: "set null" }),
    destFacilityId: uuid("dest_facility_id").references(() => facilities.id, { onDelete: "set null" }),
    originCity: text("origin_city"),
    originState: text("origin_state"),
    originZip: text("origin_zip"),
    destCity: text("dest_city"),
    destState: text("dest_state"),
    destZip: text("dest_zip"),
    originMarket: text("origin_market"),
    destMarket: text("dest_market"),
    source: text("source").notNull().default("manual"),
    externalId: text("external_id").notNull(),
    rawRecordId: bigint("raw_record_id", { mode: "number" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("loads_org_source_ext_uq").on(t.orgId, t.source, t.externalId),
    index("loads_org_delivery_idx").on(t.orgId, t.deliveryAt),
    index("loads_truck_idx").on(t.orgId, t.truckId, t.pickupAt),
  ],
);

export const loadStops = pgTable(
  "load_stops",
  {
    id: id(),
    orgId: orgId(),
    loadId: uuid("load_id").notNull().references(() => loads.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    stopType: text("stop_type").notNull(), // pickup | delivery
    facilityId: uuid("facility_id").references(() => facilities.id, { onDelete: "set null" }),
    apptStart: ts("appt_start"),
    apptEnd: ts("appt_end"),
    arrivedAt: ts("arrived_at"),
    departedAt: ts("departed_at"),
  },
  (t) => [uniqueIndex("load_stops_uq").on(t.loadId, t.seq), index("load_stops_facility_idx").on(t.orgId, t.facilityId)],
);

export const loadCharges = pgTable(
  "load_charges",
  {
    id: id(),
    orgId: orgId(),
    loadId: uuid("load_id").notNull().references(() => loads.id, { onDelete: "cascade" }),
    chargeType: text("charge_type").notNull(), // linehaul | fsc | detention | lumper | layover | tonu | other
    amountCents: integer("amount_cents").notNull(),
    description: text("description"),
  },
  (t) => [index("load_charges_load_idx").on(t.loadId)],
);

export const fuelTransactions = pgTable(
  "fuel_transactions",
  {
    id: id(),
    orgId: orgId(),
    truckId: uuid("truck_id").references(() => trucks.id, { onDelete: "set null" }),
    driverId: uuid("driver_id").references(() => drivers.id, { onDelete: "set null" }),
    truckRef: text("truck_ref"), // unit as written on the card statement, before entity resolution
    driverRef: text("driver_ref"),
    txnAt: ts("txn_at").notNull(),
    stopName: text("stop_name"),
    city: text("city"),
    state: text("state"),
    lat: doublePrecision("lat"),
    lon: doublePrecision("lon"),
    gallons: doublePrecision("gallons").notNull(),
    pricePerGallonMilli: integer("price_per_gallon_milli").notNull(),
    amountCents: integer("amount_cents").notNull(),
    product: text("product").default("diesel"),
    vendor: text("vendor"),
    cardLast4: text("card_last4"),
    source: text("source").notNull().default("manual"),
    externalId: text("external_id").notNull(),
    rawRecordId: bigint("raw_record_id", { mode: "number" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("fuel_org_source_ext_uq").on(t.orgId, t.source, t.externalId),
    index("fuel_org_txn_idx").on(t.orgId, t.txnAt),
  ],
);

export const telematicsDaily = pgTable(
  "telematics_daily",
  {
    orgId: orgId(),
    truckId: uuid("truck_id").notNull().references(() => trucks.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    miles: doublePrecision("miles").notNull().default(0),
    engineHours: doublePrecision("engine_hours").notNull().default(0),
    idleHours: doublePrecision("idle_hours").notNull().default(0),
    fuelUsedGallons: doublePrecision("fuel_used_gallons"),
    odometerStart: doublePrecision("odometer_start"),
    odometerEnd: doublePrecision("odometer_end"),
    source: text("source").notNull().default("manual"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.truckId, t.day] })],
);

export const hosDaily = pgTable(
  "hos_daily",
  {
    orgId: orgId(),
    driverId: uuid("driver_id").notNull().references(() => drivers.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    drivingHours: doublePrecision("driving_hours").notNull().default(0),
    onDutyHours: doublePrecision("on_duty_hours").notNull().default(0),
    offDutyHours: doublePrecision("off_duty_hours").notNull().default(0),
    sleeperHours: doublePrecision("sleeper_hours").notNull().default(0),
    cycleRemainingHours: doublePrecision("cycle_remaining_hours"),
    violations: integer("violations").notNull().default(0),
    source: text("source").notNull().default("manual"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.driverId, t.day] })],
);

export const safetyEvents = pgTable("safety_events", {
  id: id(),
  orgId: orgId(),
  truckId: uuid("truck_id").references(() => trucks.id, { onDelete: "set null" }),
  driverId: uuid("driver_id").references(() => drivers.id, { onDelete: "set null" }),
  occurredAt: ts("occurred_at").notNull(),
  eventType: text("event_type").notNull(),
  severity: text("severity").notNull().default("medium"),
  lat: doublePrecision("lat"),
  lon: doublePrecision("lon"),
  source: text("source").notNull().default("manual"),
});

export const maintenanceEvents = pgTable(
  "maintenance_events",
  {
    id: id(),
    orgId: orgId(),
    truckId: uuid("truck_id").references(() => trucks.id, { onDelete: "set null" }),
    serviceDate: date("service_date").notNull(),
    odometer: doublePrecision("odometer"),
    category: text("category").notNull(), // pm | repair | tires | breakdown | body
    description: text("description"),
    partsCents: integer("parts_cents").notNull().default(0),
    laborCents: integer("labor_cents").notNull().default(0),
    vendor: text("vendor"),
    planned: boolean("planned").notNull().default(true),
    source: text("source").notNull().default("manual"),
  },
  (t) => [index("maint_org_date_idx").on(t.orgId, t.serviceDate)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: id(),
    orgId: orgId(),
    expenseDate: date("expense_date").notNull(),
    category: text("category").notNull(), // truck_payment | insurance | permits | overhead | tolls | other
    amountCents: integer("amount_cents").notNull(),
    truckId: uuid("truck_id").references(() => trucks.id, { onDelete: "set null" }),
    driverId: uuid("driver_id").references(() => drivers.id, { onDelete: "set null" }),
    loadId: uuid("load_id").references(() => loads.id, { onDelete: "set null" }),
    description: text("description"),
    source: text("source").notNull().default("manual"),
    externalId: text("external_id"),
    rawRecordId: bigint("raw_record_id", { mode: "number" }),
  },
  (t) => [
    index("expenses_org_date_idx").on(t.orgId, t.expenseDate),
    uniqueIndex("expenses_org_source_ext_uq").on(t.orgId, t.source, t.externalId),
  ],
);

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    orgId: orgId(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    loadId: uuid("load_id").references(() => loads.id, { onDelete: "set null" }),
    invoiceNumber: text("invoice_number"),
    issuedOn: date("issued_on"),
    dueOn: date("due_on"),
    paidOn: date("paid_on"),
    amountCents: integer("amount_cents").notNull(),
    source: text("source").notNull().default("manual"),
  },
  (t) => [index("invoices_org_customer_idx").on(t.orgId, t.customerId)],
);

// ---------------------------------------------------------------------------------------------
// Ingestion and integrations (section 8)
// ---------------------------------------------------------------------------------------------
export const integrations = pgTable("integrations", {
  id: id(),
  orgId: orgId(),
  providerKey: text("provider_key").notNull().references(() => providers.key),
  method: text("method").notNull(),
  status: text("status").notNull().default("pending"), // pending | active | error | disconnected
  displayName: text("display_name"),
  credentialsEncrypted: text("credentials_encrypted"),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  schedule: text("schedule").default("daily"),
  lastSyncAt: ts("last_sync_at"),
  lastError: text("last_error"),
  cursor: jsonb("cursor").$type<Record<string, unknown>>(),
  setupBy: text("setup_by").notNull().default("customer"), // customer | operator
  createdBy: text("created_by"),
  /** Secret part of the inbound email address for scheduled file drops (method file_drop). */
  inboundToken: text("inbound_token").unique(),
  createdAt: createdAt(),
});

/** One sync or file-drop delivery of an integration: when it ran, what it wrote, and why it failed. */
export const integrationRuns = pgTable(
  "integration_runs",
  {
    id: id(),
    orgId: orgId(),
    integrationId: uuid("integration_id").notNull().references(() => integrations.id, { onDelete: "cascade" }),
    trigger: text("trigger").notNull(), // schedule | manual | setup | inbound
    status: text("status").notNull().default("running"), // running | ok | partial | error
    rangeFrom: date("range_from"),
    rangeTo: date("range_to"),
    stats: jsonb("stats").$type<Record<string, unknown>>(),
    error: text("error"),
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("integration_runs_int_idx").on(t.integrationId, t.startedAt)],
);

export const integrationRequests = pgTable("integration_requests", {
  id: id(),
  orgId: orgId(),
  systemName: text("system_name").notNull(),
  category: text("category").notNull(),
  notes: text("notes"),
  createdBy: text("created_by"),
  createdAt: createdAt(),
});

export const importBatches = pgTable(
  "import_batches",
  {
    id: id(),
    orgId: orgId(),
    integrationId: uuid("integration_id").references(() => integrations.id, { onDelete: "set null" }),
    sourceName: text("source_name").notNull(),
    entity: text("entity").notNull(), // loads | fuel | trucks | drivers | expenses
    /** Canonical `source` written on the rows this batch creates, e.g. "file:mcleod-load-export". */
    source: text("source"),
    fileName: text("file_name"),
    fileSize: integer("file_size"),
    /** Column headers as read from the file, in order. */
    headers: jsonb("headers").$type<string[]>(),
    /** How the file was read: format, delimiter, sheet, header row. */
    detected: jsonb("detected").$type<Record<string, unknown>>(),
    mapping: jsonb("mapping").$type<Record<string, unknown>>(),
    /** Preview and commit statistics (rows valid, with warnings, rejected; entities matched and created). */
    stats: jsonb("stats").$type<Record<string, unknown>>(),
    status: text("status").notNull().default("uploaded"), // uploaded | mapped | committing | committed | failed
    rowCount: integer("row_count").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    updatedCount: integer("updated_count").notNull().default(0),
    skippedCount: integer("skipped_count").notNull().default(0),
    rejectedCount: integer("rejected_count").notNull().default(0),
    errors: jsonb("errors").$type<Array<{ row: number; field?: string; message: string; severity?: "error" | "warning" | "skipped" }>>(),
    warningCount: integer("warning_count").notNull().default(0),
    createdBy: text("created_by"),
    createdAt: createdAt(),
    committedAt: ts("committed_at"),
  },
  (t) => [index("batches_org_idx").on(t.orgId, t.createdAt)],
);

export const rawRecords = pgTable(
  "raw_records",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    orgId: orgId(),
    batchId: uuid("batch_id").notNull().references(() => importBatches.id, { onDelete: "cascade" }),
    entity: text("entity").notNull(),
    rowNumber: integer("row_number").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    hash: text("hash").notNull(),
  },
  (t) => [index("raw_batch_idx").on(t.batchId, t.rowNumber)],
);

export const columnMappings = pgTable(
  "column_mappings",
  {
    id: id(),
    orgId: orgId(),
    sourceName: text("source_name").notNull(),
    entity: text("entity").notNull(),
    mapping: jsonb("mapping").$type<Record<string, unknown>>().notNull(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("mappings_uq").on(t.orgId, t.sourceName, t.entity)],
);

export const entityLinks = pgTable(
  "entity_links",
  {
    id: id(),
    orgId: orgId(),
    entity: text("entity").notNull(), // truck | driver | customer
    source: text("source").notNull(),
    externalRef: text("external_ref").notNull(),
    entityId: uuid("entity_id").notNull(),
    decidedBy: text("decided_by").notNull().default("auto"), // auto | user
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("entity_links_uq").on(t.orgId, t.entity, t.source, t.externalRef)],
);

// ---------------------------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------------------------
export const costModels = pgTable("cost_models", {
  id: id(),
  orgId: orgId(),
  effectiveFrom: date("effective_from").notNull(),
  params: jsonb("params").$type<Record<string, unknown>>().notNull(),
  createdBy: text("created_by"),
  createdAt: createdAt(),
});

/**
 * One row per load with all computed costs and margins. Rebuilt by src/metrics/facts.ts.
 * Cost fields are cents. `*_is_actual` flags say whether a figure came from data or from the cost model.
 */
export const factLoad = pgTable(
  "fact_load",
  {
    orgId: orgId(),
    loadId: uuid("load_id").primaryKey().references(() => loads.id, { onDelete: "cascade" }),
    deliveryDate: date("delivery_date"),
    pickupDate: date("pickup_date"),
    weekStart: date("week_start"),
    monthStart: date("month_start"),
    customerId: uuid("customer_id"),
    truckId: uuid("truck_id"),
    driverId: uuid("driver_id"),
    dispatcher: text("dispatcher"),
    equipmentType: text("equipment_type"),
    originMarket: text("origin_market"),
    destMarket: text("dest_market"),
    lane: text("lane"),
    loadedMiles: doublePrecision("loaded_miles").notNull().default(0),
    emptyMiles: doublePrecision("empty_miles").notNull().default(0),
    totalMiles: doublePrecision("total_miles").notNull().default(0),
    milesEstimated: boolean("miles_estimated").notNull().default(false),
    truckDays: doublePrecision("truck_days").notNull().default(1),
    revenueCents: bigint("revenue_cents", { mode: "number" }).notNull().default(0),
    linehaulCents: bigint("linehaul_cents", { mode: "number" }).notNull().default(0),
    fscCents: bigint("fsc_cents", { mode: "number" }).notNull().default(0),
    accessorialCents: bigint("accessorial_cents", { mode: "number" }).notNull().default(0),
    detentionBilledCents: bigint("detention_billed_cents", { mode: "number" }).notNull().default(0),
    fuelCents: bigint("fuel_cents", { mode: "number" }).notNull().default(0),
    fuelGallons: doublePrecision("fuel_gallons").notNull().default(0),
    driverPayCents: bigint("driver_pay_cents", { mode: "number" }).notNull().default(0),
    driverPayIsActual: boolean("driver_pay_is_actual").notNull().default(false),
    tollsCents: bigint("tolls_cents", { mode: "number" }).notNull().default(0),
    maintenanceCents: bigint("maintenance_cents", { mode: "number" }).notNull().default(0),
    fuelIsActual: boolean("fuel_is_actual").notNull().default(false),
    tiresCents: bigint("tires_cents", { mode: "number" }).notNull().default(0),
    maintenanceIsActual: boolean("maintenance_is_actual").notNull().default(false),
    variableCostCents: bigint("variable_cost_cents", { mode: "number" }).notNull().default(0),
    contributionCents: bigint("contribution_cents", { mode: "number" }).notNull().default(0),
    fixedCostCents: bigint("fixed_cost_cents", { mode: "number" }).notNull().default(0),
    netMarginCents: bigint("net_margin_cents", { mode: "number" }).notNull().default(0),
    costsAreActual: boolean("costs_are_actual").notNull().default(false),
    detentionHours: doublePrecision("detention_hours").notNull().default(0),
    detentionPotentialCents: bigint("detention_potential_cents", { mode: "number" }).notNull().default(0),
    onTimeStops: integer("on_time_stops").notNull().default(0),
    apptStops: integer("appt_stops").notNull().default(0),
    /** Dwell at pickup and delivery stops with arrival and departure times (sum of hours and number of stops). */
    pickupDwellHours: doublePrecision("pickup_dwell_hours").notNull().default(0),
    pickupDwellStops: integer("pickup_dwell_stops").notNull().default(0),
    deliveryDwellHours: doublePrecision("delivery_dwell_hours").notNull().default(0),
    deliveryDwellStops: integer("delivery_dwell_stops").notNull().default(0),
    /**
     * Repositioning (PLAN.md 5.4, "destination value"). run_days: pickup to delivery. The rest of truck_days is the
     * waiting and empty driving before this load's pickup, and reposition_in_cents is its cost (the empty-mile share of
     * variable cost plus fixed cost for those days). The next_* columns describe what happened after delivery: the
     * same truck's next load, its empty miles, days and reposition cost (estimated from the destination market's
     * average when there is no next load yet).
     */
    runDays: doublePrecision("run_days").notNull().default(0),
    repositionInCents: bigint("reposition_in_cents", { mode: "number" }).notNull().default(0),
    nextLoadId: uuid("next_load_id"),
    nextEmptyMiles: doublePrecision("next_empty_miles").notNull().default(0),
    nextDays: doublePrecision("next_days").notNull().default(0),
    repositionOutCents: bigint("reposition_out_cents", { mode: "number" }).notNull().default(0),
    nextIsEstimated: boolean("next_is_estimated").notNull().default(false),
    builtAt: ts("built_at").notNull().defaultNow(),
  },
  (t) => [
    index("fact_load_org_date_idx").on(t.orgId, t.deliveryDate),
    index("fact_load_org_lane_idx").on(t.orgId, t.lane),
    index("fact_load_org_truck_idx").on(t.orgId, t.truckId, t.deliveryDate),
    index("fact_load_org_customer_idx").on(t.orgId, t.customerId, t.deliveryDate),
    index("fact_load_org_dest_idx").on(t.orgId, t.destMarket, t.deliveryDate),
  ],
);

/**
 * One row per truck per calendar day, from the truck's first activity to the organisation's last data day (Fleet
 * Utilization, PLAN.md 5.7). Built with fact_load by src/metrics/truck-days.ts, which documents each column.
 */
export const factTruckDay = pgTable(
  "fact_truck_day",
  {
    orgId: orgId(),
    truckId: uuid("truck_id").notNull().references(() => trucks.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    weekStart: date("week_start").notNull(),
    monthStart: date("month_start").notNull(),
    /** moving | idle | no_driver | shop */
    status: text("status").notNull(),
    hasEld: boolean("has_eld").notNull().default(false),
    eldMiles: doublePrecision("eld_miles"),
    engineHours: doublePrecision("engine_hours"),
    idleHours: doublePrecision("idle_hours"),
    fuelUsedGallons: doublePrecision("fuel_used_gallons"),
    loadMiles: doublePrecision("load_miles").notNull().default(0),
    loadsDelivered: integer("loads_delivered").notNull().default(0),
    revenueCents: bigint("revenue_cents", { mode: "number" }).notNull().default(0),
    driverId: uuid("driver_id"),
    dispatcher: text("dispatcher"),
    drivingHours: doublePrecision("driving_hours"),
    onDutyHours: doublePrecision("on_duty_hours"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.truckId, t.day] }), index("fact_truck_day_org_day_idx").on(t.orgId, t.day)],
);

export const dataQualityRuns = pgTable("data_quality_runs", {
  id: id(),
  orgId: orgId(),
  score: integer("score").notNull(),
  findings: jsonb("findings").$type<unknown[]>().notNull(),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------------------------------------
// Insights and AI
// ---------------------------------------------------------------------------------------------
export const insights = pgTable(
  "insights",
  {
    id: id(),
    orgId: orgId(),
    detector: text("detector").notNull(),
    fingerprint: text("fingerprint").notNull(), // stable key so a finding is updated, not duplicated
    severity: text("severity").notNull().default("medium"), // low | medium | high
    category: text("category").notNull(), // profitability | lanes | fuel | utilization | detention | customers | data
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    entityLabel: text("entity_label"),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
    monthlyImpactCents: bigint("monthly_impact_cents", { mode: "number" }),
    confidence: text("confidence").notNull().default("medium"),
    usesEstimatedCosts: boolean("uses_estimated_costs").notNull().default(false),
    action: text("action").notNull(),
    status: text("status").notNull().default("open"), // open | acknowledged | done | dismissed
    statusReason: text("status_reason"),
    statusChangedBy: text("status_changed_by"),
    statusChangedAt: ts("status_changed_at"),
    /** Impact when the insight was dismissed: it is raised again only if it grows well past this (PLAN.md 9). */
    dismissedImpactCents: bigint("dismissed_impact_cents", { mode: "number" }),
    /** Impact when the insight was marked done, so later runs can show the savings realised. */
    doneImpactCents: bigint("done_impact_cents", { mode: "number" }),
    /** The window of data the latest detection looked at. */
    periodFrom: date("period_from"),
    periodTo: date("period_to"),
    firstSeenAt: createdAt(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    /** Set when a run no longer finds the problem; cleared if it comes back. */
    resolvedAt: ts("resolved_at"),
  },
  (t) => [uniqueIndex("insights_fp_uq").on(t.orgId, t.fingerprint), index("insights_org_status_idx").on(t.orgId, t.status)],
);

/** One row per Insight Engine run: what it looked at and what changed. */
export const insightRuns = pgTable(
  "insight_runs",
  {
    id: id(),
    orgId: orgId(),
    asOf: date("as_of"),
    trigger: text("trigger").notNull(), // schedule | manual | import | cost_model | seed
    found: integer("found").notNull().default(0),
    created: integer("created").notNull().default(0),
    resolved: integer("resolved").notNull().default(0),
    suppressed: integer("suppressed").notNull().default(0),
    errors: jsonb("errors").$type<{ detector: string; message: string }[]>().notNull().default([]),
    ms: integer("ms").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("insight_runs_org_idx").on(t.orgId, t.createdAt)],
);

export const briefings = pgTable(
  "briefings",
  {
  id: id(),
  orgId: orgId(),
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  content: jsonb("content").$type<Record<string, unknown>>().notNull(),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  insightIds: uuid("insight_ids").array().notNull().default(sql`'{}'::uuid[]`),
  generator: text("generator").notNull(), // ai | template
  emailedAt: ts("emailed_at"),
  emailedTo: integer("emailed_to").notNull().default(0),
  createdAt: createdAt(),
  },
  (t) => [uniqueIndex("briefings_org_period_uq").on(t.orgId, t.periodStart, t.periodEnd)],
);

/** Per-user email preferences within an organisation. No row means the defaults (weekly briefing on). */
export const notificationPrefs = pgTable(
  "notification_prefs",
  {
    orgId: orgId(),
    userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
    weeklyBriefing: boolean("weekly_briefing").notNull().default(true),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull(),
    title: text("title"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("conversations_org_user_idx").on(t.orgId, t.userId, t.updatedAt)],
);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    orgId: orgId(),
    conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(), // user | assistant
    content: text("content").notNull(),
    blocks: jsonb("blocks").$type<unknown[]>(), // typed result blocks (tables, charts, links)
    toolTrace: jsonb("tool_trace").$type<unknown[]>(),
    createdAt: createdAt(),
  },
  (t) => [index("messages_conv_idx").on(t.conversationId, t.createdAt)],
);

/** Questions the copilot could not answer with the metrics it has (PLAN.md 10.2): the roadmap for new metrics. */
export const unansweredQuestions = pgTable(
  "unanswered_questions",
  {
    id: id(),
    orgId: orgId(),
    question: text("question").notNull(),
    reason: text("reason"),
    /** What would be needed to answer it (a metric, dimension or data source), as the copilot put it. */
    missing: text("missing"),
    userId: text("user_id"),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("unanswered_org_idx").on(t.orgId, t.createdAt)],
);

export const aiUsage = pgTable(
  "ai_usage",
  {
    id: id(),
    orgId: orgId(),
    feature: text("feature").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("ai_usage_org_idx").on(t.orgId, t.createdAt)],
);

// ---------------------------------------------------------------------------------------------
// Support (M7): a customer's request and its thread. Customers write through withOrg; staff replies and status
// changes from the Operator Console go through the system connection. A restrictive policy in rls.sql stops the
// app role from writing a message that claims to come from staff.
// ---------------------------------------------------------------------------------------------
export const supportRequests = pgTable(
  "support_requests",
  {
    id: id(),
    orgId: orgId(),
    userId: text("user_id").notNull(),
    subject: text("subject").notNull(),
    category: text("category").notNull().default("question"), // question | data | connection | billing | bug | other
    /** open: waiting on Deep Cluster · answered: waiting on the customer · resolved */
    status: text("status").notNull().default("open"),
    priority: text("priority").notNull().default("normal"), // normal | priority (Scale and Enterprise plans)
    /** The app page the customer was on when they asked. */
    pageUrl: text("page_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** Last message from the customer: the clock for "waiting on us". */
    lastCustomerAt: ts("last_customer_at").notNull().defaultNow(),
    lastStaffAt: ts("last_staff_at"),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [index("support_requests_org_idx").on(t.orgId, t.updatedAt), index("support_requests_status_idx").on(t.status, t.lastCustomerAt)],
);

export const supportMessages = pgTable(
  "support_messages",
  {
    id: id(),
    orgId: orgId(),
    requestId: uuid("request_id").notNull().references(() => supportRequests.id, { onDelete: "cascade" }),
    authorType: text("author_type").notNull(), // customer | staff
    userId: text("user_id"),
    authorName: text("author_name"),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("support_messages_req_idx").on(t.requestId, t.createdAt)],
);

// ---------------------------------------------------------------------------------------------
// Monitoring (M7). System tables with no org_id: written by the worker, scripts and the web server through the
// owner connection, read by the Operator Console and /api/health. The app role has no access (rls.sql).
// ---------------------------------------------------------------------------------------------
/** The last time each recurring system task ran and succeeded (worker tick, backup, restore check, ...). */
export const systemHeartbeats = pgTable("system_heartbeats", {
  name: text("name").primaryKey(),
  lastRunAt: ts("last_run_at").notNull().defaultNow(),
  lastOkAt: ts("last_ok_at"),
  ok: boolean("ok").notNull().default(true),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
});

/** Alerts raised by the monitoring checks: one row per problem key, open until the check passes again. */
export const systemAlerts = pgTable(
  "system_alerts",
  {
    id: id(),
    key: text("key").notNull(),
    severity: text("severity").notNull(), // critical | warning
    title: text("title").notNull(),
    detail: text("detail"),
    openedAt: ts("opened_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    lastNotifiedAt: ts("last_notified_at"),
    resolvedAt: ts("resolved_at"),
  },
  // At most one open alert per key.
  (t) => [uniqueIndex("system_alerts_open_uq").on(t.key).where(sql`resolved_at is null`), index("system_alerts_opened_idx").on(t.openedAt)],
);

/** Server errors from the web app (instrumentation.ts) and the worker, kept 30 days for the error-rate check. */
export const appErrors = pgTable(
  "app_errors",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: ts("at").notNull().defaultNow(),
    source: text("source").notNull(), // web | worker
    route: text("route"),
    kind: text("kind"), // render | route | action | job name
    message: text("message").notNull(),
    digest: text("digest"),
  },
  (t) => [index("app_errors_at_idx").on(t.at)],
);
