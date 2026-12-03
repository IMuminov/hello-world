/**
 * Static "world" for the demo simulation: freight network, fuel-stop towns, regional diesel prices, names.
 * Everything here is synthetic. Company and facility names are invented.
 */

export type Rng = () => number;

/** Deterministic PRNG (mulberry32). */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <T>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
export function weighted<T>(rng: Rng, items: readonly T[], weight: (t: T) => number): T {
  let total = 0;
  for (const it of items) total += Math.max(0, weight(it));
  let r = rng() * total;
  for (const it of items) {
    r -= Math.max(0, weight(it));
    if (r <= 0) return it;
  }
  return items[items.length - 1]!;
}
export function normal(rng: Rng, mean = 0, sd = 1) {
  const u = Math.max(1e-12, rng());
  const v = rng();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Gamma-ish positive wait with a given mean (sum of exponentials). */
export function waitHours(rng: Rng, mean: number) {
  const k = 3;
  let s = 0;
  for (let i = 0; i < k; i++) s += -Math.log(Math.max(1e-9, rng()));
  return (s / k) * mean;
}

export function haversineMiles(a: [number, number], b: [number, number]) {
  const R = 3958.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLon = toRad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** Road miles from straight-line miles (typical circuity). */
export const roadMiles = (a: [number, number], b: [number, number]) => Math.round(haversineMiles(a, b) * 1.17 + 4);

/**
 * Network markets used by the simulation (codes match src/db/reference.ts).
 * weight: freight volume; outRate/inRate: rate multipliers for loads leaving / entering the market;
 * waitMean: hours a truck typically waits for a reload; pLocal: chance a reload is available in the market.
 * A representative city / ZIP is used for facilities in the market.
 */
export type NetMarket = {
  code: string; city: string; state: string; zip: string; lat: number; lon: number;
  weight: number; outRate: number; inRate: number; waitMean: number; pLocal: number;
};

export const NETWORK: NetMarket[] = [
  { code: "CHI", city: "Joliet", state: "IL", zip: "60431", lat: 41.6, lon: -88.1, weight: 10, outRate: 1.08, inRate: 0.95, waitMean: 7, pLocal: 0.9 },
  { code: "IND", city: "Plainfield", state: "IN", zip: "46168", lat: 39.7, lon: -86.4, weight: 5, outRate: 1.0, inRate: 0.98, waitMean: 9, pLocal: 0.8 },
  { code: "DET", city: "Romulus", state: "MI", zip: "48174", lat: 42.22, lon: -83.37, weight: 4, outRate: 1.0, inRate: 1.0, waitMean: 10, pLocal: 0.75 },
  { code: "CMH", city: "Groveport", state: "OH", zip: "43125", lat: 39.85, lon: -82.88, weight: 5, outRate: 1.02, inRate: 0.98, waitMean: 8, pLocal: 0.8 },
  { code: "CLE", city: "Cleveland", state: "OH", zip: "44135", lat: 41.43, lon: -81.82, weight: 3, outRate: 1.0, inRate: 1.0, waitMean: 10, pLocal: 0.75 },
  { code: "CVG", city: "West Chester", state: "OH", zip: "45069", lat: 39.33, lon: -84.41, weight: 4, outRate: 1.0, inRate: 0.99, waitMean: 9, pLocal: 0.8 },
  { code: "PIT", city: "Pittsburgh", state: "PA", zip: "15275", lat: 40.45, lon: -80.18, weight: 2, outRate: 0.98, inRate: 1.06, waitMean: 12, pLocal: 0.65 },
  { code: "HAR", city: "Carlisle", state: "PA", zip: "17013", lat: 40.2, lon: -77.19, weight: 4, outRate: 1.04, inRate: 1.05, waitMean: 9, pLocal: 0.8 },
  { code: "PHL", city: "Philadelphia", state: "PA", zip: "19153", lat: 39.89, lon: -75.23, weight: 2, outRate: 0.97, inRate: 1.1, waitMean: 13, pLocal: 0.6 },
  { code: "NNJ", city: "Newark", state: "NJ", zip: "07114", lat: 40.71, lon: -74.17, weight: 2, outRate: 0.92, inRate: 1.14, waitMean: 15, pLocal: 0.55 },
  { code: "RIC", city: "Richmond", state: "VA", zip: "23234", lat: 37.47, lon: -77.47, weight: 2, outRate: 0.97, inRate: 1.02, waitMean: 12, pLocal: 0.65 },
  { code: "STL", city: "St. Louis", state: "MO", zip: "63134", lat: 38.74, lon: -90.33, weight: 4, outRate: 1.0, inRate: 0.99, waitMean: 9, pLocal: 0.8 },
  { code: "MKC", city: "Kansas City", state: "MO", zip: "64161", lat: 39.15, lon: -94.47, weight: 4, outRate: 0.99, inRate: 1.0, waitMean: 10, pLocal: 0.75 },
  { code: "MSP", city: "Minneapolis", state: "MN", zip: "55447", lat: 45.0, lon: -93.47, weight: 3, outRate: 1.02, inRate: 1.0, waitMean: 11, pLocal: 0.7 },
  { code: "MKE", city: "Milwaukee", state: "WI", zip: "53154", lat: 42.9, lon: -87.9, weight: 3, outRate: 1.02, inRate: 0.98, waitMean: 9, pLocal: 0.75 },
  { code: "DSM", city: "Des Moines", state: "IA", zip: "50313", lat: 41.64, lon: -93.62, weight: 2, outRate: 0.99, inRate: 1.0, waitMean: 12, pLocal: 0.65 },
  { code: "OMA", city: "Omaha", state: "NE", zip: "68117", lat: 41.2, lon: -96.0, weight: 2, outRate: 0.98, inRate: 1.02, waitMean: 13, pLocal: 0.6 },
  { code: "SDF", city: "Louisville", state: "KY", zip: "40218", lat: 38.19, lon: -85.66, weight: 3, outRate: 1.0, inRate: 0.99, waitMean: 9, pLocal: 0.75 },
  { code: "BNA", city: "Lebanon", state: "TN", zip: "37090", lat: 36.21, lon: -86.29, weight: 4, outRate: 1.0, inRate: 1.0, waitMean: 9, pLocal: 0.8 },
  { code: "MEM", city: "Memphis", state: "TN", zip: "38118", lat: 35.05, lon: -89.94, weight: 4, outRate: 1.02, inRate: 0.98, waitMean: 8, pLocal: 0.8 },
  { code: "TYS", city: "Knoxville", state: "TN", zip: "37921", lat: 35.96, lon: -84.0, weight: 2, outRate: 0.97, inRate: 1.02, waitMean: 12, pLocal: 0.65 },
  { code: "CHA", city: "Chattanooga", state: "TN", zip: "37421", lat: 35.03, lon: -85.15, weight: 2, outRate: 1.0, inRate: 1.0, waitMean: 11, pLocal: 0.7 },
  { code: "ATL", city: "McDonough", state: "GA", zip: "30253", lat: 33.45, lon: -84.15, weight: 6, outRate: 0.96, inRate: 1.06, waitMean: 9, pLocal: 0.8 },
  { code: "SAV", city: "Savannah", state: "GA", zip: "31408", lat: 32.12, lon: -81.17, weight: 3, outRate: 1.02, inRate: 1.0, waitMean: 10, pLocal: 0.75 },
  { code: "CLT", city: "Charlotte", state: "NC", zip: "28214", lat: 35.27, lon: -80.95, weight: 4, outRate: 1.0, inRate: 1.03, waitMean: 9, pLocal: 0.8 },
  { code: "GSO", city: "Greensboro", state: "NC", zip: "27409", lat: 36.07, lon: -79.92, weight: 2, outRate: 0.98, inRate: 1.03, waitMean: 11, pLocal: 0.7 },
  { code: "GSP", city: "Greer", state: "SC", zip: "29651", lat: 34.94, lon: -82.23, weight: 3, outRate: 1.0, inRate: 1.0, waitMean: 10, pLocal: 0.75 },
  { code: "BHM", city: "Birmingham", state: "AL", zip: "35217", lat: 33.6, lon: -86.75, weight: 3, outRate: 0.97, inRate: 1.0, waitMean: 11, pLocal: 0.7 },
  { code: "JAX", city: "Jacksonville", state: "FL", zip: "32219", lat: 30.4, lon: -81.77, weight: 3, outRate: 0.85, inRate: 1.12, waitMean: 15, pLocal: 0.6 },
  { code: "ORL", city: "Orlando", state: "FL", zip: "32824", lat: 28.4, lon: -81.38, weight: 3, outRate: 0.8, inRate: 1.16, waitMean: 18, pLocal: 0.55 },
  { code: "TPA", city: "Plant City", state: "FL", zip: "33566", lat: 28.0, lon: -82.12, weight: 3, outRate: 0.82, inRate: 1.15, waitMean: 16, pLocal: 0.6 },
  // Story 2: trucks that deliver in South Florida wait about two days and usually leave empty.
  { code: "MIA", city: "Medley", state: "FL", zip: "33178", lat: 25.87, lon: -80.33, weight: 3, outRate: 0.72, inRate: 1.24, waitMean: 44, pLocal: 0.22 },
  { code: "DFW", city: "Dallas", state: "TX", zip: "75241", lat: 32.68, lon: -96.78, weight: 6, outRate: 0.95, inRate: 1.04, waitMean: 8, pLocal: 0.85 },
  { code: "HOU", city: "Houston", state: "TX", zip: "77029", lat: 29.77, lon: -95.24, weight: 5, outRate: 0.93, inRate: 1.05, waitMean: 9, pLocal: 0.8 },
  { code: "SAT", city: "San Antonio", state: "TX", zip: "78219", lat: 29.47, lon: -98.39, weight: 2, outRate: 0.9, inRate: 1.05, waitMean: 13, pLocal: 0.6 },
  { code: "LRD", city: "Laredo", state: "TX", zip: "78045", lat: 27.6, lon: -99.48, weight: 3, outRate: 1.04, inRate: 0.92, waitMean: 6, pLocal: 0.85 },
  { code: "OKC", city: "Oklahoma City", state: "OK", zip: "73129", lat: 35.43, lon: -97.48, weight: 2, outRate: 0.95, inRate: 1.0, waitMean: 13, pLocal: 0.6 },
  { code: "LIT", city: "Little Rock", state: "AR", zip: "72206", lat: 34.69, lon: -92.25, weight: 2, outRate: 0.97, inRate: 1.0, waitMean: 12, pLocal: 0.65 },
  { code: "XNA", city: "Lowell", state: "AR", zip: "72745", lat: 36.25, lon: -94.13, weight: 2, outRate: 1.04, inRate: 0.98, waitMean: 9, pLocal: 0.75 },
  { code: "DEN", city: "Denver", state: "CO", zip: "80216", lat: 39.78, lon: -104.95, weight: 2, outRate: 0.82, inRate: 1.12, waitMean: 22, pLocal: 0.45 },
  { code: "IL-X", city: "Bloomington", state: "IL", zip: "61705", lat: 40.48, lon: -88.99, weight: 2, outRate: 1.0, inRate: 1.0, waitMean: 14, pLocal: 0.55 },
  { code: "IN-X", city: "Fort Wayne", state: "IN", zip: "46809", lat: 41.03, lon: -85.18, weight: 2, outRate: 1.0, inRate: 1.0, waitMean: 14, pLocal: 0.55 },
  { code: "OH-X", city: "Toledo", state: "OH", zip: "43607", lat: 41.62, lon: -83.6, weight: 2, outRate: 1.0, inRate: 1.0, waitMean: 13, pLocal: 0.6 },
  { code: "WI-X", city: "Wausau", state: "WI", zip: "54401", lat: 44.96, lon: -89.63, weight: 1, outRate: 1.0, inRate: 1.02, waitMean: 16, pLocal: 0.5 },
  { code: "TN-X", city: "Jackson", state: "TN", zip: "38301", lat: 35.61, lon: -88.81, weight: 1, outRate: 0.98, inRate: 1.0, waitMean: 16, pLocal: 0.5 },
  { code: "GA-X", city: "Macon", state: "GA", zip: "31206", lat: 32.82, lon: -83.67, weight: 1, outRate: 0.96, inRate: 1.0, waitMean: 16, pLocal: 0.5 },
  { code: "TX-X", city: "Waco", state: "TX", zip: "76705", lat: 31.6, lon: -97.12, weight: 1, outRate: 0.9, inRate: 1.02, waitMean: 18, pLocal: 0.45 },
];
export const NET_BY_CODE = new Map(NETWORK.map((m) => [m.code, m]));
export const ll = (m: { lat: number; lon: number }): [number, number] => [m.lat, m.lon];

/** Truck-stop towns along major interstates, used to place fuel purchases. */
export const FUEL_TOWNS: [string, string, number, number][] = [
  ["Gary", "IN", 41.6, -87.35], ["Effingham", "IL", 39.12, -88.54], ["Bloomington", "IL", 40.48, -88.99], ["Rochelle", "IL", 41.92, -89.07],
  ["Indianapolis", "IN", 39.77, -86.16], ["Seymour", "IN", 38.96, -85.89], ["Lebanon", "TN", 36.21, -86.29], ["Nashville", "TN", 36.16, -86.78],
  ["Chattanooga", "TN", 35.05, -85.31], ["Knoxville", "TN", 35.96, -83.92], ["Atlanta", "GA", 33.65, -84.42], ["Tifton", "GA", 31.45, -83.51],
  ["Valdosta", "GA", 30.83, -83.28], ["Lake City", "FL", 30.19, -82.64], ["Ocala", "FL", 29.19, -82.14], ["Wildwood", "FL", 28.86, -82.04],
  ["Fort Pierce", "FL", 27.45, -80.33], ["Jacksonville", "FL", 30.33, -81.66], ["Savannah", "GA", 32.08, -81.09], ["Florence", "SC", 34.2, -79.76],
  ["Charlotte", "NC", 35.23, -80.84], ["Richmond", "VA", 37.54, -77.44], ["Carlisle", "PA", 40.2, -77.19], ["Breezewood", "PA", 39.99, -78.24],
  ["Columbus", "OH", 39.96, -83.0], ["Toledo", "OH", 41.65, -83.54], ["Louisville", "KY", 38.25, -85.76], ["Memphis", "TN", 35.15, -90.05],
  ["West Memphis", "AR", 35.15, -90.18], ["Little Rock", "AR", 34.75, -92.29], ["Texarkana", "TX", 33.43, -94.05], ["Dallas", "TX", 32.78, -96.8],
  ["Waco", "TX", 31.55, -97.15], ["Houston", "TX", 29.76, -95.37], ["San Antonio", "TX", 29.42, -98.49], ["Laredo", "TX", 27.51, -99.51],
  ["Oklahoma City", "OK", 35.47, -97.52], ["Joplin", "MO", 37.08, -94.51], ["St. Louis", "MO", 38.63, -90.2], ["Kansas City", "MO", 39.1, -94.58],
  ["Des Moines", "IA", 41.59, -93.62], ["Omaha", "NE", 41.26, -95.93], ["Minneapolis", "MN", 44.98, -93.27], ["Tomah", "WI", 43.98, -90.5],
  ["Milwaukee", "WI", 43.04, -87.91], ["Birmingham", "AL", 33.52, -86.81], ["Meridian", "MS", 32.36, -88.7], ["Denver", "CO", 39.74, -104.99],
  ["North Platte", "NE", 41.12, -100.77], ["Salina", "KS", 38.84, -97.61], ["Detroit", "MI", 42.33, -83.05], ["Pittsburgh", "PA", 40.44, -80.0],
  ["Newark", "NJ", 40.73, -74.17], ["Harrisburg", "PA", 40.27, -76.88], ["Greensboro", "NC", 36.07, -79.79], ["Greenville", "SC", 34.85, -82.4],
];

/** EIA PADD region by state (used for regional diesel benchmarks). */
export function paddOf(state: string): "PADD1" | "PADD2" | "PADD3" | "PADD4" | "PADD5" {
  if (["IL", "IN", "OH", "MI", "WI", "MN", "IA", "MO", "KS", "NE", "ND", "SD", "OK", "KY", "TN"].includes(state)) return "PADD2";
  if (["TX", "LA", "MS", "AL", "AR", "NM"].includes(state)) return "PADD3";
  if (["CO", "UT", "WY", "MT", "ID"].includes(state)) return "PADD4";
  if (["CA", "OR", "WA", "NV", "AZ", "AK", "HI"].includes(state)) return "PADD5";
  return "PADD1";
}
const PADD_OFFSET: Record<string, number> = { PADD1: 0.12, PADD2: 0, PADD3: -0.14, PADD4: 0.1, PADD5: 0.68 };

/**
 * Synthetic weekly retail diesel price ($/gal) by region. Not real EIA data.
 * Includes a sharp spike in March 2026 (story 9) and a rise through late 2026.
 */
export function dieselPrice(day: Date, padd: string) {
  const t = (day.getTime() - Date.UTC(2025, 5, 1)) / (86_400_000 * 365);
  let p = 3.72 + 0.06 * Math.sin(t * 2 * Math.PI) + Math.max(0, t - 0.9) * 0.55;
  const spikeStart = Date.UTC(2026, 1, 23), spikeEnd = Date.UTC(2026, 3, 6);
  const ms = day.getTime();
  if (ms >= spikeStart && ms < spikeEnd) {
    const x = (ms - spikeStart) / (spikeEnd - spikeStart);
    p += 0.78 * Math.sin(Math.PI * x);
  }
  return Math.round((p + (PADD_OFFSET[padd] ?? 0)) * 1000) / 1000;
}

export const FUEL_CHAINS = [
  { name: "Roadway Fuel Plaza", premium: -0.12 },
  { name: "Crossroads Travel Center", premium: -0.06 },
  { name: "Big Rig Stop", premium: 0.0 },
  { name: "Pinnacle Travel Center", premium: 0.26 },
  { name: "Interstate Express Fuel", premium: 0.32 },
] as const;

const FIRST = ["James", "Maria", "Robert", "Linda", "Michael", "Jose", "David", "Patricia", "William", "Carlos", "Richard", "Angela", "Joseph", "Luis", "Thomas", "Sandra", "Charles", "Dmitri", "Daniel", "Aziz", "Matthew", "Olga", "Anthony", "Rustam", "Mark", "Nodira", "Steven", "Bekzod", "Paul", "Elena", "Andrew", "Jasur", "Kevin", "Tanya", "Brian", "Sergei", "George", "Rosa", "Edward", "Timur", "Ronald", "Kim", "Jason", "Ivan", "Ryan", "Dilshod", "Gary", "Andrei", "Eric", "Farrukh"];
const LAST = ["Smith", "Johnson", "Williams", "Brown", "Jones", "Garcia", "Miller", "Davis", "Rodriguez", "Martinez", "Hernandez", "Lopez", "Wilson", "Anderson", "Thomas", "Taylor", "Moore", "Jackson", "Martin", "Lee", "Petrov", "Karimov", "Thompson", "White", "Harris", "Sanchez", "Clark", "Ramirez", "Lewis", "Robinson", "Walker", "Young", "Allen", "King", "Wright", "Scott", "Torres", "Nguyen", "Hill", "Flores", "Green", "Adams", "Nelson", "Baker", "Hall", "Rivera", "Campbell", "Mitchell", "Yusupov", "Ivanov", "Rakhimov", "Kowalski", "Novak", "Popescu", "Sokolov", "Abdullaev", "Tursunov", "Morozov", "Volkov", "Ortiz"];

export function personName(rng: Rng, used: Set<string>) {
  for (;;) {
    const n = `${pick(rng, FIRST)} ${pick(rng, LAST)}`;
    if (!used.has(n)) { used.add(n); return n; }
  }
}

const CO_A = ["Kestrel", "Bramble", "Larkspur", "Tamarack", "Juniper", "Halcyon", "Marigold", "Quarry", "Thistle", "Wren", "Corbel", "Lantern", "Saffron", "Brightwater", "Fallow", "Ember", "Cobalt", "Driftwood", "Heron", "Ironbark", "Meridian Pine", "Oakhollow", "Pebble Creek", "Riverbend", "Sable", "Tidewater", "Umber", "Vantage Hill", "Willowmere", "Yarrow"];
const CO_BROKER = ["Logistics", "Freight Solutions", "Transport Group", "Brokerage", "Freight Partners", "Shipping Co."];
const CO_SHIPPER = ["Foods", "Paper Products", "Building Supply", "Home Goods", "Beverage Co.", "Plastics", "Packaging", "Appliances", "Farms", "Steel Works"];

export function companyNames(rng: Rng, nBrokers: number, nShippers: number) {
  const used = new Set<string>();
  const one = (suffixes: string[]) => {
    for (;;) {
      const n = `${pick(rng, CO_A)} ${pick(rng, suffixes)}`;
      if (!used.has(n)) { used.add(n); return n; }
    }
  };
  return { brokers: Array.from({ length: nBrokers }, () => one(CO_BROKER)), shippers: Array.from({ length: nShippers }, () => one(CO_SHIPPER)) };
}

export const FACILITY_KINDS = ["Distribution Center", "Warehouse", "Plant", "Cross-Dock", "Cold Storage", "Fulfillment Center", "Yard"];
