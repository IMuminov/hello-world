/**
 * Synthetic demo carrier (PLAN.md section 14).
 *
 * A seeded, deterministic simulation of a Chicago-based dry van / reefer truckload carrier. Each truck is
 * simulated on its own: wait for a load, deadhead to the pickup, dwell, drive (with hours-of-service rests),
 * dwell, repeat; with home time, fuel stops along the route, idling, maintenance and driver turnover.
 *
 * The output is the canonical data model (what the database holds after a clean import), plus the planted
 * stories the product must find. `npm run demo:generate` also writes source-shaped files (a TMS load export
 * and a fuel-card export) to demo/files/ for the importer (M2).
 *
 * Everything is invented: company, customer, facility and person names, rates and diesel prices.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  FACILITY_KINDS, FUEL_CHAINS, FUEL_TOWNS, NETWORK, NET_BY_CODE, type NetMarket, type Rng,
  clamp, companyNames, dieselPrice, haversineMiles, ll, makeRng, normal, paddOf, personName, pick, roadMiles, waitHours, weighted,
} from "./world";

// ---------------------------------------------------------------------------------------------
// Types (canonical rows; ids are UUIDs so the seed can insert them directly)
// ---------------------------------------------------------------------------------------------
export type DemoTruck = {
  id: string; unitNumber: string; vin: string; make: string; model: string; year: number; tankGallons: number;
  ownership: "owned" | "leased"; dispatcher: string; status: "active" | "inactive";
  /** Simulation parameters (not stored). */
  mpg: number; idleFactor: number;
};
export type DemoDriver = {
  id: string; name: string; driverRef: string; hireDate: string; terminationDate: string | null;
  centsPerMile: number; homeTerminal: string; prefersExpensiveFuel: boolean;
};
export type DemoCustomer = {
  id: string; name: string; customerType: "broker" | "shipper"; mcNumber: string | null;
  paymentTermsDays: number; detentionFreeHours: number; detentionRateCents: number;
  /** Simulation parameters. */
  rateMult: number; weight: number; daysToPayMean: number; homeMarket: string | null;
};
export type DemoFacility = {
  id: string; name: string; address: string; city: string; state: string; zip: string; lat: number; lon: number; marketCode: string;
  dwellMean: number; ownerCustomerId: string | null;
};
export type DemoStop = {
  id: string; seq: number; stopType: "pickup" | "delivery"; facilityId: string;
  apptStart: Date; apptEnd: Date; arrivedAt: Date; departedAt: Date;
};
export type DemoCharge = { id: string; chargeType: "linehaul" | "fsc" | "detention" | "lumper"; amountCents: number };
export type DemoLoad = {
  id: string; reference: string; externalId: string; customerId: string; truckId: string; driverId: string; dispatcher: string;
  equipmentType: "dry_van" | "reefer"; loadedMiles: number | null; emptyMiles: number | null;
  linehaulCents: number; fuelSurchargeCents: number; accessorialCents: number; driverPayCents: number | null;
  pickupAt: Date; deliveryAt: Date;
  originFacilityId: string; destFacilityId: string;
  originCity: string; originState: string; originZip: string; destCity: string; destState: string; destZip: string;
  originMarket: string; destMarket: string;
  stops: DemoStop[]; charges: DemoCharge[];
  /** True for the planted duplicate rows (story 10). */
  isDuplicate?: boolean;
};
export type DemoFuel = {
  id: string; externalId: string; truckId: string | null; truckRef: string; driverId: string | null; driverRef: string;
  txnAt: Date; stopName: string; city: string; state: string; lat: number; lon: number;
  gallons: number; pricePerGallonMilli: number; amountCents: number; cardLast4: string;
};
export type DemoTelematicsDay = { truckId: string; day: string; miles: number; engineHours: number; idleHours: number; fuelUsedGallons: number; odometerStart: number; odometerEnd: number };
export type DemoHosDay = { driverId: string; day: string; drivingHours: number; onDutyHours: number; offDutyHours: number; sleeperHours: number; violations: number };
export type DemoMaintenance = { id: string; truckId: string; serviceDate: string; odometer: number; category: "pm" | "repair" | "tires" | "breakdown"; description: string; partsCents: number; laborCents: number; vendor: string; planned: boolean };
export type DemoInvoice = { id: string; customerId: string; loadId: string; invoiceNumber: string; issuedOn: string; dueOn: string; paidOn: string | null; amountCents: number };
export type DemoSafetyEvent = { id: string; truckId: string; driverId: string; occurredAt: Date; eventType: string; severity: string; lat: number; lon: number };

export type DemoStories = {
  /** 1: high-volume lane that loses money once the empty return is counted. */
  losingLane: { origin: string; dest: string; customerId: string };
  /** 2: destination market where trucks wait about two days for a reload. */
  trapMarket: string;
  /** 3: large broker that pays below average and late. */
  slowBrokerId: string;
  /** 4: twelve trucks with excessive idle. */
  highIdleTruckIds: string[];
  /** 5: truck model with poor MPG and rising maintenance. */
  poorModel: { make: string; model: string; truckIds: string[] };
  /** 6: two facilities with chronic detention that is never billed. */
  detentionFacilityIds: string[];
  /** 7: drivers buying fuel at expensive stops. */
  expensiveFuelDriverIds: string[];
  /** 8: dispatcher whose trucks run high deadhead. */
  highDeadheadDispatcher: string;
  /** 9: month where cost per mile jumps (diesel spike plus a maintenance spike). */
  costSpikeMonth: string;
  /** 10: messy data. */
  messy: { duplicateLoadIds: string[]; missingLoadedMilesIds: string[]; missingEmptyMilesIds: string[]; unmatchedFuelIds: string[]; overTankFuelIds: string[] };
};

export type DemoDataset = {
  org: { name: string; dotNumber: string; mcNumber: string; timeZone: string };
  start: Date; end: Date;
  trucks: DemoTruck[]; drivers: DemoDriver[]; customers: DemoCustomer[]; facilities: DemoFacility[];
  loads: DemoLoad[]; fuel: DemoFuel[]; telematics: DemoTelematicsDay[]; hos: DemoHosDay[];
  maintenance: DemoMaintenance[]; invoices: DemoInvoice[]; safety: DemoSafetyEvent[];
  dieselPrices: { week: string; region: string; priceMilli: number }[];
  stories: DemoStories;
};

