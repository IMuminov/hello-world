/**
 * What the importer can load (PLAN.md 5.1): loads, fuel transactions, trucks, drivers and expenses. Each entity
 * lists its fields, how each is parsed, and the header names commonly used for it in TMS and fuel-card exports,
 * which drive the first-pass column mapping (section 8.2, step 2). Row checks here are about a single row;
 * checks across rows and tables belong to the Data Health Check (src/ingest/health.ts).
 */
import {
  detectDateOrder, normalizeState, normalizeZip, parseDateOnly, parseDateTime, parseMoneyCents, parseNumber, type DateOrder,
} from "./values";

export type EntityKey = "loads" | "fuel" | "trucks" | "drivers" | "expenses";
export type FieldType = "text" | "integer" | "number" | "money" | "datetime" | "date" | "state" | "zip";

export type FieldSpec = {
  key: string;
  label: string;
  type: FieldType;
  /** Required on every row. Entity-level rules ("pickup or delivery date") are in validate(). */
  required?: boolean;
  /** Header names this field is often exported under, lower case. */
  synonyms: string[];
  help?: string;
};

export type EntitySpec = {
  key: EntityKey;
  label: string;
  /** Singular noun for messages. */
  noun: string;
  description: string;
  fields: FieldSpec[];
  /** Rules that involve several fields; return errors (row rejected) and warnings (row kept). */
  validate: (v: Values) => { errors: Issue[]; warnings: Issue[] };
};

export type Values = Record<string, string | number | Date | null>;
export type Issue = { field?: string; message: string };

export type Mapping = {
  entity: EntityKey;
  /** Field key → source column header. */
  fields: Record<string, string>;
  /** Day/month order per date column, detected from the data unless the user chose it. */
  dateOrders?: Record<string, DateOrder>;
};

const f = (key: string, label: string, type: FieldType, synonyms: string[], extra: Partial<FieldSpec> = {}): FieldSpec => ({ key, label, type, synonyms, ...extra });
const num = (v: Values[string] | undefined) => (typeof v === "number" ? v : null);

