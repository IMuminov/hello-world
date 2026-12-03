import { z } from "zod";

/**
 * The editable cost model (PLAN.md section 6, "Cost model").
 *
 * Real per-load costs are rarely recorded, so every cost has a default that is replaced by actual data
 * when it exists: driver pay from the TMS, fuel from fuel-card transactions, maintenance and fixed costs
 * from maintenance records and expenses. Defaults are derived from ATRI's 2026 update (2025 data):
 * $2.336/mile total; ~86,000 miles per truck per year.
 *
 * All money values are cents. "Per mile" values are applied to total (loaded + empty) miles.
 */
export const costModelSchema = z.object({
  /** Driver pay when the load has no driver pay recorded. */
  driverPayCentsPerMile: z.number().min(0).max(500),
  /** Benefits, payroll taxes and other driver costs as a percentage of driver pay (ATRI: benefits ≈ 26% of wages). */
  driverBenefitsPercent: z.number().min(0).max(100),
  /** Fuel used when a truck has no fuel data for the month. */
  defaultMpg: z.number().min(3).max(15),
  defaultDieselCentsPerGallon: z.number().min(100).max(1500),
  /** Plausible MPG range; truck-month values outside it are treated as bad data and replaced by the default. */
  mpgFloor: z.number().min(2).max(10),
  mpgCeiling: z.number().min(5).max(20),
  idleGallonsPerHour: z.number().min(0).max(3),
  maintenanceCentsPerMile: z.number().min(0).max(200),
  tiresCentsPerMile: z.number().min(0).max(100),
  tollsCentsPerMile: z.number().min(0).max(100),
  /** Fixed costs per active truck per calendar day. */
  truckPaymentCentsPerDay: z.number().min(0).max(100_000),
  insuranceCentsPerDay: z.number().min(0).max(100_000),
  permitsCentsPerDay: z.number().min(0).max(100_000),
  overheadCentsPerDay: z.number().min(0).max(100_000),
  /** Truck-days charged to a load are capped, so home time and parked trucks do not land on one load. */
  maxTruckDaysPerLoad: z.number().min(1).max(14),
  /** Detention defaults when the customer has no terms recorded. */
  detentionFreeHours: z.number().min(0).max(24),
  detentionCentsPerHour: z.number().min(0).max(50_000),
  /** Cost of money for slow payers, annual percent. */
  costOfCapitalPercent: z.number().min(0).max(50),
});

export type CostModel = z.infer<typeof costModelSchema>;

const MILES_PER_YEAR = 86_000;
const perDay = (dollarsPerMile: number) => Math.round((dollarsPerMile * MILES_PER_YEAR * 100) / 365);

export const DEFAULT_COST_MODEL: CostModel = {
  driverPayCentsPerMile: 62,
  driverBenefitsPercent: 25,
  defaultMpg: 6.7,
  defaultDieselCentsPerGallon: 385,
  mpgFloor: 4.5,
  mpgCeiling: 10,
  idleGallonsPerHour: 0.8,
  maintenanceCentsPerMile: 21.5,
  tiresCentsPerMile: 5,
  tollsCentsPerMile: 4.3,
  truckPaymentCentsPerDay: perDay(0.404),
  insuranceCentsPerDay: perDay(0.106),
  permitsCentsPerDay: perDay(0.008),
  overheadCentsPerDay: 2200,
  maxTruckDaysPerLoad: 5,
  detentionFreeHours: 2,
  detentionCentsPerHour: 5000,
  costOfCapitalPercent: 10,
};

