/**
 * Reference data shipped with the app: freight market areas and the integration catalogue.
 *
 * Markets (PLAN.md 5.4): v1 is ~110 areas — major freight metros, each defined by 3-digit ZIP prefixes,
 * plus a "rest of state" market for every state. Refine with real freight-market boundaries later.
 */
import { sql } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { markets, providers } from "./schema";

type Region = "Midwest" | "Northeast" | "Southeast" | "South Central" | "Mountain" | "West";

/** State → [ZIP3 ranges], region, and a representative point for the "rest of state" market. */
const STATES: Record<string, { name: string; ranges: [number, number][]; region: Region; rest: [number, number] }> = {
  AL: { name: "Alabama", ranges: [[350, 369]], region: "Southeast", rest: [32.37, -86.3] },
  AK: { name: "Alaska", ranges: [[995, 999]], region: "West", rest: [61.22, -149.9] },
  AZ: { name: "Arizona", ranges: [[850, 865]], region: "West", rest: [35.2, -111.65] },
  AR: { name: "Arkansas", ranges: [[716, 729]], region: "South Central", rest: [35.84, -90.7] },
  CA: { name: "California", ranges: [[900, 961]], region: "West", rest: [40.59, -122.39] },
  CO: { name: "Colorado", ranges: [[800, 816]], region: "Mountain", rest: [38.83, -104.82] },
  CT: { name: "Connecticut", ranges: [[60, 69]], region: "Northeast", rest: [41.31, -72.92] },
  DE: { name: "Delaware", ranges: [[197, 199]], region: "Northeast", rest: [39.16, -75.52] },
  DC: { name: "District of Columbia", ranges: [[200, 200], [202, 205]], region: "Northeast", rest: [38.9, -77.04] },
  FL: { name: "Florida", ranges: [[320, 349]], region: "Southeast", rest: [30.44, -84.28] },
  GA: { name: "Georgia", ranges: [[300, 319], [398, 399]], region: "Southeast", rest: [32.84, -83.63] },
  HI: { name: "Hawaii", ranges: [[967, 968]], region: "West", rest: [21.31, -157.86] },
  ID: { name: "Idaho", ranges: [[832, 838]], region: "Mountain", rest: [42.87, -112.45] },
  IL: { name: "Illinois", ranges: [[600, 629]], region: "Midwest", rest: [40.69, -89.59] },
  IN: { name: "Indiana", ranges: [[460, 479]], region: "Midwest", rest: [41.08, -85.14] },
  IA: { name: "Iowa", ranges: [[500, 528]], region: "Midwest", rest: [42.49, -92.34] },
  KS: { name: "Kansas", ranges: [[660, 679]], region: "Midwest", rest: [37.69, -97.34] },
  KY: { name: "Kentucky", ranges: [[400, 427]], region: "Southeast", rest: [38.04, -84.5] },
  LA: { name: "Louisiana", ranges: [[700, 714]], region: "South Central", rest: [30.22, -92.02] },
  ME: { name: "Maine", ranges: [[39, 49]], region: "Northeast", rest: [43.66, -70.26] },
  MD: { name: "Maryland", ranges: [[206, 219]], region: "Northeast", rest: [39.64, -77.72] },
  MA: { name: "Massachusetts", ranges: [[10, 27], [55, 55]], region: "Northeast", rest: [42.1, -72.59] },
  MI: { name: "Michigan", ranges: [[480, 499]], region: "Midwest", rest: [43.6, -84.25] },
  MN: { name: "Minnesota", ranges: [[550, 567]], region: "Midwest", rest: [46.79, -92.1] },
  MS: { name: "Mississippi", ranges: [[386, 397]], region: "Southeast", rest: [34.26, -88.7] },
  MO: { name: "Missouri", ranges: [[630, 658]], region: "Midwest", rest: [38.58, -92.17] },
  MT: { name: "Montana", ranges: [[590, 599]], region: "Mountain", rest: [45.78, -108.5] },
  NE: { name: "Nebraska", ranges: [[680, 693]], region: "Midwest", rest: [40.81, -96.7] },
  NV: { name: "Nevada", ranges: [[889, 898]], region: "West", rest: [40.83, -115.76] },
  NH: { name: "New Hampshire", ranges: [[30, 38]], region: "Northeast", rest: [42.99, -71.46] },
  NJ: { name: "New Jersey", ranges: [[70, 89]], region: "Northeast", rest: [39.83, -75.0] },
  NM: { name: "New Mexico", ranges: [[870, 884]], region: "Mountain", rest: [32.31, -106.78] },
  NY: { name: "New York", ranges: [[5, 5], [100, 149]], region: "Northeast", rest: [43.05, -76.15] },
  NC: { name: "North Carolina", ranges: [[270, 289]], region: "Southeast", rest: [35.61, -77.37] },
  ND: { name: "North Dakota", ranges: [[580, 588]], region: "Midwest", rest: [46.88, -96.79] },
  OH: { name: "Ohio", ranges: [[430, 459]], region: "Midwest", rest: [41.65, -83.54] },
  OK: { name: "Oklahoma", ranges: [[730, 749]], region: "South Central", rest: [34.6, -98.39] },
  OR: { name: "Oregon", ranges: [[970, 979]], region: "West", rest: [44.05, -123.09] },
  PA: { name: "Pennsylvania", ranges: [[150, 196]], region: "Northeast", rest: [41.41, -75.66] },
  RI: { name: "Rhode Island", ranges: [[28, 29]], region: "Northeast", rest: [41.82, -71.41] },
  SC: { name: "South Carolina", ranges: [[290, 299]], region: "Southeast", rest: [34.0, -81.03] },
  SD: { name: "South Dakota", ranges: [[570, 577]], region: "Midwest", rest: [43.54, -96.73] },
  TN: { name: "Tennessee", ranges: [[370, 385]], region: "Southeast", rest: [35.61, -88.81] },
  TX: { name: "Texas", ranges: [[750, 799], [885, 885]], region: "South Central", rest: [31.55, -97.15] },
  UT: { name: "Utah", ranges: [[840, 847]], region: "Mountain", rest: [41.22, -111.97] },
  VT: { name: "Vermont", ranges: [[50, 59]], region: "Northeast", rest: [44.48, -73.21] },
  VA: { name: "Virginia", ranges: [[201, 201], [220, 246]], region: "Southeast", rest: [37.27, -79.94] },
  WA: { name: "Washington", ranges: [[980, 994]], region: "West", rest: [46.6, -120.51] },
  WV: { name: "West Virginia", ranges: [[247, 268]], region: "Southeast", rest: [38.35, -81.63] },
  WI: { name: "Wisconsin", ranges: [[530, 549]], region: "Midwest", rest: [44.96, -89.63] },
  WY: { name: "Wyoming", ranges: [[820, 831]], region: "Mountain", rest: [41.14, -104.82] },
};