export const ENTITIES: Record<EntityKey, EntitySpec> = {
  loads: {
    key: "loads", label: "Loads", noun: "load",
    description: "Load or trip history from your dispatch system (TMS): one row per load with customer, truck, driver, dates, origin and destination, miles and revenue.",
    fields: [
      f("reference", "Load number", "text", ["load #", "load number", "load no", "load id", "load", "pro #", "pro number", "order #", "order number", "order", "trip #", "trip number", "trip", "reference", "ref #", "shipment #", "shipment id"], { required: true }),
      f("status", "Status", "text", ["status", "load status", "trip status"]),
      f("customer", "Customer", "text", ["customer", "customer name", "bill to", "bill to name", "broker", "client", "shipper customer"]),
      f("equipment", "Equipment", "text", ["equipment", "equipment type", "trailer type", "equip", "mode"]),
      f("truck", "Truck", "text", ["truck", "truck #", "truck number", "unit", "unit #", "unit number", "tractor", "tractor #", "power unit"]),
      f("trailer", "Trailer", "text", ["trailer", "trailer #", "trailer number"]),
      f("driver", "Driver name", "text", ["driver", "driver name", "driver 1", "primary driver"]),
      f("driver_code", "Driver code", "text", ["driver code", "driver id", "driver #", "driver number", "driver code 1"]),
      f("dispatcher", "Dispatcher", "text", ["dispatcher", "dispatcher name", "dispatched by", "planner", "fleet manager"]),
      f("pickup_at", "Pickup date", "datetime", ["pickup date", "pickup", "pick up date", "pu date", "ship date", "shipped", "pickup datetime", "pickup appointment", "start date", "origin date"]),
      f("delivery_at", "Delivery date", "datetime", ["delivery date", "delivery", "delivered", "del date", "drop date", "delivery datetime", "end date", "destination date"]),
      f("origin_city", "Origin city", "text", ["shipper city", "origin city", "pickup city", "pu city", "from city", "orig city"]),
      f("origin_state", "Origin state", "state", ["shipper state", "origin state", "pickup state", "pu state", "from state", "orig state", "origin st"]),
      f("origin_zip", "Origin ZIP", "zip", ["shipper zip", "origin zip", "pickup zip", "pu zip", "from zip", "origin postal code", "shipper postal code"]),
      f("dest_city", "Destination city", "text", ["consignee city", "destination city", "delivery city", "dest city", "to city", "del city"]),
      f("dest_state", "Destination state", "state", ["consignee state", "destination state", "delivery state", "dest state", "to state", "del state", "dest st"]),
      f("dest_zip", "Destination ZIP", "zip", ["consignee zip", "destination zip", "delivery zip", "dest zip", "to zip", "destination postal code", "consignee postal code"]),
      f("loaded_miles", "Loaded miles", "number", ["loaded miles", "loaded mi", "billed miles", "load miles", "paid miles", "revenue miles", "miles"]),
      f("empty_miles", "Empty miles", "number", ["empty miles", "empty mi", "deadhead miles", "deadhead", "dh miles", "mt miles", "unloaded miles"]),
      f("linehaul", "Line haul ($)", "money", ["line haul", "linehaul", "line haul rate", "freight charges", "base rate", "rate", "freight rate"]),
      f("fuel_surcharge", "Fuel surcharge ($)", "money", ["fuel surcharge", "fsc", "fuel", "fuel sc"]),
      f("accessorials", "Accessorials ($)", "money", ["accessorials", "accessorial", "accessorial charges", "other charges", "extras", "additional charges"]),
      f("total_rate", "Total revenue ($)", "money", ["total rate", "total", "total revenue", "total charges", "revenue", "invoice total", "total pay", "gross"], { help: "Used as line haul when there is no separate line-haul column." }),
      f("driver_pay", "Driver pay ($)", "money", ["driver pay", "driver pay total", "driver settlement", "pay", "driver cost"]),
    ],
    validate(v) {
      const errors: Issue[] = [];
      const warnings: Issue[] = [];
      if (!v.pickup_at && !v.delivery_at) errors.push({ field: "delivery_at", message: "No pickup or delivery date" });
      if (v.linehaul === null && v.total_rate === null) errors.push({ field: "linehaul", message: "No revenue (line haul or total)" });
      if (v.pickup_at instanceof Date && v.delivery_at instanceof Date && v.delivery_at < v.pickup_at) warnings.push({ field: "delivery_at", message: "Delivery is before pickup" });
      for (const k of ["loaded_miles", "empty_miles"]) if ((num(v[k]) ?? 0) < 0) warnings.push({ field: k, message: "Negative miles" });
      if ((num(v.loaded_miles) ?? 0) > 3500) warnings.push({ field: "loaded_miles", message: "More than 3,500 loaded miles" });
      if (v.loaded_miles === null) warnings.push({ field: "loaded_miles", message: "Loaded miles missing (will be estimated)" });
      if (v.empty_miles === null) warnings.push({ field: "empty_miles", message: "Empty miles missing (will be estimated)" });
      if (!v.truck) warnings.push({ field: "truck", message: "No truck" });
      return { errors, warnings };
    },
  },
  fuel: {
    key: "fuel", label: "Fuel purchases", noun: "fuel purchase",
    description: "Fuel-card transactions: one row per purchase with date, unit, location, gallons and price.",
    fields: [
      f("txn_at", "Date and time", "datetime", ["transaction date", "date", "tran date", "trans date", "purchase date", "transaction date time", "date time", "datetime", "txn date"], { required: true }),
      f("transaction_id", "Transaction ID", "text", ["transaction id", "transaction #", "trans #", "transaction number", "invoice #", "receipt #", "auth #", "txn id"]),
      f("card", "Card", "text", ["card #", "card", "card number", "card no"]),
      f("truck", "Truck / unit", "text", ["unit", "unit #", "unit number", "truck", "truck #", "truck number", "vehicle", "vehicle id", "tractor"]),
      f("driver_code", "Driver ID", "text", ["driver id", "driver code", "driver #", "driver number", "driver"]),
      f("stop_name", "Location", "text", ["location name", "location", "truck stop", "merchant", "merchant name", "site name", "station", "stop"]),
      f("city", "City", "text", ["city", "location city", "merchant city"]),
      f("state", "State", "state", ["state", "location state", "st", "merchant state"]),
      f("product", "Product", "text", ["item", "product", "product code", "fuel type", "description", "item description"]),
      f("gallons", "Gallons", "number", ["quantity", "gallons", "qty", "units", "volume", "gal"], { required: true }),
      f("price_per_gallon", "Price per gallon ($)", "number", ["ppu", "price per gallon", "unit price", "price", "ppg", "retail ppu", "discounted ppu"]),
      f("amount", "Amount ($)", "money", ["amount", "total", "total amount", "net amount", "amount due", "total cost", "cost"]),
      f("vendor", "Card provider", "text", ["vendor", "card provider", "network"]),
    ],
    validate(v) {
      const errors: Issue[] = [];
      const warnings: Issue[] = [];
      if (v.amount === null && v.price_per_gallon === null) errors.push({ field: "amount", message: "No amount or price per gallon" });
      if ((num(v.gallons) ?? 0) < 0 || (num(v.amount) ?? 0) < 0) warnings.push({ field: "gallons", message: "Negative quantity or amount (a refund or reversal)" });
      if (!v.truck) warnings.push({ field: "truck", message: "No unit" });
      return { errors, warnings };
    },
  },
  trucks: {
    key: "trucks", label: "Trucks", noun: "truck",
    description: "Your truck list: unit number, VIN, make, model, year and ownership.",
    fields: [
      f("unit", "Unit number", "text", ["unit", "unit #", "unit number", "truck", "truck #", "truck number", "tractor", "tractor #"], { required: true }),
      f("vin", "VIN", "text", ["vin", "vin #", "vin number", "serial number"]),
      f("make", "Make", "text", ["make", "manufacturer"]),
      f("model", "Model", "text", ["model"]),
      f("year", "Year", "integer", ["year", "model year", "yr"]),
      f("status", "Status", "text", ["status", "active"]),
      f("ownership", "Ownership", "text", ["ownership", "owned leased", "ownership type", "owner"]),
      f("tank_gallons", "Tank capacity (gal)", "integer", ["tank capacity", "tank size", "fuel capacity", "tank gallons"]),
    ],
    validate(v) {
      const warnings: Issue[] = [];
      const y = num(v.year);
      if (y !== null && (y < 1980 || y > new Date().getUTCFullYear() + 2)) warnings.push({ field: "year", message: "Unlikely model year" });
      if (typeof v.vin === "string" && v.vin && v.vin.replace(/\s/g, "").length !== 17) warnings.push({ field: "vin", message: "VIN is not 17 characters" });
      return { errors: [], warnings };
    },
  },
  drivers: {
    key: "drivers", label: "Drivers", noun: "driver",
    description: "Your driver list: name, driver code, type, hire and termination dates.",
    fields: [
      f("name", "Name", "text", ["name", "driver name", "driver", "full name", "employee name"], { required: true }),
      f("driver_code", "Driver code", "text", ["driver code", "driver id", "driver #", "employee id", "employee #", "code", "id"]),
      f("driver_type", "Type", "text", ["type", "driver type", "classification", "employment type"]),
      f("hire_date", "Hire date", "date", ["hire date", "hired", "start date", "date hired"]),
      f("termination_date", "Termination date", "date", ["termination date", "term date", "terminated", "end date", "separation date"]),
      f("home_terminal", "Home terminal", "text", ["home terminal", "terminal", "domicile", "home base"]),
      f("pay_per_mile", "Pay per mile ($)", "number", ["pay per mile", "cpm", "rate per mile", "mileage rate", "cents per mile"]),
    ],
    validate(v) {
      const warnings: Issue[] = [];
      if (typeof v.hire_date === "string" && typeof v.termination_date === "string" && v.termination_date < v.hire_date) warnings.push({ field: "termination_date", message: "Terminated before hire date" });
      return { errors: [], warnings };
    },
  },
  expenses: {
    key: "expenses", label: "Expenses", noun: "expense",
    description: "Costs from accounting or other systems: date, category, amount, and the truck, driver or load if known.",
    fields: [
      f("expense_date", "Date", "date", ["date", "expense date", "transaction date", "posted date", "txn date"], { required: true }),
      f("category", "Category", "text", ["category", "account", "expense type", "type", "gl account"], { required: true }),
      f("amount", "Amount ($)", "money", ["amount", "total", "debit", "cost"], { required: true }),
      f("truck", "Truck", "text", ["truck", "unit", "unit #", "truck #", "class"]),
      f("driver_code", "Driver code", "text", ["driver code", "driver id", "driver"]),
      f("load_reference", "Load number", "text", ["load #", "load number", "load", "trip #"]),
      f("description", "Description", "text", ["description", "memo", "note", "notes", "payee", "vendor"]),
      f("expense_id", "Expense ID", "text", ["id", "transaction id", "expense id", "reference", "ref #", "num"]),
    ],
    validate() {
      return { errors: [], warnings: [] };
    },
  },
};