export type DemoOptions = {
  seed?: number;
  trucks?: number;
  /** Months of history ending at `end`. */
  months?: number;
  /** Last day of data (inclusive, UTC). */
  end?: string;
};

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------
const HOUR = 3_600_000;
const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const startOfDayUtc = (ms: number) => Math.floor(ms / DAY) * DAY;

function uuidFactory(rng: Rng) {
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(rng() * 16).toString(16)).join("");
  return () => `${hex(8)}-${hex(4)}-4${hex(3)}-${"89ab"[Math.floor(rng() * 4)]}${hex(3)}-${hex(12)}`;
}

/** Monday of the ISO week containing `ms`, as YYYY-MM-DD. */
export function weekStartIso(ms: number) {
  const d = new Date(startOfDayUtc(ms));
  const dow = (d.getUTCDay() + 6) % 7;
  return isoDay(d.getTime() - dow * DAY);
}

const MONTH_RATE = [0.96, 0.97, 1.0, 1.0, 1.03, 1.04, 1.0, 0.99, 1.0, 1.01, 1.03, 1.05];

/** Market rate cycle: recovering from the freight recession through 2026 (PLAN.md 4.4). */
function marketFactor(ms: number) {
  const years = (ms - Date.UTC(2025, 5, 1)) / (365 * DAY);
  return (MONTH_RATE[new Date(ms).getUTCMonth()] ?? 1) * (1 + 0.055 * Math.max(0, years));
}

/** Linehaul $ per loaded mile by length of haul (short hauls pay more per mile). */
const baseRpm = (miles: number) => 1.85 + 1.05 * Math.exp(-miles / 300);

/** National-average-style FSC per loaded mile: (diesel − $1.25) / 6 mpg. */
const fscPerMile = (ms: number) => Math.max(0, (dieselPrice(new Date(ms), "PADD2") - 1.25) / 6);

const DRIVE_MPH = 49;

/**
 * Drive `miles` starting at `startMs` under a simple hours-of-service pattern: up to 11 hours of driving, then a
 * 10-hour rest. Returns the driving intervals and when the truck arrives.
 */
function driveIntervals(startMs: number, miles: number) {
  const out: { start: number; end: number; miles: number; rest: boolean }[] = [];
  let remaining = miles;
  let t = startMs;
  while (remaining > 0.01) {
    const chunk = Math.min(remaining, 11 * DRIVE_MPH);
    const end = t + (chunk / DRIVE_MPH) * HOUR;
    out.push({ start: t, end, miles: chunk, rest: false });
    remaining -= chunk;
    t = end;
    if (remaining > 0.01) {
      out.push({ start: t, end: t + 10 * HOUR, miles: 0, rest: true });
      t += 10 * HOUR;
    }
  }
  return { intervals: out, arrive: t };
}

