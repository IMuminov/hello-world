/**
 * Detectors for the operations modules (PLAN.md section 9, M6): idle, fuel economy, fuel purchase prices and unbilled
 * detention. They need ELD days, fuel purchases and stop times, and return nothing for a carrier that has only
 * imported loads. Each reads through src/metrics/operations.ts, the same functions as the Fuel & Idle and Detention
 * pages, so an insight's figures match its page for the same window.
 */
import { fmtMoney, fmtNum, fmtNum1, fmtPct } from "@/lib/format";
import { getCostModel } from "@/metrics/facts";
import { detention, fuelByModel, fuelIdleByTruck, fuelPurchases, MIN_ELD_DAYS } from "@/metrics/operations";
import { rangeLabel } from "@/metrics/period";
import { pageLink } from "./links";
import { confidenceFor, type Detector, type Finding } from "./types";

const windowText = (r: { from: string; to: string }) => rangeLabel("custom", r);
const cpg = (c: number | null | undefined) => (c == null ? "—" : `$${(c / 100).toFixed(2)}`);
const cents1 = (c: number) => `${c >= 0 ? "" : "−"}${Math.abs(c).toFixed(0)}¢`;
const list = (xs: string[], max = 4) => (xs.length <= max ? xs.join(", ").replace(/, ([^,]*)$/, " and $1") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`);

// ---------------------------------------------------------------------------------------------------------------
// Idle (story 4)
// ---------------------------------------------------------------------------------------------------------------
/** A truck is an idle outlier at 1.4× the fleet's median idle share and at least 8 points above it. */
export const IDLE_RATIO = 1.4;
export const IDLE_MIN_POINTS = 0.08;

const idleOutlier: Detector = {
  key: "idle_outlier",
  label: "Idle outlier",
  category: "fuel",
  description: `Trucks with at least ${MIN_ELD_DAYS} ELD days in 90 days whose idle share of engine hours is ${IDLE_RATIO}× the fleet median and at least ${IDLE_MIN_POINTS * 100} points above it. Needs ELD data.`,
  minImpactCents: 30_000,
  async run(ctx) {
    const { tx, orgId, window, monthly } = ctx;
    const model = await getCostModel(tx, orgId);
    const { trucks, fleet } = await fuelIdleByTruck(tx, window, model);
    const med = fleet.medianIdlePct;
    if (med == null) return [];
    const hits = trucks
      .filter((t) => t.eldDays >= MIN_ELD_DAYS && t.idlePct != null && t.idlePct >= med * IDLE_RATIO && t.idlePct - med >= IDLE_MIN_POINTS)
      .sort((a, b) => b.excessIdleCents - a.excessIdleCents);
    if (!hits.length) return [];
    const excess = hits.reduce((s, t) => s + t.excessIdleCents, 0);
    const hours = hits.reduce((s, t) => s + t.excessIdleHours, 0);
    const idle = hits.reduce((s, t) => s + t.idleHours, 0), engine = hits.reduce((s, t) => s + t.engineHours, 0);
    const one = hits.length === 1 ? hits[0]! : null;
    const units = hits.map((t) => t.unit);
    return [{
      detector: "idle_outlier", key: "trucks", category: "fuel",
      entityType: one ? "truck" : "fleet", entityId: one ? one.truckId : "idle", entityLabel: one ? `Truck ${one.unit}` : `${hits.length} trucks`,
      title: one
        ? `Truck ${one.unit} idles ${fmtPct(one.idlePct, 0)} of engine time against ${fmtPct(med, 0)} for the fleet`
        : `${hits.length} trucks idle ${fmtPct(idle / engine, 0)} of engine time against ${fmtPct(med, 0)} for the fleet`,
      summary: `${one ? `Truck ${one.unit}` : `Trucks ${list(units)}`} ran ${fmtNum(hours)} more idle hours than the fleet's median idle share would give, burning about ${fmtNum(hours * model.idleGallonsPerHour)} gallons for nothing in ${windowText(window)}.`,
      action: `Set or shorten the engine idle-shutdown timer on ${one ? "this truck" : "these trucks"}, check that APUs or bunk heaters work, and coach the drivers${one?.driver ? ` (${one.driver})` : ""} on idling during rests and at docks.`,
      evidence: {
        facts: [
          { label: "Idle share of engine hours", value: fmtPct(idle / engine), compare: `fleet median ${fmtPct(med)}` },
          { label: "Excess idle hours", value: fmtNum(hours) },
          ...hits.slice(0, 8).map((t) => ({ label: `Truck ${t.unit}${t.driver ? ` (${t.driver})` : ""}`, value: `${fmtPct(t.idlePct, 0)} idle`, compare: `${fmtMoney(monthly(t.excessIdleCents))} a month` })),
        ],
        basis: `(Idle hours − the fleet's median idle share × engine hours) × ${model.idleGallonsPerHour} gallons an hour × the price each truck paid for diesel, ${windowText(window)}, per month.`,
        window,
        links: [{ label: "Fuel & Idle", path: pageLink("/operations/fuel", window, { tab: "idle" }) }, ...(one ? [{ label: "Truck detail", path: pageLink(`/profitability/trucks/${one.truckId}`, window) }] : [])],
        raw: { trucks: hits.length, excess_idle_hours: hours, excess_idle_cents: excess, fleet_median_idle_pct: med, gallons_per_hour: model.idleGallonsPerHour },
      },
      monthlyImpactCents: Math.round(monthly(excess)),
      confidence: hits.every((t) => t.eldDays >= 45) ? "high" : "medium",
      // The burn rate per idle hour is a cost-model setting.
      usesEstimatedCosts: true,
    } satisfies Finding];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Fuel economy (story 5): a model below the rest of the fleet; single trucks below their own model