export const COST_MODEL_FIELDS: { key: keyof CostModel; label: string; unit: "cents_per_mile" | "cents_per_day" | "cents" | "cents_per_hour" | "mpg" | "percent" | "hours" | "days" | "gallons_per_hour" | "cents_per_gallon"; help: string; group: string }[] = [
  { key: "driverPayCentsPerMile", label: "Driver pay per mile (when not recorded)", unit: "cents_per_mile", help: "Used only for loads with no driver pay in your data.", group: "Driver" },
  { key: "driverBenefitsPercent", label: "Benefits and payroll taxes", unit: "percent", help: "Added on top of driver pay.", group: "Driver" },
  { key: "defaultMpg", label: "Default fuel economy", unit: "mpg", help: "Used for trucks with no fuel data in a month.", group: "Fuel" },
  { key: "defaultDieselCentsPerGallon", label: "Default diesel price", unit: "cents_per_gallon", help: "Used when there are no fuel purchases in a month.", group: "Fuel" },
  { key: "idleGallonsPerHour", label: "Fuel burned per idle hour", unit: "gallons_per_hour", help: "Used for idle cost.", group: "Fuel" },
  { key: "maintenanceCentsPerMile", label: "Repair and maintenance per mile", unit: "cents_per_mile", help: "Replaced by your maintenance records when connected.", group: "Equipment" },
  { key: "tiresCentsPerMile", label: "Tires per mile", unit: "cents_per_mile", help: "", group: "Equipment" },
  { key: "tollsCentsPerMile", label: "Tolls per mile", unit: "cents_per_mile", help: "Used when tolls are not recorded on loads.", group: "Equipment" },
  { key: "truckPaymentCentsPerDay", label: "Truck and trailer payments per truck-day", unit: "cents_per_day", help: "", group: "Fixed costs" },
  { key: "insuranceCentsPerDay", label: "Insurance per truck-day", unit: "cents_per_day", help: "", group: "Fixed costs" },
  { key: "permitsCentsPerDay", label: "Permits and licences per truck-day", unit: "cents_per_day", help: "", group: "Fixed costs" },
  { key: "overheadCentsPerDay", label: "Office overhead per truck-day", unit: "cents_per_day", help: "Office staff, rent, software, etc.", group: "Fixed costs" },
  { key: "maxTruckDaysPerLoad", label: "Maximum truck-days charged to one load", unit: "days", help: "Caps fixed cost on a load when the truck sat (home time, shop).", group: "Fixed costs" },
  { key: "detentionFreeHours", label: "Default detention free time", unit: "hours", help: "Used for customers without their own terms.", group: "Detention" },
  { key: "detentionCentsPerHour", label: "Default detention rate", unit: "cents_per_hour", help: "", group: "Detention" },
  { key: "costOfCapitalPercent", label: "Cost of money (annual)", unit: "percent", help: "Used to value slow payment.", group: "Finance" },
];

export type CostModelUnit = (typeof COST_MODEL_FIELDS)[number]["unit"];
const MONEY_UNITS = new Set<CostModelUnit>(["cents_per_mile", "cents_per_day", "cents", "cents_per_hour", "cents_per_gallon"]);

/** How a cost-model value is shown and typed in the form: dollars for money, the plain number otherwise. */
export function toFormValue(unit: CostModelUnit, v: number): string {
  if (!MONEY_UNITS.has(unit)) return String(Math.round(v * 1000) / 1000);
  const d = v / 100;
  return unit === "cents_per_mile" ? d.toFixed(3).replace(/0$/, "") : d.toFixed(2);
}

/** Parse a form value back into the model's unit; null when it is not a number. */
export function fromFormValue(unit: CostModelUnit, s: string): number | null {
  const t = s.replace(/[$,\s]/g, "");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return MONEY_UNITS.has(unit) ? Math.round(n * 100 * 1000) / 1000 : n;
}

export const UNIT_SUFFIX: Record<CostModelUnit, string> = {
  cents_per_mile: "$ / mile", cents_per_day: "$ / truck-day", cents: "$", cents_per_hour: "$ / hour", cents_per_gallon: "$ / gallon",
  mpg: "miles / gallon", percent: "%", hours: "hours", days: "days", gallons_per_hour: "gallons / hour",
};

export function fixedCentsPerDay(m: CostModel) {
  return m.truckPaymentCentsPerDay + m.insuranceCentsPerDay + m.permitsCentsPerDay + m.overheadCentsPerDay;
}

export function parseCostModel(raw: unknown): CostModel {
  const r = costModelSchema.safeParse({ ...DEFAULT_COST_MODEL, ...(raw as object) });
  return r.success ? r.data : DEFAULT_COST_MODEL;
}