export const ENTITY_KEYS = Object.keys(ENTITIES) as EntityKey[];

// ---------------------------------------------------------------------------------------------
// Header heuristics
// ---------------------------------------------------------------------------------------------
export function normalizeHeader(h: string) {
  return h.toLowerCase().replace(/#/g, " # ").replace(/no\./g, "no").replace(/[^a-z0-9#]+/g, " ").replace(/\s+/g, " ").trim();
}

function score(header: string, synonyms: string[]): number {
  const h = normalizeHeader(header);
  let best = 0;
  const ht = new Set(h.split(" "));
  for (const syn of synonyms) {
    const s = normalizeHeader(syn);
    if (h === s) return 1;
    if (h.replace(/ #$/, "") === s.replace(/ #$/, "") || h.replace(/ (number|no|num)$/, " #") === s) best = Math.max(best, 0.95);
    const st = s.split(" ");
    const inter = st.filter((t) => ht.has(t)).length;
    const union = new Set([...st, ...ht]).size;
    if (inter === st.length && inter > 0) best = Math.max(best, 0.6 + 0.3 * (st.length / ht.size));
    else best = Math.max(best, 0.7 * (inter / union));
  }
  return best;
}

export type Suggestion = { field: string; header: string; score: number; by: "name" | "saved" | "ai" };

/** First-pass mapping from header names: the best-scoring unique pairs above a threshold. */
export function suggestMapping(entity: EntityKey, headers: string[], threshold = 0.6): Suggestion[] {
  const spec = ENTITIES[entity];
  const pairs: Suggestion[] = [];
  spec.fields.forEach((fld, fi) => {
    for (const h of headers) {
      // Earlier synonyms are more specific; earlier fields win ties (e.g. "Driver" → driver name, not driver code).
      const s = score(h, fld.synonyms) - fi * 1e-4;
      if (s >= threshold) pairs.push({ field: fld.key, header: h, score: s, by: "name" });
    }
  });
  pairs.sort((a, b) => b.score - a.score);
  const usedF = new Set<string>(), usedH = new Set<string>();
  const out: Suggestion[] = [];
  for (const p of pairs) {
    if (usedF.has(p.field) || usedH.has(p.header)) continue;
    usedF.add(p.field); usedH.add(p.header);
    out.push(p);
  }
  return out;
}

/** Which entity a file most likely holds, from how well its headers match each entity's fields. */
export function guessEntity(headers: string[]): EntityKey {
  let best: EntityKey = "loads", bestScore = -1;
  for (const key of ENTITY_KEYS) {
    const spec = ENTITIES[key];
    const sug = suggestMapping(key, headers, 0.8);
    const required = spec.fields.filter((x) => x.required).map((x) => x.key);
    const reqHit = required.filter((r) => sug.some((s) => s.field === r)).length;
    const s = sug.length + 3 * reqHit - 3 * (required.length - reqHit);
    if (s > bestScore) { best = key; bestScore = s; }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Row transformation
// ---------------------------------------------------------------------------------------------
/** Detect the day/month order of every mapped date column from the file's values. */
export function detectDateOrders(entity: EntityKey, fields: Record<string, string>, records: Record<string, string>[]): Record<string, DateOrder> {
  const out: Record<string, DateOrder> = {};
  for (const fld of ENTITIES[entity].fields) {
    if (fld.type !== "date" && fld.type !== "datetime") continue;
    const col = fields[fld.key];
    if (!col) continue;
    out[fld.key] = detectDateOrder(records.slice(0, 5000).map((r) => r[col] ?? ""));
  }
  return out;
}

export type RowResult = { values: Values; errors: Issue[]; warnings: Issue[] };

/** Apply a mapping to one raw row: parse each mapped column, then run the entity's row rules. */
export function transformRow(mapping: Mapping, record: Record<string, string>, tz: string): RowResult {
  const spec = ENTITIES[mapping.entity];
  const values: Values = {};
  const errors: Issue[] = [];
  for (const fld of spec.fields) {
    const col = mapping.fields[fld.key];
    const raw = col ? (record[col] ?? "").trim() : "";
    let v: Values[string] = null;
    if (raw !== "") {
      switch (fld.type) {
        case "text": v = raw; break;
        case "state": v = normalizeState(raw); break;
        case "zip": v = normalizeZip(raw); break;
        case "integer":
        case "number": {
          const n = parseNumber(raw);
          if (n === null) v = null;
          else if (Number.isNaN(n)) errors.push({ field: fld.key, message: `${fld.label}: "${raw}" is not a number` });
          else v = fld.type === "integer" ? Math.round(n) : n;
          break;
        }
        case "money": {
          const n = parseMoneyCents(raw);
          if (n !== null && Number.isNaN(n)) errors.push({ field: fld.key, message: `${fld.label}: "${raw}" is not an amount` });
          else v = n;
          break;
        }
        case "datetime": {
          const d = parseDateTime(raw, mapping.dateOrders?.[fld.key] ?? "MDY", tz);
          if (d === "invalid") errors.push({ field: fld.key, message: `${fld.label}: "${raw}" is not a date` });
          else v = d;
          break;
        }
        case "date": {
          const d = parseDateOnly(raw, mapping.dateOrders?.[fld.key] ?? "MDY");
          if (d === "invalid") errors.push({ field: fld.key, message: `${fld.label}: "${raw}" is not a date` });
          else v = d;
          break;
        }
      }
    }
    if (v === null && fld.required && !errors.some((e) => e.field === fld.key)) errors.push({ field: fld.key, message: `${fld.label} is missing` });
    values[fld.key] = v;
  }
  const rules = spec.validate(values);
  return { values, errors: [...errors, ...rules.errors], warnings: rules.warnings };
}

// ---------------------------------------------------------------------------------------------
// Value vocabularies
// ---------------------------------------------------------------------------------------------
export function equipmentType(raw: string | null): string | null {
  if (!raw) return null;
  const s = raw.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (/^(v|dv|van|dry|dry van|53 van|53 dry van|vn|dryvan)$/.test(s) || /\bdry\b|\bvan\b/.test(s)) return "dry_van";
  if (/^(r|rf|rfr|reefer|refer)$/.test(s) || /reefer|refrig|temp/.test(s)) return "reefer";
  if (/^(f|fb|flat|flatbed)$/.test(s) || /flat|step ?deck|conestoga|lowboy|rgn/.test(s)) return "flatbed";
  if (/power only|^po$/.test(s)) return "power_only";
  return s.replace(/ /g, "_") || null;
}

export function loadStatus(raw: string | null): string {
  const s = (raw ?? "").toLowerCase().trim();
  if (!s) return "delivered";
  if (/cancel|void|deleted|tonu/.test(s)) return "cancelled";
  if (/deliver|complete|closed|invoice|billed|paid|settled|empty/.test(s)) return "delivered";
  if (/transit|dispatch|loaded|enroute|en route|at shipper|at consignee|picked/.test(s)) return "in_transit";
  if (/plan|book|cover|assign|open|available|tender|pending/.test(s)) return "planned";
  return "delivered";
}

export function fuelProduct(raw: string | null): string {
  const s = (raw ?? "").toLowerCase().trim();
  if (!s) return "diesel";
  if (/\bdef\b|diesel exhaust/.test(s)) return "def";
  if (/reefer|rfr/.test(s)) return "reefer_fuel";
  if (/ulsd|diesel|dsl|#2|no 2|biodiesel|b\d{1,2}\b|fuel/.test(s)) return "diesel";
  if (/gas|unleaded/.test(s)) return "gasoline";
  return "other";
}

export function expenseCategory(raw: string | null): string {
  const s = (raw ?? "").toLowerCase();
  if (/toll|ez ?pass|prepass|bestpass/.test(s)) return "tolls";
  if (/insur/.test(s)) return "insurance";
  if (/permit|ifta|irp|2290|hvut|registration|license|plate/.test(s)) return "permits";
  if (/truck payment|lease|loan|note payable|equipment payment/.test(s)) return "truck_payment";
  if (/repair|maint|tire|parts|service|shop/.test(s)) return "maintenance";
  if (/fuel|diesel/.test(s)) return "fuel";
  if (/lumper|scale|parking|wash/.test(s)) return "trip";
  if (/office|rent|salar|wage|software|phone|admin|utilit|overhead/.test(s)) return "overhead";
  return "other";
}

export function driverType(raw: string | null): string {
  const s = (raw ?? "").toLowerCase();
  if (/owner|o\/o|\boo\b|1099|contractor/.test(s)) return "owner_operator";
  if (/lease/.test(s)) return "lease";
  return "company";
}

export function truckOwnership(raw: string | null): string | null {
  const s = (raw ?? "").toLowerCase();
  if (!s) return null;
  if (/owner|o\/o|\boo\b/.test(s)) return "owner_operator";
  if (/lease|rent/.test(s)) return "leased";
  return "owned";
}