// ---------------------------------------------------------------------------------------------------------------
export const MODEL_MPG_RATIO = 0.92;
export const TRUCK_MPG_RATIO = 0.88;

const mpgOutlier: Detector = {
  key: "mpg_outlier",
  label: "MPG outlier",
  category: "fuel",
  description: `Truck models (at least 2 trucks, 10,000 ELD miles in 90 days) below ${MODEL_MPG_RATIO * 100}% of the rest of the fleet's MPG, and single trucks below ${TRUCK_MPG_RATIO * 100}% of the same model's driving MPG (idle fuel excluded). Needs ELD fuel data.`,
  minImpactCents: 30_000,
  async run(ctx) {
    const { tx, orgId, window, monthly } = ctx;
    const model = await getCostModel(tx, orgId);
    const [models, { trucks }] = await Promise.all([fuelByModel(tx, window, model), fuelIdleByTruck(tx, window, model)]);
    const out: Finding[] = [];
    const flaggedModels = new Set<string>();
    for (const m of models) {
      if (m.trucks < 2 || m.miles < 10_000 || m.mpg == null || m.restMpg == null || m.mpg > m.restMpg * MODEL_MPG_RATIO) continue;
      flaggedModels.add(m.label);
      const maintHigh = m.maintPerMile != null && m.restMaintPerMile != null && m.maintPerMile > m.restMaintPerMile * 1.3;
      const rising = m.maintPerMileEarly != null && m.maintPerMileLate != null && m.maintPerMileLate > m.maintPerMileEarly * 1.25;
      const maintMonthly = maintHigh ? monthly((m.maintPerMile! - m.restMaintPerMile!) * m.miles) : 0;
      out.push({
        detector: "mpg_outlier", key: `model:${m.label}`, category: "fuel",
        entityType: "model", entityId: m.label, entityLabel: m.label,
        title: `${m.label} trucks get ${fmtNum1(m.mpg)} MPG against ${fmtNum1(m.restMpg)} for the rest of the fleet`,
        summary: `Your ${m.trucks} ${m.label} trucks${m.avgYear ? ` (average model year ${Math.round(m.avgYear)})` : ""} burned ${fmtNum(m.extraGallons)} more gallons than the same ${fmtNum(m.miles)} miles would take at the rest of the fleet's fuel economy.${maintHigh ? ` They also cost ${cpg(m.maintPerMile)} a mile in repairs against ${cpg(m.restMaintPerMile)} for the other trucks${rising ? `, rising from ${cpg(m.maintPerMileEarly)} to ${cpg(m.maintPerMileLate)} within the period` : ""}.` : ""}`,
        action: maintHigh
          ? `Put the ${m.label} trucks first in line for replacement: the extra fuel and repairs come to about ${fmtMoney(monthly(m.extraFuelCents) + maintMonthly)} a month. Until then, run them on shorter, flatter lanes.`
          : `Check the ${m.label} trucks' engine settings (speed limiter, idle), tires and aerodynamics; if economy cannot be recovered, plan their replacement.`,
        evidence: {
          facts: [
            { label: "Fuel economy", value: `${fmtNum1(m.mpg)} MPG`, compare: `rest of fleet ${fmtNum1(m.restMpg)} MPG` },
            { label: "Trucks", value: fmtNum(m.trucks) },
            { label: "Extra gallons", value: fmtNum(m.extraGallons) },
            { label: "Repairs per mile", value: cpg(m.maintPerMile), compare: `rest of fleet ${cpg(m.restMaintPerMile)}` },
            ...(m.maintPerMileEarly != null && m.maintPerMileLate != null ? [{ label: "Repairs per mile, first and second half", value: `${cpg(m.maintPerMileEarly)} → ${cpg(m.maintPerMileLate)}` }] : []),
          ],
          basis: `(Gallons used − miles ÷ the rest of the fleet's MPG) × the fleet's diesel price, ${windowText(window)}, per month. Repair costs are shown, not counted in the figure.`,
          window,
          links: [{ label: "Fuel & Idle by model", path: pageLink("/operations/fuel", window, { tab: "mpg" }) }],
          raw: { mpg: m.mpg, rest_mpg: m.restMpg, extra_gallons: m.extraGallons, extra_fuel_cents: m.extraFuelCents, maint_per_mile: m.maintPerMile, rest_maint_per_mile: m.restMaintPerMile, trucks: m.trucks },
        },
        monthlyImpactCents: Math.round(monthly(m.extraFuelCents)),
        confidence: m.trucks >= 4 && m.miles >= 50_000 ? "high" : "medium",
        usesEstimatedCosts: false,
      });
    }
    const truckHits: Finding[] = [];
    for (const t of trucks) {
      if (t.eldDays < MIN_ELD_DAYS || t.miles < 5_000 || t.drivingMpg == null || t.peerMpg == null) continue;
      if (flaggedModels.has(`${t.make ?? ""} ${t.model ?? ""}`.trim())) continue;
      if (t.drivingMpg > t.peerMpg * TRUCK_MPG_RATIO) continue;
      const extraGal = t.miles / t.drivingMpg - t.miles / t.peerMpg;
      truckHits.push({
        detector: "mpg_outlier", key: `truck:${t.truckId}`, category: "fuel",
        entityType: "truck", entityId: t.truckId, entityLabel: `Truck ${t.unit}`,
        title: `Truck ${t.unit} gets ${fmtNum1(t.drivingMpg)} MPG against ${fmtNum1(t.peerMpg)} for other ${t.make ?? ""} ${t.model ?? ""} trucks`.replace(/\s+/g, " "),
        summary: `Leaving idle fuel out, truck ${t.unit} used ${fmtNum(extraGal)} more gallons over ${fmtNum(t.miles)} miles than the same model's typical economy would give.`,
        action: `Inspect truck ${t.unit}: injectors, turbo, tire pressure and alignment, and the speed setting${t.driver ? `; compare ${t.driver}'s driving with other drivers on the same model` : ""}.`,
        evidence: {
          facts: [
            { label: "Driving MPG", value: fmtNum1(t.drivingMpg), compare: `same model ${fmtNum1(t.peerMpg)}` },
            { label: "Miles", value: fmtNum(t.miles) },
            { label: "Extra gallons", value: fmtNum(extraGal) },
          ],
          basis: `(Miles ÷ this truck's driving MPG − miles ÷ the model's median) × the price it paid, ${windowText(window)}, per month.`,
          window,
          links: [{ label: "Truck detail", path: pageLink(`/profitability/trucks/${t.truckId}`, window) }, { label: "Fuel & Idle", path: pageLink("/operations/fuel", window, { tab: "mpg" }) }],
          raw: { driving_mpg: t.drivingMpg, peer_mpg: t.peerMpg, extra_gallons: extraGal },
        },
        monthlyImpactCents: Math.round(monthly(extraGal * t.ppg)),
        confidence: confidenceFor(t.eldDays, { min: 20, good: 60 }),
        usesEstimatedCosts: false,
      });
    }
    truckHits.sort((a, b) => b.monthlyImpactCents! - a.monthlyImpactCents!);
    return [...out, ...truckHits.slice(0, 5)];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Fuel purchase prices (story 7)
// ---------------------------------------------------------------------------------------------------------------
export const FUEL_PREMIUM_CENTS = 15;
export const FUEL_MIN_PURCHASES = 10;

const fuelOverpayment: Detector = {
  key: "fuel_overpayment",
  label: "Fuel overpayment",
  category: "fuel",
  description: `Drivers with at least ${FUEL_MIN_PURCHASES} diesel purchases in 90 days paying on average ${FUEL_PREMIUM_CENTS}¢ a gallon or more above the fleet's median price in the same week and region.`,
  minImpactCents: 20_000,
  async run(ctx) {
    const { tx, window, monthly } = ctx;
    const fp = await fuelPurchases(tx, window);
    const hits = fp.drivers.filter((d) => d.purchases >= FUEL_MIN_PURCHASES && d.vsBenchmark != null && d.vsBenchmark >= FUEL_PREMIUM_CENTS && d.overpaidCents > 0);
    if (!hits.length) return [];
    const over = hits.reduce((s, d) => s + d.overpaidCents, 0);
    const gallons = hits.reduce((s, d) => s + d.gallons, 0);
    const pricey = fp.stops.filter((s) => (s.vsBenchmark ?? 0) >= FUEL_PREMIUM_CENTS && s.purchases >= 5).map((s) => s.chain);
    const one = hits.length === 1 ? hits[0]! : null;
    return [{
      detector: "fuel_overpayment", key: "drivers", category: "fuel",
      entityType: one ? "driver" : "fleet", entityId: one ? one.driverId : "fuel", entityLabel: one ? one.name : `${hits.length} drivers`,
      title: one
        ? `${one.name} pays ${cents1(one.vsBenchmark!)} a gallon more than the fleet for diesel`
        : `${hits.length} drivers pay about ${cents1(over / gallons)} a gallon more than the fleet for diesel`,
      summary: `${one ? one.name : list(hits.map((d) => d.name))} bought ${fmtNum(gallons)} gallons in ${windowText(window)} at prices above what the rest of the fleet paid the same week in the same region${pricey.length ? `, mostly at ${list(pricey, 3)}` : ""}.`,
      action: `Send ${one ? "this driver" : "these drivers"} a fuel-stop plan for their usual routes with the fleet's discounted chains, and consider limiting the fuel card to preferred networks.`,
      evidence: {
        facts: [
          { label: "Above the fleet's price, per gallon", value: cents1(over / gallons), compare: `fleet ${cents1(fp.totals.overpaidCents / Math.max(1, fp.totals.gallons))}` },
          { label: "Gallons bought", value: fmtNum(gallons) },
          ...hits.slice(0, 8).map((d) => ({ label: d.name, value: `${cents1(d.vsBenchmark!)}/gal over ${d.purchases} purchases`, compare: `${fmtPct(d.premiumShare, 0)} of gallons at premium stops` })),
        ],
        basis: `(Price paid − the fleet's median price that week in the same EIA region) × gallons, for these drivers, ${windowText(window)}, per month.`,
        window,
        links: [{ label: "Fuel purchases", path: pageLink("/operations/fuel", window, { tab: "purchases" }) }],
        raw: { drivers: hits.length, overpaid_cents: over, gallons, premium_cents: FUEL_PREMIUM_CENTS },
      },
      monthlyImpactCents: Math.round(monthly(over)),
      confidence: hits.every((d) => d.purchases >= 20) ? "high" : "medium",
      usesEstimatedCosts: false,
    } satisfies Finding];
  },
};

// ---------------------------------------------------------------------------------------------------------------
// Unbilled detention (story 6)
// ---------------------------------------------------------------------------------------------------------------
export const DETENTION_MIN_STOPS = 8;
export const DETENTION_HOURS_PER_STOP = 1.5;
export const DETENTION_MAX_BILLED_SHARE = 0.25;

const unbilledDetention: Detector = {
  key: "unbilled_detention",
  label: "Unbilled detention",
  category: "detention",
  description: `Facilities with at least ${DETENTION_MIN_STOPS} timed stops in 90 days where trucks average ${DETENTION_HOURS_PER_STOP} hours or more beyond free time and under ${DETENTION_MAX_BILLED_SHARE * 100}% of the detention earned was billed. Needs stop arrival and departure times.`,
  minImpactCents: 30_000,
  async run(ctx) {
    const { tx, orgId, window, monthly } = ctx;
    const model = await getCostModel(tx, orgId);
    const d = await detention(tx, window, model, "facility");
    const out: Finding[] = [];
    for (const f of d.rows) {
      if (!f.id || f.stops < DETENTION_MIN_STOPS) continue;
      const perStop = f.detentionHours / f.stops;
      if (perStop < DETENTION_HOURS_PER_STOP || (f.billedShare ?? 0) >= DETENTION_MAX_BILLED_SHARE || f.unbilledCents <= 0) continue;
      out.push({
        detector: "unbilled_detention", key: f.id, category: "detention",
        entityType: "facility", entityId: f.id, entityLabel: f.name,
        title: `Trucks wait ${fmtNum1(f.avgDwell)} hours at ${f.name} and detention is ${f.billedCents > 0 ? "rarely" : "never"} billed`,
        summary: `On ${fmtNum(f.stops)} stops at ${f.name}${f.sub ? ` (${f.sub})` : ""}, trucks spent ${fmtNum(f.detentionHours)} hours beyond free time, worth ${fmtMoney(f.earnedCents)} at your customers' detention rates. ${f.billedCents > 0 ? `Only ${fmtMoney(f.billedCents)} was billed.` : "None of it was billed."}`,
        action: `Bill detention for stops at ${f.name}: have drivers record arrival and departure (or use ELD geofence times), send claims to ${f.related.length ? list(f.related, 3) : "the customers"} within their claim window, and ask for earlier appointments or a higher rate on these loads.`,
        evidence: {
          facts: [
            { label: "Average time on site", value: `${fmtNum1(f.avgDwell)} h`, compare: `all facilities ${fmtNum1(d.totals.avgDwell)} h` },
            { label: "Detention hours", value: fmtNum1(f.detentionHours), compare: `${fmtNum(f.detentionStops)} of ${fmtNum(f.stops)} stops` },
            { label: "Detention earned", value: fmtMoney(f.earnedCents) },
            { label: "Detention billed", value: fmtMoney(f.billedCents), compare: fmtPct(f.billedShare ?? 0, 0) },
          ],
          basis: `(Hours on site beyond the customer's free time × its detention rate) − detention billed on those loads, ${windowText(window)}, per month.`,
          window, loads: f.stops,
          links: [{ label: "Detention by facility", path: pageLink("/operations/detention", window) }],
          raw: { stops: f.stops, detention_hours: f.detentionHours, earned_cents: f.earnedCents, billed_cents: f.billedCents, unbilled_cents: f.unbilledCents },
        },
        monthlyImpactCents: Math.round(monthly(f.unbilledCents)),
        confidence: confidenceFor(f.stops, { min: 8, good: 20 }),
        // Customer detention terms fall back to the cost-model defaults when not recorded.
        usesEstimatedCosts: false,
      });
    }
    return out;
  },
};

export const OPERATIONS_DETECTORS: Detector[] = [idleOutlier, mpgOutlier, fuelOverpayment, unbilledDetention];