/** Metro markets: [code, name, state, lat, lon, zip3 list]. A ZIP3 may only appear once. */
const METROS: [string, string, string, number, number, number[]][] = [
  ["CHI", "Chicago, IL", "IL", 41.88, -87.63, [600, 601, 602, 603, 604, 605, 606, 607, 608]],
  ["IND", "Indianapolis, IN", "IN", 39.77, -86.16, [460, 461, 462]],
  ["DET", "Detroit, MI", "MI", 42.33, -83.05, [480, 481, 482, 483]],
  ["GRR", "Grand Rapids, MI", "MI", 42.96, -85.67, [493, 494, 495]],
  ["CMH", "Columbus, OH", "OH", 39.96, -83.0, [430, 431, 432]],
  ["CLE", "Cleveland, OH", "OH", 41.5, -81.69, [440, 441, 442, 443]],
  ["CVG", "Cincinnati, OH", "OH", 39.1, -84.51, [450, 451, 452]],
  ["PIT", "Pittsburgh, PA", "PA", 40.44, -80.0, [150, 151, 152, 153, 154]],
  ["PHL", "Philadelphia, PA", "PA", 39.95, -75.17, [189, 190, 191, 193, 194]],
  ["HAR", "Harrisburg, PA", "PA", 40.27, -76.88, [170, 171, 172, 173, 174, 175]],
  ["NNJ", "Northern New Jersey", "NJ", 40.74, -74.17, [70, 71, 72, 73, 74, 75, 76, 78, 79]],
  ["NYC", "New York City, NY", "NY", 40.71, -74.0, [100, 101, 102, 103, 104, 110, 111, 112, 113, 114, 116]],
  ["ALB", "Albany, NY", "NY", 42.65, -73.75, [120, 121, 122, 123]],
  ["BUF", "Buffalo, NY", "NY", 42.89, -78.88, [140, 141, 142, 143]],
  ["ATL", "Atlanta, GA", "GA", 33.75, -84.39, [300, 301, 302, 303]],
  ["SAV", "Savannah, GA", "GA", 32.08, -81.09, [313, 314]],
  ["MIA", "Miami / South Florida", "FL", 25.76, -80.19, [330, 331, 332, 333, 334]],
  ["ORL", "Orlando, FL", "FL", 28.54, -81.38, [327, 328, 329, 347]],
  ["TPA", "Tampa, FL", "FL", 27.95, -82.46, [335, 336, 337, 338, 346]],
  ["JAX", "Jacksonville, FL", "FL", 30.33, -81.66, [320, 322]],
  ["CLT", "Charlotte, NC", "NC", 35.23, -80.84, [280, 281, 282]],
  ["RDU", "Raleigh, NC", "NC", 35.78, -78.64, [275, 276, 277]],
  ["GSO", "Greensboro, NC", "NC", 36.07, -79.79, [270, 271, 272, 273, 274]],
  ["CHS", "Charleston, SC", "SC", 32.78, -79.93, [294, 295]],
  ["GSP", "Greenville-Spartanburg, SC", "SC", 34.85, -82.4, [293, 296]],
  ["BNA", "Nashville, TN", "TN", 36.16, -86.78, [370, 371, 372]],
  ["MEM", "Memphis, TN", "TN", 35.15, -90.05, [375, 380, 381]],
  ["TYS", "Knoxville, TN", "TN", 35.96, -83.92, [377, 378, 379]],
  ["CHA", "Chattanooga, TN", "TN", 35.05, -85.31, [373, 374]],
  ["SDF", "Louisville, KY", "KY", 38.25, -85.76, [400, 401, 402]],
  ["BHM", "Birmingham, AL", "AL", 33.52, -86.81, [350, 351, 352]],
  ["JAN", "Jackson, MS", "MS", 32.3, -90.18, [390, 391, 392]],
  ["MSY", "New Orleans, LA", "LA", 29.95, -90.07, [700, 701]],
  ["BTR", "Baton Rouge, LA", "LA", 30.45, -91.15, [707, 708]],
  ["SHV", "Shreveport, LA", "LA", 32.53, -93.75, [710, 711]],
  ["DFW", "Dallas-Fort Worth, TX", "TX", 32.78, -96.8, [750, 751, 752, 753, 760, 761, 762]],
  ["HOU", "Houston, TX", "TX", 29.76, -95.37, [770, 771, 772, 773, 774, 775]],
  ["SAT", "San Antonio, TX", "TX", 29.42, -98.49, [781, 782]],
  ["AUS", "Austin, TX", "TX", 30.27, -97.74, [786, 787]],
  ["LRD", "Laredo, TX", "TX", 27.51, -99.51, [780]],
  ["ELP", "El Paso, TX", "TX", 31.76, -106.49, [798, 799, 885]],
  ["MFE", "McAllen / Rio Grande Valley, TX", "TX", 26.2, -98.23, [785]],
  ["OKC", "Oklahoma City, OK", "OK", 35.47, -97.52, [730, 731]],
  ["TUL", "Tulsa, OK", "OK", 36.15, -95.99, [740, 741]],
  ["LIT", "Little Rock, AR", "AR", 34.75, -92.29, [720, 721, 722]],
  ["XNA", "Northwest Arkansas", "AR", 36.19, -94.13, [727]],
  ["STL", "St. Louis, MO", "MO", 38.63, -90.2, [630, 631, 633]],
  ["MKC", "Kansas City, MO-KS", "MO", 39.1, -94.58, [640, 641, 660, 661, 662]],
  ["SGF", "Springfield, MO", "MO", 37.21, -93.29, [656, 657, 658]],
  ["OMA", "Omaha, NE", "NE", 41.26, -95.93, [680, 681]],
  ["DSM", "Des Moines, IA", "IA", 41.59, -93.62, [500, 501, 502, 503]],
  ["MSP", "Minneapolis-St. Paul, MN", "MN", 44.98, -93.27, [550, 551, 553, 554, 555]],
  ["MKE", "Milwaukee, WI", "WI", 43.04, -87.91, [530, 531, 532]],
  ["GRB", "Green Bay, WI", "WI", 44.51, -88.01, [541, 542, 543]],
  ["MSN", "Madison, WI", "WI", 43.07, -89.4, [535, 537]],
  ["DEN", "Denver, CO", "CO", 39.74, -104.99, [800, 801, 802, 803, 804, 805]],
  ["SLC", "Salt Lake City, UT", "UT", 40.76, -111.89, [840, 841]],
  ["PHX", "Phoenix, AZ", "AZ", 33.45, -112.07, [850, 852, 853]],
  ["TUS", "Tucson, AZ", "AZ", 32.22, -110.97, [856, 857]],
  ["LAS", "Las Vegas, NV", "NV", 36.17, -115.14, [889, 890, 891]],
  ["RNO", "Reno, NV", "NV", 39.53, -119.81, [894, 895, 897]],
  ["ABQ", "Albuquerque, NM", "NM", 35.08, -106.65, [870, 871]],
  ["LAX", "Los Angeles, CA", "CA", 34.05, -118.24, [900, 901, 902, 903, 904, 905, 906, 907, 908, 910, 911, 912, 913, 914, 915, 916, 918]],
  ["ONT", "Inland Empire, CA", "CA", 34.06, -117.65, [917, 922, 923, 924, 925]],
  ["SAN", "San Diego, CA", "CA", 32.72, -117.16, [919, 920, 921]],
  ["FAT", "Fresno / Central Valley, CA", "CA", 36.74, -119.79, [932, 933, 936, 937, 952, 953]],
  ["SMF", "Sacramento, CA", "CA", 38.58, -121.49, [956, 957, 958]],
  ["SFO", "San Francisco Bay Area, CA", "CA", 37.77, -122.27, [940, 941, 943, 944, 945, 946, 947, 948, 949, 950, 951]],
  ["PDX", "Portland, OR", "OR", 45.52, -122.68, [970, 971, 972]],
  ["SEA", "Seattle-Tacoma, WA", "WA", 47.61, -122.33, [980, 981, 982, 983, 984]],
  ["GEG", "Spokane, WA", "WA", 47.66, -117.43, [990, 991, 992]],
  ["BOI", "Boise, ID", "ID", 43.62, -116.2, [836, 837]],
  ["RIC", "Richmond, VA", "VA", 37.54, -77.44, [230, 231, 232]],
  ["ORF", "Norfolk / Hampton Roads, VA", "VA", 36.85, -76.29, [233, 234, 235, 236, 237]],
  ["WAS", "Washington, DC metro", "DC", 38.9, -77.04, [200, 201, 202, 203, 204, 205, 206, 207, 208, 209, 220, 221, 222, 223]],
  ["BWI", "Baltimore, MD", "MD", 39.29, -76.61, [210, 211, 212, 214]],
  ["BOS", "Boston, MA", "MA", 42.36, -71.06, [18, 19, 20, 21, 22, 23, 24]],
  ["HFD", "Hartford, CT", "CT", 41.76, -72.67, [60, 61]],
];