function nearestFuelTown(lat: number, lon: number) {
  let best = FUEL_TOWNS[0]!;
  let bd = Infinity;
  for (const f of FUEL_TOWNS) {
    const d = (f[2] - lat) ** 2 + (f[3] - lon) ** 2;
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------------------------
export function generateDemo(opts: DemoOptions = {}): DemoDataset {
  const seed = opts.seed ?? 20261201;
  const nTrucks = opts.trucks ?? 150;
  const months = opts.months ?? 18;
  const endDay = opts.end ?? "2026-11-30";
  const end = new Date(`${endDay}T23:59:59Z`);
  const startD = new Date(end);
  startD.setUTCDate(1);
  startD.setUTCMonth(startD.getUTCMonth() - (months - 1));
  const start = new Date(Date.UTC(startD.getUTCFullYear(), startD.getUTCMonth(), 1));
  const START = start.getTime();
  const END = end.getTime();

  const rng = makeRng(seed);
  const uuid = uuidFactory(makeRng(seed ^ 0x5bd1e995));
  const scale = nTrucks / 150;

  // --- Dispatchers ------------------------------------------------------------------------
  const DISPATCHERS = ["Megan Ortiz", "Ruslan Karimov", "Tyler Brooks", "Dana Whitfield", "Victor Lysenko"];
  const highDeadheadDispatcher = "Tyler Brooks";

  // --- Trucks -----------------------------------------------------------------------------
  const MODELS: { make: string; model: string; mpg: number; share: number }[] = [
    { make: "Freightliner", model: "Cascadia", mpg: 7.1, share: 0.34 },
    { make: "Kenworth", model: "T680", mpg: 7.0, share: 0.2 },
    { make: "Volvo", model: "VNL 760", mpg: 7.2, share: 0.18 },
    { make: "Peterbilt", model: "579", mpg: 6.9, share: 0.16 },
    // Story 5: a fictional model bought used in 2019; poor fuel economy and rising repair costs.
    { make: "Harlan", model: "HX-400", mpg: 5.85, share: 0.12 },
  ];
  const poorModel = MODELS[4]!;
  const trucks: DemoTruck[] = [];
  const nPoor = Math.max(2, Math.round(nTrucks * poorModel.share));
  for (let i = 0; i < nTrucks; i++) {
    const m = i < nPoor ? poorModel : weighted(rng, MODELS.slice(0, 4), (x) => x.share);
    const year = m === poorModel ? 2017 + Math.floor(rng() * 2) : 2019 + Math.floor(rng() * 7);
    const ageMpg = (2025 - year) * -0.03;
    trucks.push({
      id: uuid(),
      unitNumber: String(201 + i),
      vin: `1DC${m.make.slice(0, 2).toUpperCase()}${String(year).slice(2)}${String(100000 + Math.floor(rng() * 899999))}${String(i).padStart(3, "0")}`.slice(0, 17),
      make: m.make, model: m.model, year,
      tankGallons: rng() < 0.7 ? 250 : 300,
      ownership: rng() < 0.75 ? "owned" : "leased",
      dispatcher: DISPATCHERS[i % DISPATCHERS.length]!,
      status: "active",
      mpg: clamp(m.mpg + ageMpg + normal(rng, 0, 0.18), 5.2, 8),
      idleFactor: clamp(normal(rng, 1, 0.15), 0.6, 1.4),
    });
  }
  // Shuffle so the poor-model trucks are not all unit 201..; keep unit numbers sequential.
  for (let i = trucks.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = trucks[i]!, b = trucks[j]!;
    [a.unitNumber, b.unitNumber] = [b.unitNumber, a.unitNumber];
    [a.dispatcher, b.dispatcher] = [b.dispatcher, a.dispatcher];
  }
  trucks.sort((a, b) => Number(a.unitNumber) - Number(b.unitNumber));
  // Story 4: twelve trucks (scaled) idle far more than the rest.
  const nIdle = Math.max(2, Math.round(12 * scale));
  const idleCandidates = trucks.filter((t) => t.make !== poorModel.make);
  const highIdleTrucks = idleCandidates.filter((_, i) => i % Math.floor(idleCandidates.length / nIdle) === 3).slice(0, nIdle);
  for (const t of highIdleTrucks) t.idleFactor = clamp(normal(rng, 2.9, 0.25), 2.4, 3.5);
  // About 5% of trucks are parked without a driver for long stretches (with turnover, ~8-10% of truck-days).
  const parkedTrucks = new Set(trucks.filter((_, i) => i % 12 === 7).map((t) => t.id));

  // --- Customers --------------------------------------------------------------------------
  const nBrokers = Math.max(6, Math.round(34 * Math.sqrt(scale)));
  const nShippers = Math.max(5, Math.round(26 * Math.sqrt(scale)));
  const names = companyNames(rng, nBrokers, nShippers);
  const customers: DemoCustomer[] = [];
  const shipperMarkets = ["CHI", "CHI", "CHI", "IND", "MKE", "CMH", "STL", "MEM", "ATL", "DFW", "HOU", "LRD", "BNA", "DET", "MSP", "CVG", "XNA", "CLT", "MKC", "SDF", "IL-X", "OH-X", "GSP", "SAV", "HAR", "WI-X"];
  for (let i = 0; i < nBrokers; i++) {
    customers.push({
      id: uuid(), name: names.brokers[i]!, customerType: "broker", mcNumber: String(600000 + Math.floor(rng() * 399999)),
      paymentTermsDays: rng() < 0.7 ? 30 : 21, detentionFreeHours: 2, detentionRateCents: rng() < 0.5 ? 5000 : 6000,
      rateMult: clamp(normal(rng, 1.0, 0.035), 0.92, 1.08), weight: 0.4 + rng() * 2.2, daysToPayMean: 24 + rng() * 14, homeMarket: null,
    });
  }
  for (let i = 0; i < nShippers; i++) {
    customers.push({
      id: uuid(), name: names.shippers[i]!, customerType: "shipper", mcNumber: null,
      paymentTermsDays: rng() < 0.6 ? 30 : 45, detentionFreeHours: 2, detentionRateCents: 5000,
      rateMult: clamp(normal(rng, 1.03, 0.03), 0.96, 1.1), weight: 0.6 + rng() * 1.6, daysToPayMean: 30 + rng() * 20,
      homeMarket: shipperMarkets[i % shipperMarkets.length]!,
    });
  }
  // Story 3: the largest broker pays below market and late (and is getting later).
  const slowBroker = customers[0]!;
  Object.assign(slowBroker, { rateMult: 0.89, weight: 9, paymentTermsDays: 30, daysToPayMean: 58 });
  // Story 1: a big shipper in Chicago with a contract lane to Denver at a rate that looks fine per loaded mile.
  const denverShipper = customers.find((c) => c.customerType === "shipper" && c.homeMarket === "CHI")!;
  Object.assign(denverShipper, { rateMult: 1.06, weight: 3 });
  const losingLane = { origin: "CHI", dest: "DEN", customerId: denverShipper.id };

  // --- Facilities -------------------------------------------------------------------------
  const facilities: DemoFacility[] = [];
  const facByMarket = new Map<string, DemoFacility[]>();
  const usedFac = new Set<string>();
  const addFacility = (m: NetMarket, owner: DemoCustomer | null, dwellMean: number, label?: string) => {
    let name = label ?? "";
    for (let k = 0; !name || usedFac.has(name); k++) {
      const base = owner ? owner.name.split(" ")[0]! : pick(rng, ["North", "South", "East", "West", "Central", "Gateway", "Lakeside", "Prairie", "Summit", "Harbor", "Union", "Pioneer"]);
      name = `${base} ${pick(rng, FACILITY_KINDS)} ${m.city}${k > 2 ? ` ${k}` : ""}`;
    }
    usedFac.add(name);
    const f: DemoFacility = {
      id: uuid(), name, address: `${100 + Math.floor(rng() * 9800)} ${pick(rng, ["Industrial", "Commerce", "Logistics", "Distribution", "Enterprise", "Gateway"])} ${pick(rng, ["Dr", "Pkwy", "Blvd", "Way", "Rd"])}`,
      city: m.city, state: m.state, zip: m.zip, lat: m.lat + normal(rng, 0, 0.05), lon: m.lon + normal(rng, 0, 0.05), marketCode: m.code,
      dwellMean, ownerCustomerId: owner?.id ?? null,
    };
    facilities.push(f);
    const list = facByMarket.get(m.code) ?? [];
    list.push(f);
    facByMarket.set(m.code, list);
    return f;
  };
  for (const m of NETWORK) {
    const n = Math.max(2, Math.round(m.weight * 1.2));
    for (let i = 0; i < n; i++) addFacility(m, null, clamp(normal(rng, 1.7, 0.4), 0.9, 2.8));
  }
  const shipperFacility = new Map<string, DemoFacility>();
  for (const c of customers) if (c.homeMarket) shipperFacility.set(c.id, addFacility(NET_BY_CODE.get(c.homeMarket)!, c, clamp(normal(rng, 1.6, 0.3), 1, 2.5)));
  // Story 6: two receivers where trucks sit 5-7 hours and detention is never billed.
  const detentionFacilities = [
    addFacility(NET_BY_CODE.get("DFW")!, null, 6.2, "Bluebonnet Grocery Distribution Center Dallas"),
    addFacility(NET_BY_CODE.get("ATL")!, null, 5.6, "Peachtree Consolidated Warehouse McDonough"),
  ];
  const detentionFacIds = new Set(detentionFacilities.map((f) => f.id));

  // --- Drivers ----------------------------------------------------------------------------
  const drivers: DemoDriver[] = [];
  const usedNames = new Set<string>();
  let driverSeq = 1001;
  const expensiveFuelDrivers: DemoDriver[] = [];
  const nExpensive = Math.max(2, Math.round(10 * scale));
  const hireDriver = (hireMs: number): DemoDriver => {
    const d: DemoDriver = {
      id: uuid(), name: personName(rng, usedNames), driverRef: `D${driverSeq++}`,
      hireDate: isoDay(hireMs), terminationDate: null, centsPerMile: Math.round(clamp(normal(rng, 62, 2.5), 56, 68)),
      homeTerminal: "Joliet, IL", prefersExpensiveFuel: false,
    };
    drivers.push(d);
    return d;
  };

  // --- Output collections -----------------------------------------------------------------
  const loads: DemoLoad[] = [];
  const fuel: DemoFuel[] = [];
  const telematics: DemoTelematicsDay[] = [];
  const hosByDriverDay = new Map<string, DemoHosDay>();
  const maintenance: DemoMaintenance[] = [];
  const safety: DemoSafetyEvent[] = [];
  let loadSeq = 410001;
  let fuelSeq = 9000001;

  const nonTrapMarkets = NETWORK;
  const destWeight = (o: NetMarket, d: NetMarket) => {
    if (d.code === o.code) return 0;
    const miles = haversineMiles(ll(o), ll(d)) * 1.17;
    if (miles < 70 || miles > 1350) return 0;
    // Most freight is regional-to-medium haul; Midwest/Southeast/Texas network.
    return d.weight * (1 / (1 + (miles / 520) ** 2)) * d.inRate;
  };

  for (const truck of trucks) {
    const tr = makeRng(seed + Number(truck.unitNumber) * 7919);
    const isPoor = truck.make === poorModel.make;
    const parked = parkedTrucks.has(truck.id);
    const badDispatcher = truck.dispatcher === highDeadheadDispatcher;

    // Per-day accumulators for telematics.
    const days = new Map<number, { miles: number; drive: number; idle: number; fuel: number }>();
    const addSpan = (s: number, e: number, f: (dayMs: number, frac: number) => void) => {
      if (e <= s) return;
      for (let d = startOfDayUtc(s); d < e; d += DAY) {
        const a = Math.max(s, d), b = Math.min(e, d + DAY);
        if (b > a) f(d, (b - a) / (e - s));
      }
    };
    const dayAcc = (d: number) => {
      let x = days.get(d);
      if (!x) { x = { miles: 0, drive: 0, idle: 0, fuel: 0 }; days.set(d, x); }
      return x;
    };

    let driver = hireDriver(START - Math.floor(tr() * 5 * 365) * DAY);
    if (expensiveFuelDrivers.length < nExpensive && !isPoor && Number(truck.unitNumber) % 13 === 5) {
      driver.prefersExpensiveFuel = true;
      expensiveFuelDrivers.push(driver);
    }
    let t = START + tr() * 2 * DAY;
    let loc: NetMarket = NET_BY_CODE.get("CHI")!;
    let tank = truck.tankGallons * (0.5 + tr() * 0.4);
    let odometer = 120_000 + (2025 - truck.year) * 95_000 + tr() * 30_000;
    let nextHome = t + (10 + tr() * 6) * DAY;
    let nextPm = odometer + tr() * 25_000;
    let nextTires = odometer + tr() * 60_000;
    let hasDriver = true;
    // Long parked spell for parked trucks.
    const parkStart = parked ? START + tr() * (END - START) * 0.6 : Infinity;
    const parkEnd = parkStart + (45 + tr() * 90) * DAY;
    let lastSegmentEnd = t;
    let lastTurnoverCheck = t;

    const hosAdd = (driverId: string, s: number, e: number, kind: "drive" | "on" | "sleeper") => {
      addSpan(s, e, (d, frac) => {
        const key = `${driverId}|${d}`;
        let h = hosByDriverDay.get(key);
        if (!h) { h = { driverId, day: isoDay(d), drivingHours: 0, onDutyHours: 0, offDutyHours: 0, sleeperHours: 0, violations: 0 }; hosByDriverDay.set(key, h); }
        const hrs = ((e - s) * frac) / HOUR;
        if (kind === "drive") h.drivingHours += hrs;
        else if (kind === "on") h.onDutyHours += hrs;
        else h.sleeperHours += hrs;
      });
    };

    /** Burn fuel over a driving leg from a to b, buying fuel on the way when the tank runs low. */
    const driveLeg = (from: [number, number], to: [number, number], miles: number, startMs: number, driverRef: DemoDriver) => {
      const { intervals, arrive } = driveIntervals(startMs, miles);
      let done = 0;
      for (const iv of intervals) {
        if (iv.rest) {
          // Sleeper berth rest: the truck idles for climate control.
          const idle = Math.min(10, truck.idleFactor * 0.21 * ((iv.end - iv.start) / HOUR) * clamp(normal(tr, 1, 0.2), 0.4, 1.8));
          const idleFuel = idle * 0.8;
          tank -= idleFuel;
          addSpan(iv.start, iv.end, (d, f) => { const x = dayAcc(d); x.idle += idle * f; x.fuel += idleFuel * f; });
          hosAdd(driverRef.id, iv.start, iv.end, "sleeper");
          continue;
        }
        const season = [0.94, 0.94, 0.97, 1, 1.02, 1.02, 1.01, 1.01, 1.01, 1, 0.98, 0.95][new Date(iv.start).getUTCMonth()]!;
        const mpg = truck.mpg * season * clamp(normal(tr, 1, 0.03), 0.9, 1.1);
        const gallons = iv.miles / mpg;
        // Fuel stop when the tank would fall below 22%.
        if (tank - gallons < truck.tankGallons * 0.22) {
          const f = clamp((tank - truck.tankGallons * 0.3) / gallons, 0, 1);
          const pos = (done + iv.miles * f) / Math.max(1, miles);
          const lat = from[0] + (to[0] - from[0]) * pos, lon = from[1] + (to[1] - from[1]) * pos;
          const town = nearestFuelTown(lat, lon);
          const at = iv.start + (iv.end - iv.start) * f;
          tank -= gallons * f;
          const buy = Math.round((truck.tankGallons - tank - tr() * 15) * 10) / 10;
          const chain = driverRef.prefersExpensiveFuel
            ? weighted(tr, FUEL_CHAINS, (c) => (c.premium > 0.2 ? 4 : 0.6))
            : weighted(tr, FUEL_CHAINS, (c) => (c.premium > 0.2 ? 0.25 : c.premium < 0 ? 3 : 1.5));
          const ppg = dieselPrice(new Date(at), paddOf(town[1])) - 0.42 /* fleet card discount off retail */ + chain.premium + normal(tr, 0, 0.03);
          const ppgMilli = Math.round(ppg * 1000);
          fuel.push({
            id: uuid(), externalId: `FC${fuelSeq++}`, truckId: truck.id, truckRef: truck.unitNumber, driverId: driverRef.id, driverRef: driverRef.driverRef,
            txnAt: new Date(at), stopName: `${chain.name} #${100 + Math.floor(tr() * 800)}`, city: town[0], state: town[1], lat: town[2], lon: town[3],
            gallons: buy, pricePerGallonMilli: ppgMilli, amountCents: Math.round(buy * ppgMilli / 10), cardLast4: String(1000 + Number(truck.unitNumber)).slice(-4),
          });
          tank += buy;
          tank -= gallons * (1 - f);
        } else {
          tank -= gallons;
        }
        done += iv.miles;
        addSpan(iv.start, iv.end, (d, f) => { const x = dayAcc(d); x.miles += iv.miles * f; x.drive += ((iv.end - iv.start) / HOUR) * f; x.fuel += gallons * f; });
        hosAdd(driverRef.id, iv.start, iv.end, "drive");
        // Safety events: about 0.5 per 10,000 miles.
        if (tr() < iv.miles / 20_000) {
          safety.push({
            id: uuid(), truckId: truck.id, driverId: driverRef.id, occurredAt: new Date(iv.start + tr() * (iv.end - iv.start)),
            eventType: pick(tr, ["harsh_brake", "harsh_brake", "speeding", "following_distance", "rolling_stop", "harsh_turn"]),
            severity: tr() < 0.8 ? "low" : tr() < 0.9 ? "medium" : "high", lat: from[0] + (to[0] - from[0]) * (done / Math.max(1, miles)), lon: from[1] + (to[1] - from[1]) * (done / Math.max(1, miles)),
          });
        }
      }
      odometer += miles;
      return arrive;
    };

    /** Engine idling while parked (waiting or at a dock). */
    const sitIdle = (s: number, e: number, rate: number) => {
      const hrs = (e - s) / HOUR;
      const idle = Math.min(hrs, truck.idleFactor * rate * hrs * clamp(normal(tr, 1, 0.25), 0.3, 2));
      const g = idle * 0.8;
      tank -= g;
      addSpan(s, e, (d, f) => { const x = dayAcc(d); x.idle += idle * f; x.fuel += g * f; });
    };

    const maint = (ms: number) => {
      const age = (ms - START) / (365 * DAY);
      if (odometer >= nextPm) {
        maintenance.push({ id: uuid(), truckId: truck.id, serviceDate: isoDay(ms), odometer: Math.round(odometer), category: "pm", description: "Preventive maintenance: oil, filters, inspection", partsCents: Math.round((260 + tr() * 140) * 100), laborCents: Math.round((220 + tr() * 160) * 100), vendor: "Joliet Truck Service", planned: true });
        nextPm += 25_000;
      }
      if (odometer >= nextTires) {
        maintenance.push({ id: uuid(), truckId: truck.id, serviceDate: isoDay(ms), odometer: Math.round(odometer), category: "tires", description: "Drive tires replaced", partsCents: Math.round((2600 + tr() * 900) * 100), laborCents: Math.round((180 + tr() * 80) * 100), vendor: "Midwest Tire Center", planned: true });
        nextTires += 70_000 + tr() * 30_000;
      }
    };
    const repairsForMiles = (miles: number, ms: number) => {
      const age = (ms - START) / (365 * DAY);
      // HX-400: about 2.5× the fleet's repair rate at the start, rising ~60% a year (≈30¢/mi rising to ≈60¢/mi vs ≈20¢).
      const perMile = isPoor ? (1 / 7300) * (1 + 0.6 * age) : 1 / 12_500;
      if (tr() < miles * perMile) {
        const big = tr() < (isPoor ? 0.25 : 0.15);
        const cost = big ? 2500 + tr() * 6500 : 350 + tr() * 1300;
        maintenance.push({
          id: uuid(), truckId: truck.id, serviceDate: isoDay(ms), odometer: Math.round(odometer), category: big ? "breakdown" : "repair",
          description: pick(tr, big ? ["Turbocharger replacement", "EGR cooler failure", "Clutch replacement", "Injector replacement", "Road call and tow"] : ["Air leak repair", "Brake adjustment", "Electrical repair", "Coolant leak", "Lights and wiring", "Sensor replacement"]),
          partsCents: Math.round(cost * 0.6 * 100), laborCents: Math.round(cost * 0.4 * 100), vendor: pick(tr, ["Joliet Truck Service", "Roadside Repair Co.", "Interstate Diesel", "Fleet Fix Mobile"]), planned: false,
        });
      }
    };

    while (t < END) {
      // Driver turnover: ~45% a year (PLAN.md 4.4); the truck sits until a new hire starts.
      const elapsedDays = (t - lastTurnoverCheck) / DAY;
      lastTurnoverCheck = t;
      if (tr() < 1 - Math.exp(-0.45 * elapsedDays / 365)) {
        driver.terminationDate = isoDay(t);
        const gap = (7 + tr() * 24) * DAY;
        t += gap;
        if (t >= END) break;
        driver = hireDriver(t);
        nextHome = t + (10 + tr() * 6) * DAY;
      }
      if (t >= parkStart && t < parkEnd) {
        driver.terminationDate = isoDay(t);
        t = parkEnd;
        if (t >= END) { hasDriver = false; break; }
        driver = hireDriver(t);
        loc = NET_BY_CODE.get("CHI")!;
        nextHome = t + (10 + tr() * 6) * DAY;
        continue;
      }
      // Home time every two weeks or so (34-56 h, engine off).
      if (t >= nextHome) {
        const off = (36 + tr() * 30) * HOUR;
        t += off;
        nextHome = t + (9 + tr() * 5) * DAY;
      }

      // --- Find the next load ---
      const season = MONTH_RATE[new Date(t).getUTCMonth()] ?? 1;
      const pLocal = clamp(loc.pLocal * (badDispatcher ? 0.62 : 1) * (0.9 + (season - 0.96) * 1.5), 0.05, 0.97);
      let origin: NetMarket = loc;
      let emptyMiles: number;
      if (tr() < pLocal) {
        emptyMiles = Math.round(6 + tr() * (badDispatcher ? 70 : 38));
      } else {
        const maxD = badDispatcher ? 480 : 330;
        const options = nonTrapMarkets.filter((m) => m.code !== loc.code && haversineMiles(ll(loc), ll(m)) * 1.17 <= maxD);
        origin = options.length
          ? weighted(tr, options, (m) => m.weight * m.outRate ** 4 / (1 + haversineMiles(ll(loc), ll(m)) / (badDispatcher ? 400 : 120)))
          : NET_BY_CODE.get("CHI")!;
        emptyMiles = roadMiles(ll(loc), ll(origin));
      }
      let wait = waitHours(tr, (loc.waitMean * 1.35) / (0.85 + (season - 0.96) * 2));
      // Fewer loads tender on weekends.
      const dow = new Date(t + wait * HOUR).getUTCDay();
      if ((dow === 0 || dow === 6) && tr() < 0.55) wait += 10 + tr() * 14;
      const waitEnd = t + wait * HOUR;
      if (waitEnd >= END) break;
      sitIdle(t, waitEnd, 0.12);
      hosAdd(driver.id, t, waitEnd, "sleeper");

      // Destination and customer.
      let dest: NetMarket;
      let customer: DemoCustomer;
      if (origin.code === losingLane.origin && tr() < 0.16) {
        dest = NET_BY_CODE.get(losingLane.dest)!;
        customer = denverShipper;
      } else {
        dest = weighted(tr, NETWORK, (d) => destWeight(origin, d) * (d.code === "DEN" ? 0.25 : 1));
        const localShippers = customers.filter((c) => c.homeMarket === origin.code && c !== denverShipper);
        customer = localShippers.length && tr() < 0.45 ? pick(tr, localShippers) : weighted(tr, customers.filter((c) => c.customerType === "broker"), (c) => c.weight);
      }
      const equipmentType = Number(truck.unitNumber) % 6 === 0 ? "reefer" : "dry_van";
      const originFac = customer.homeMarket === origin.code ? shipperFacility.get(customer.id)! : pick(tr, (facByMarket.get(origin.code) ?? []).filter((f) => !f.ownerCustomerId && !detentionFacIds.has(f.id)));
      const destCands = (facByMarket.get(dest.code) ?? []).filter((f) => f.id !== originFac.id);
      const destFac = weighted(tr, destCands, (f) => (detentionFacIds.has(f.id) ? 2.2 : 1));

      // Deadhead to pickup.
      const emptyStart = waitEnd;
      const atPickup = emptyMiles > 0 ? driveLeg(ll(loc), [originFac.lat, originFac.lon], emptyMiles, emptyStart, driver) : emptyStart;
      repairsForMiles(emptyMiles, atPickup);
      // Pickup appointment: usually on time.
      const apptStartP = Math.ceil((atPickup + tr() * 1.5 * HOUR) / HOUR) * HOUR;
      const arrivedP = apptStartP - (0.25 + tr() * 0.75) * HOUR + (tr() < 0.06 ? (2 + tr() * 3) * HOUR : 0);
      const dwellP = (0.6 + waitHours(tr, originFac.dwellMean)) * HOUR;
      const departedP = Math.max(arrivedP, apptStartP - HOUR) + dwellP;
      sitIdle(atPickup, departedP, 0.35);
      hosAdd(driver.id, arrivedP, departedP, "on");

      // Loaded leg.
      const loadedMiles = Math.max(25, Math.round(roadMiles([originFac.lat, originFac.lon], [destFac.lat, destFac.lon]) * clamp(normal(tr, 1, 0.025), 0.95, 1.06)));
      const atDelivery = driveLeg([originFac.lat, originFac.lon], [destFac.lat, destFac.lon], loadedMiles, departedP, driver);
      repairsForMiles(loadedMiles, atDelivery);
      const apptStartD = Math.ceil((atDelivery + tr() * 2 * HOUR) / HOUR) * HOUR;
      const lateD = tr() < 0.07 ? (1.5 + tr() * 4) * HOUR : 0;
      const arrivedD = apptStartD - (0.2 + tr() * 0.8) * HOUR + lateD;
      const dwellD = (detentionFacIds.has(destFac.id) ? waitHours(tr, destFac.dwellMean) + 1.2 : 0.5 + waitHours(tr, destFac.dwellMean)) * HOUR;
      const departedD = Math.max(arrivedD, apptStartD - HOUR) + dwellD;
      sitIdle(atDelivery, departedD, 0.35);
      hosAdd(driver.id, arrivedD, departedD, "on");
      if (departedD >= END) break;

      // Rate.
      const rpm = baseRpm(loadedMiles) * origin.outRate * dest.inRate * marketFactor(departedP) * customer.rateMult * (equipmentType === "reefer" ? 1.12 : 1) * clamp(normal(tr, 1, 0.05), 0.85, 1.15);
      const linehaulCents = Math.round(rpm * loadedMiles * 100 / 500) * 500;
      const fuelSurchargeCents = Math.round(fscPerMile(departedP) * loadedMiles * 100);
      const charges: DemoCharge[] = [
        { id: uuid(), chargeType: "linehaul", amountCents: linehaulCents },
        { id: uuid(), chargeType: "fsc", amountCents: fuelSurchargeCents },
      ];
      // Detention: billed for some ordinary facilities, never at the two story-6 receivers.
      const detHours = Math.max(0, (departedD - arrivedD) / HOUR - customer.detentionFreeHours);
      if (detHours >= 1 && !detentionFacIds.has(destFac.id) && tr() < 0.55) {
        charges.push({ id: uuid(), chargeType: "detention", amountCents: Math.round(Math.floor(detHours * 2) / 2 * customer.detentionRateCents) });
      }
      if (tr() < 0.06) charges.push({ id: uuid(), chargeType: "lumper", amountCents: Math.round((150 + tr() * 200) * 100) });
      const accessorialCents = charges.filter((c) => c.chargeType !== "linehaul" && c.chargeType !== "fsc").reduce((s, c) => s + c.amountCents, 0);

      const ref = String(loadSeq++);
      loads.push({
        id: uuid(), reference: ref, externalId: ref, customerId: customer.id, truckId: truck.id, driverId: driver.id, dispatcher: truck.dispatcher,
        equipmentType, loadedMiles, emptyMiles,
        linehaulCents, fuelSurchargeCents, accessorialCents,
        driverPayCents: Math.round((loadedMiles + emptyMiles) * driver.centsPerMile),
        pickupAt: new Date(arrivedP), deliveryAt: new Date(arrivedD),
        originFacilityId: originFac.id, destFacilityId: destFac.id,
        originCity: originFac.city, originState: originFac.state, originZip: originFac.zip,
        destCity: destFac.city, destState: destFac.state, destZip: destFac.zip,
        originMarket: origin.code, destMarket: dest.code,
        stops: [
          { id: uuid(), seq: 1, stopType: "pickup", facilityId: originFac.id, apptStart: new Date(apptStartP), apptEnd: new Date(apptStartP + 2 * HOUR), arrivedAt: new Date(arrivedP), departedAt: new Date(departedP) },
          { id: uuid(), seq: 2, stopType: "delivery", facilityId: destFac.id, apptStart: new Date(apptStartD), apptEnd: new Date(apptStartD + 2 * HOUR), arrivedAt: new Date(arrivedD), departedAt: new Date(departedD) },
        ],
        charges,
      });
      maint(departedD);
      // Story 9: a cold snap in March 2026 brings a wave of unplanned repairs (DPF, batteries, air systems).
      const march = Date.UTC(2026, 2, 1);
      if (departedD >= march && departedD < march + 31 * DAY && !maintenance.some((m) => m.truckId === truck.id && m.description.startsWith("Cold-weather"))) {
        if (tr() < 0.028) {
          const cost = 2400 + tr() * 4200;
          maintenance.push({ id: uuid(), truckId: truck.id, serviceDate: isoDay(departedD), odometer: Math.round(odometer), category: "breakdown", description: "Cold-weather failure: DPF and aftertreatment repair", partsCents: Math.round(cost * 0.65 * 100), laborCents: Math.round(cost * 0.35 * 100), vendor: "Interstate Diesel", planned: false });
        }
      }
      t = departedD;
      lastSegmentEnd = departedD;
      loc = dest;
    }
    void hasDriver;
    void lastSegmentEnd;

    // Telematics daily rows.
    let odo = 120_000 + (2025 - truck.year) * 95_000;
    for (const [d, x] of [...days.entries()].sort((a, b) => a[0] - b[0])) {
      if (d < START || d > END) continue;
      const engine = x.drive + x.idle;
      if (engine < 0.05 && x.miles < 0.5) continue;
      telematics.push({
        truckId: truck.id, day: isoDay(d), miles: Math.round(x.miles * 10) / 10, engineHours: Math.round(engine * 100) / 100, idleHours: Math.round(x.idle * 100) / 100,
        fuelUsedGallons: Math.round(x.fuel * 10) / 10, odometerStart: Math.round(odo), odometerEnd: Math.round(odo + x.miles),
      });
      odo += x.miles;
    }
  }

  // HOS: fill off-duty as the rest of the day; rare violations.
  const hos = [...hosByDriverDay.values()].filter((h) => h.day >= isoDay(START) && h.day <= isoDay(END));
  const hrng = makeRng(seed + 77);
  for (const h of hos) {
    h.drivingHours = Math.round(Math.min(11.5, h.drivingHours) * 100) / 100;
    h.onDutyHours = Math.round((h.onDutyHours + Math.min(1, h.drivingHours > 0 ? 0.5 : 0)) * 100) / 100;
    h.sleeperHours = Math.round(Math.min(24 - h.drivingHours - h.onDutyHours, h.sleeperHours) * 100) / 100;
    h.offDutyHours = Math.round(Math.max(0, 24 - h.drivingHours - h.onDutyHours - h.sleeperHours) * 100) / 100;
    if (hrng() < 0.004) h.violations = 1;
  }

  // Story 7 bookkeeping and invoices.
  const custById = new Map(customers.map((c) => [c.id, c]));
  const invoices: DemoInvoice[] = [];
  const irng = makeRng(seed + 99);
  for (const l of loads) {
    const c = custById.get(l.customerId)!;
    const issued = l.deliveryAt.getTime() + (1 + Math.floor(irng() * 3)) * DAY;
    if (issued > END) continue;
    const drift = c === slowBroker ? 14 * ((issued - START) / (END - START) - 0.5) : 0;
    const daysToPay = Math.max(7, Math.round(normal(irng, c.daysToPayMean + drift, 6)));
    const paid = issued + daysToPay * DAY;
    invoices.push({
      id: uuid(), customerId: c.id, loadId: l.id, invoiceNumber: `INV-${l.reference}`, issuedOn: isoDay(issued), dueOn: isoDay(issued + c.paymentTermsDays * DAY),
      paidOn: paid <= END ? isoDay(paid) : null, amountCents: l.linehaulCents + l.fuelSurchargeCents + l.accessorialCents,
    });
  }

  // --- Story 10: messy data ---------------------------------------------------------------
  const mrng = makeRng(seed + 1234);
  const loadsSorted = loads.slice().sort((a, b) => a.pickupAt.getTime() - b.pickupAt.getTime());
  const missingLoadedMilesIds: string[] = [];
  const missingEmptyMilesIds: string[] = [];
  const duplicateLoadIds: string[] = [];
  for (const l of loadsSorted) {
    const r = mrng();
    if (r < 0.004) { l.loadedMiles = null; missingLoadedMilesIds.push(l.id); }
    else if (r < 0.014) { l.emptyMiles = null; missingEmptyMilesIds.push(l.id); }
    else if (r > 0.9995 || (r > 0.997 && l.driverPayCents)) {
      if (r > 0.9985) l.driverPayCents = null; // pay not recorded
    }
  }
  // Duplicates: the same load exported twice under a new system id (about 0.1%).
  for (const l of loadsSorted) {
    if (mrng() < 0.001 || (duplicateLoadIds.length === 0 && l === loadsSorted[Math.floor(loadsSorted.length / 2)])) {
      const dup: DemoLoad = {
        ...l, id: uuid(), externalId: `${l.externalId}-R`, isDuplicate: true,
        stops: l.stops.map((s) => ({ ...s, id: uuid() })), charges: l.charges.map((c) => ({ ...c, id: uuid() })),
      };
      loads.push(dup);
      duplicateLoadIds.push(dup.id);
    }
  }
  // Fuel: unit numbers written differently on the card statement (entity resolution fails); a purchase larger than a tank.
  const unmatchedFuelIds: string[] = [];
  const overTankFuelIds: string[] = [];
  const truckById = new Map(trucks.map((t) => [t.id, t]));
  for (const f of fuel) {
    if (mrng() < 0.004) {
      f.truckRef = `TRK${f.truckRef.padStart(4, "0")}`;
      f.truckId = null;
      unmatchedFuelIds.push(f.id);
    }
  }
  for (const f of fuel.filter((_, i) => i % Math.max(1, Math.floor(fuel.length / Math.max(2, Math.round(3 * scale)))) === 11)) {
    const cap = truckById.get(f.truckId ?? "")?.tankGallons ?? 250;
    f.gallons = Math.round((cap + 40 + mrng() * 60) * 10) / 10;
    f.amountCents = Math.round(f.gallons * f.pricePerGallonMilli / 10);
    overTankFuelIds.push(f.id);
  }

  // --- Diesel price reference (synthetic) -------------------------------------------------
  const dieselPrices: { week: string; region: string; priceMilli: number }[] = [];
  for (let w = Date.parse(weekStartIso(START)); w <= END; w += 7 * DAY) {
    for (const region of ["PADD1", "PADD2", "PADD3", "PADD4", "PADD5"]) dieselPrices.push({ week: isoDay(w), region, priceMilli: Math.round(dieselPrice(new Date(w), region) * 1000) });
    dieselPrices.push({ week: isoDay(w), region: "US", priceMilli: Math.round((dieselPrice(new Date(w), "PADD2") + 0.04) * 1000) });
  }

  loads.sort((a, b) => a.pickupAt.getTime() - b.pickupAt.getTime());
  fuel.sort((a, b) => a.txnAt.getTime() - b.txnAt.getTime());

  return {
    org: { name: "Demo Carrier", dotNumber: "0000000", mcNumber: "000000", timeZone: "America/Chicago" },
    start, end,
    trucks, drivers, customers, facilities, loads, fuel, telematics, hos, maintenance, invoices, safety, dieselPrices,
    stories: {
      losingLane,
      trapMarket: "MIA",
      slowBrokerId: slowBroker.id,
      highIdleTruckIds: highIdleTrucks.map((t) => t.id),
      poorModel: { make: poorModel.make, model: poorModel.model, truckIds: trucks.filter((t) => t.make === poorModel.make).map((t) => t.id) },
      detentionFacilityIds: detentionFacilities.map((f) => f.id),
      expensiveFuelDriverIds: expensiveFuelDrivers.map((d) => d.id),
      highDeadheadDispatcher,
      costSpikeMonth: "2026-03",
      messy: { duplicateLoadIds, missingLoadedMilesIds, missingEmptyMilesIds, unmatchedFuelIds, overTankFuelIds },
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Source-shaped files (for the importer, M2)
// ---------------------------------------------------------------------------------------------
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
const usDateTime = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  // Exported in the carrier's local time (Chicago), as TMS reports usually are.
  const local = new Date(d.toLocaleString("en-US", { timeZone: "America/Chicago" }));
  return `${p(local.getMonth() + 1)}/${p(local.getDate())}/${local.getFullYear()} ${p(local.getHours())}:${p(local.getMinutes())}`;
};
const dollars = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2));

export function writeSourceFiles(ds: DemoDataset, dir: string) {
  mkdirSync(dir, { recursive: true });
  const cust = new Map(ds.customers.map((c) => [c.id, c.name]));
  const truck = new Map(ds.trucks.map((t) => [t.id, t.unitNumber]));
  const drv = new Map(ds.drivers.map((d) => [d.id, d]));
  writeFileSync(
    path.join(dir, "tms_load_export.csv"),
    toCsv(
      ["Load #", "Status", "Customer", "Equipment", "Truck", "Driver", "Driver Code", "Dispatcher", "Pickup Date", "Shipper City", "Shipper State", "Shipper Zip", "Delivery Date", "Consignee City", "Consignee State", "Consignee Zip", "Loaded Miles", "Empty Miles", "Line Haul", "Fuel Surcharge", "Accessorials", "Total Rate", "Driver Pay"],
      ds.loads.map((l) => [
        l.reference, "Delivered", cust.get(l.customerId), l.equipmentType === "reefer" ? "Reefer" : "Van", truck.get(l.truckId), drv.get(l.driverId)?.name, drv.get(l.driverId)?.driverRef, l.dispatcher,
        usDateTime(l.pickupAt), l.originCity, l.originState, l.originZip, usDateTime(l.deliveryAt), l.destCity, l.destState, l.destZip,
        l.loadedMiles ?? "", l.emptyMiles ?? "", dollars(l.linehaulCents), dollars(l.fuelSurchargeCents), dollars(l.accessorialCents),
        dollars(l.linehaulCents + l.fuelSurchargeCents + l.accessorialCents), dollars(l.driverPayCents),
      ]),
    ),
  );
  writeFileSync(
    path.join(dir, "fuel_card_export.csv"),
    toCsv(
      ["Transaction Date", "Card #", "Unit", "Driver ID", "Location Name", "City", "State", "Item", "Quantity", "PPU", "Amount"],
      ds.fuel.map((f) => [usDateTime(f.txnAt), `****${f.cardLast4}`, f.truckRef, f.driverRef, f.stopName, f.city, f.state, "ULSD", f.gallons.toFixed(1), (f.pricePerGallonMilli / 1000).toFixed(3), dollars(f.amountCents)]),
    ),
  );
}

export function summarize(ds: DemoDataset) {
  const real = ds.loads.filter((l) => !l.isDuplicate);
  const months = new Map<string, number>();
  for (const l of real) months.set(l.deliveryAt.toISOString().slice(0, 7), (months.get(l.deliveryAt.toISOString().slice(0, 7)) ?? 0) + 1);
  const loaded = real.reduce((s, l) => s + (l.loadedMiles ?? 0), 0);
  const empty = real.reduce((s, l) => s + (l.emptyMiles ?? 0), 0);
  const revenue = real.reduce((s, l) => s + l.linehaulCents + l.fuelSurchargeCents + l.accessorialCents, 0);
  const weeks = (ds.end.getTime() - ds.start.getTime()) / (7 * DAY);
  return {
    trucks: ds.trucks.length, drivers: ds.drivers.length, customers: ds.customers.length, facilities: ds.facilities.length,
    loads: ds.loads.length, loadsPerMonth: Math.round(real.length / months.size), fuel: ds.fuel.length, telematicsDays: ds.telematics.length, hosDays: ds.hos.length,
    maintenance: ds.maintenance.length, invoices: ds.invoices.length, safety: ds.safety.length,
    avgLengthOfHaul: Math.round(loaded / real.length), deadheadPct: +(100 * empty / (loaded + empty)).toFixed(1),
    revenuePerTotalMile: +(revenue / 100 / (loaded + empty)).toFixed(3), milesPerTruckWeek: Math.round((loaded + empty) / ds.trucks.length / weeks),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t0 = Date.now();
  const ds = generateDemo();
  writeSourceFiles(ds, path.join(import.meta.dirname, "files"));
  console.log(summarize(ds));
  console.log(`Wrote demo/files/tms_load_export.csv and demo/files/fuel_card_export.csv in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