export function buildMarkets() {
  const used = new Set<number>();
  const rows: (typeof markets.$inferInsert)[] = [];
  for (const [code, name, state, lat, lon, zips] of METROS) {
    for (const z of zips) {
      if (used.has(z)) throw new Error(`ZIP3 ${z} assigned twice (${code})`);
      used.add(z);
    }
    rows.push({ code, name, state, region: STATES[state]!.region, lat, lon, zip3: zips.map(pad3) });
  }
  for (const [st, info] of Object.entries(STATES)) {
    const zips: number[] = [];
    for (const [a, b] of info.ranges) for (let z = a; z <= b; z++) if (!used.has(z)) zips.push(z);
    if (zips.length === 0) continue;
    rows.push({ code: `${st}-X`, name: `Rest of ${info.name}`, state: st, region: info.region, lat: info.rest[0], lon: info.rest[1], zip3: zips.map(pad3) });
  }
  return rows;
}

const pad3 = (n: number) => String(n).padStart(3, "0");

/** Fast in-memory market lookup for ingestion. */
export function marketLookup() {
  const rows = buildMarkets();
  const byZip3 = new Map<string, string>();
  const restByState = new Map<string, string>();
  const byCode = new Map(rows.map((r) => [r.code, r]));
  for (const r of rows) {
    for (const z of r.zip3 ?? []) byZip3.set(z, r.code);
    if (r.code.endsWith("-X")) restByState.set(r.state, r.code);
  }
  return {
    rows,
    byCode,
    resolve(zip?: string | null, state?: string | null): string | null {
      const z = (zip ?? "").replace(/\D/g, "").slice(0, 5).padStart(5, "0");
      if (zip && z.length === 5 && z !== "00000") {
        const m = byZip3.get(z.slice(0, 3));
        if (m) return m;
      }
      const st = (state ?? "").trim().toUpperCase();
      return restByState.get(st) ?? (st === "DC" ? "WAS" : null);
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Integration catalogue (PLAN.md 8.3). Every system works through file upload on day one.
// ---------------------------------------------------------------------------------------------
const TMS_EXPORT =
  "Export your load (trip) history for the period as CSV or Excel. Include, if available: load number, customer, " +
  "pickup and delivery city / state / ZIP and dates, truck, trailer, driver, dispatcher, loaded and empty miles, linehaul, " +
  "fuel surcharge, accessorials (detention, lumper, layover), and driver pay. Most systems have this under a Reports or " +
  "Load History section. If you are not sure, choose “Have Deep Cluster set this up”.";
const FUEL_EXPORT =
  "Download the transaction report for the period as CSV or Excel. Include: date and time, card or unit number, driver, " +
  "truck stop name, city and state, gallons, price per gallon and total amount. Many card portals can also email this " +
  "report on a schedule — send it to your Deep Cluster inbound address for automatic updates.";
const ELD_EXPORT =
  "Without a direct connection, export the IFTA / mileage-by-vehicle report and the idle or fuel-efficiency " +
  "report by day and vehicle as CSV.";
const ACCT_EXPORT =
  "Export the profit and loss detail (transaction list) by class or vehicle for the period as CSV or Excel.";

type P = typeof providers.$inferInsert;
const F = ["file", "file_drop", "sheet"];

export const PROVIDERS: P[] = [
  // Dispatch / TMS
  { key: "mcleod", name: "McLeod LoadMaster", category: "tms", methods: F, directStatus: "planned", exportInstructions: TMS_EXPORT, sortOrder: 10 },
  { key: "trimble_tmw", name: "Trimble TMW.Suite / Innovative", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 11 },
  { key: "alvys", name: "Alvys", category: "tms", methods: F, directStatus: "planned", exportInstructions: TMS_EXPORT, sortOrder: 12 },
  { key: "rose_rocket", name: "Rose Rocket", category: "tms", methods: F, directStatus: "planned", exportInstructions: TMS_EXPORT, sortOrder: 13 },
  { key: "pcs", name: "PCS TMS", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 14 },
  { key: "truckbase", name: "Truckbase", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 15 },
  { key: "datatruck", name: "Datatruck", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 16 },
  { key: "ascend", name: "AscendTMS", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 17 },
  { key: "tailwind", name: "Tailwind TMS", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 18 },
  { key: "axon", name: "Axon", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 19 },
  { key: "prophesy", name: "Prophesy", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 20 },
  { key: "trucklogics", name: "TruckLogics", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 21 },
  { key: "truckingoffice", name: "TruckingOffice", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 22 },
  { key: "other_tms", name: "Other dispatch system or spreadsheet", category: "tms", methods: F, exportInstructions: TMS_EXPORT, sortOrder: 99 },
  // ELD / telematics
  { key: "motive", name: "Motive (KeepTruckin)", category: "eld", methods: ["direct", ...F], directStatus: "beta", exportInstructions: ELD_EXPORT, sortOrder: 10 },
  { key: "samsara", name: "Samsara", category: "eld", methods: ["direct", ...F], directStatus: "beta", exportInstructions: ELD_EXPORT, sortOrder: 11 },
  { key: "geotab", name: "Geotab", category: "eld", methods: F, directStatus: "planned", exportInstructions: ELD_EXPORT, sortOrder: 12 },
  { key: "omnitracs", name: "Omnitracs", category: "eld", methods: F, exportInstructions: ELD_EXPORT, sortOrder: 13 },
  { key: "verizon_connect", name: "Verizon Connect", category: "eld", methods: F, exportInstructions: ELD_EXPORT, sortOrder: 14 },
  { key: "platform_science", name: "Platform Science", category: "eld", methods: F, exportInstructions: ELD_EXPORT, sortOrder: 15 },
  { key: "isaac", name: "ISAAC", category: "eld", methods: F, exportInstructions: ELD_EXPORT, sortOrder: 16 },
  { key: "other_eld", name: "Other ELD", category: "eld", methods: F, directStatus: "planned", description: "Most other ELD brands will connect through a telematics aggregator.", exportInstructions: ELD_EXPORT, sortOrder: 99 },
  // Fuel cards
  { key: "efs", name: "EFS / WEX", category: "fuel", methods: F, directStatus: "planned", exportInstructions: FUEL_EXPORT, sortOrder: 10 },
  { key: "comdata", name: "Comdata", category: "fuel", methods: F, directStatus: "planned", exportInstructions: FUEL_EXPORT, sortOrder: 11 },
  { key: "fleet_one", name: "Fleet One", category: "fuel", methods: F, exportInstructions: FUEL_EXPORT, sortOrder: 12 },
  { key: "atob", name: "AtoB", category: "fuel", methods: F, exportInstructions: FUEL_EXPORT, sortOrder: 13 },
  { key: "mudflap", name: "Mudflap", category: "fuel", methods: F, exportInstructions: FUEL_EXPORT, sortOrder: 14 },
  { key: "tcs", name: "TCS Fuel Card", category: "fuel", methods: F, exportInstructions: FUEL_EXPORT, sortOrder: 15 },
  { key: "other_fuel", name: "Other fuel card", category: "fuel", methods: F, exportInstructions: FUEL_EXPORT, sortOrder: 99 },
  // Accounting
  { key: "qbo", name: "QuickBooks Online", category: "accounting", methods: F, directStatus: "planned", exportInstructions: ACCT_EXPORT, sortOrder: 10 },
  { key: "qbd", name: "QuickBooks Desktop", category: "accounting", methods: F, exportInstructions: ACCT_EXPORT, sortOrder: 11 },
  { key: "xero", name: "Xero", category: "accounting", methods: F, exportInstructions: ACCT_EXPORT, sortOrder: 12 },
  { key: "other_accounting", name: "Other accounting system", category: "accounting", methods: F, exportInstructions: ACCT_EXPORT, sortOrder: 99 },
  // Public data (connected automatically)
  { key: "eia", name: "EIA weekly diesel prices", category: "public", methods: ["direct"], directStatus: "available", sortOrder: 10 },
  { key: "fmcsa", name: "FMCSA carrier data", category: "public", methods: ["direct"], directStatus: "available", sortOrder: 11 },
];

export async function seedReferenceData(db: PgDatabase<any>) {
  const m = buildMarkets();
  await db
    .insert(markets)
    .values(m)
    .onConflictDoUpdate({
      target: markets.code,
      set: { name: sql`excluded.name`, state: sql`excluded.state`, region: sql`excluded.region`, lat: sql`excluded.lat`, lon: sql`excluded.lon`, zip3: sql`excluded.zip3` },
    });
  await db
    .insert(providers)
    .values(PROVIDERS)
    .onConflictDoUpdate({
      target: providers.key,
      set: {
        name: sql`excluded.name`, category: sql`excluded.category`, methods: sql`excluded.methods`, directStatus: sql`excluded.direct_status`,
        description: sql`excluded.description`, exportInstructions: sql`excluded.export_instructions`, sortOrder: sql`excluded.sort_order`,
      },
    });
}
