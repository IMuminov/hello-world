/**
 * M2 importer, pure parts: cell values, file reading, header heuristics and row checks.
 */
import { describe, expect, it } from "vitest";
import { ENTITIES, equipmentType, fuelProduct, guessEntity, loadStatus, suggestMapping, transformRow } from "@/ingest/entities";
import { ImportFileError, parseCsv, parseFile } from "@/ingest/parse";
import { detectDateOrder, normalizeName, normalizeUnit, normalizeZip, parseDateOnly, parseDateTime, parseMoneyCents, parseNumber } from "@/ingest/values";

describe("numbers and money", () => {
  it.each([
    ["1,234.50", 1234.5], ["$1,234.50", 1234.5], ["(12.00)", -12], ["12-", -12], ["-7", -7], ["557 mi", 557], [" 0.5 ", 0.5], ["USD 10", 10], [".75", 0.75],
  ])("%s → %s", (raw, n) => expect(parseNumber(raw)).toBe(n));
  it("blank and placeholders are null, garbage is NaN", () => {
    for (const s of ["", " ", "-", "N/A", "null"]) expect(parseNumber(s)).toBeNull();
    expect(parseNumber("12 pallets")).toBeNaN();
  });
  it("money is integer cents without float drift", () => {
    expect(parseMoneyCents("1764.30")).toBe(176430);
    expect(parseMoneyCents("0.29")).toBe(29);
    expect(parseMoneyCents("$1,000.005")).toBe(100001);
  });
});

describe("dates", () => {
  const tz = "America/Chicago";
  it("reads US local time and converts to UTC across daylight saving", () => {
    expect((parseDateTime("06/01/2025 11:59", "MDY", tz) as Date).toISOString()).toBe("2025-06-01T16:59:00.000Z");
    expect((parseDateTime("01/15/2026 11:59", "MDY", tz) as Date).toISOString()).toBe("2026-01-15T17:59:00.000Z");
    expect((parseDateTime("1/15/26 2:05 PM", "MDY", tz) as Date).toISOString()).toBe("2026-01-15T20:05:00.000Z");
    // The repeated autumn hour resolves to its first (daylight) occurrence.
    expect((parseDateTime("11/01/2026 01:30", "MDY", tz) as Date).toISOString()).toBe("2026-11-01T06:30:00.000Z");
  });
  it("honours explicit offsets and ISO dates", () => {
    expect((parseDateTime("2026-03-02T10:00:00Z", "MDY", tz) as Date).toISOString()).toBe("2026-03-02T10:00:00.000Z");
    expect((parseDateTime("2026-03-02 10:00:00-05:00", "MDY", tz) as Date).toISOString()).toBe("2026-03-02T15:00:00.000Z");
  });
  it("detects day-first files and reads named months and Excel serials", () => {
    expect(detectDateOrder(["03/04/2026", "25/04/2026"])).toBe("DMY");
    expect(detectDateOrder(["03/04/2026", "04/25/2026"])).toBe("MDY");
    expect(detectDateOrder(["2026-04-03"])).toBe("YMD");
    expect(parseDateOnly("25/04/2026", "DMY")).toBe("2026-04-25");
    expect(parseDateOnly("Jan 5, 2026", "MDY")).toBe("2026-01-05");
    expect(parseDateOnly("05-Jan-26", "MDY")).toBe("2026-01-05");
    expect(parseDateOnly("46027", "MDY")).toBe("2026-01-05"); // Excel: 46023 = 2026-01-01
  });
  it("rejects impossible dates", () => {
    expect(parseDateTime("02/30/2026", "MDY", tz)).toBe("invalid");
    expect(parseDateTime("13/13/2026", "MDY", tz)).toBe("invalid");
    expect(parseDateTime("tomorrow", "MDY", tz)).toBe("invalid");
    expect(parseDateTime("", "MDY", tz)).toBeNull();
  });
});

describe("normalisation for matching", () => {
  it("unit numbers", () => {
    for (const s of ["TRK0214", "Unit 214", "#214", "214", "T-214", "0214"]) expect(normalizeUnit(s)).toBe("214");
    expect(normalizeUnit("A12")).toBe("A12");
  });
  it("names, zips", () => {
    expect(normalizeName("Pebble Creek Foods, Inc.")).toBe(normalizeName("PEBBLE CREEK FOODS"));
    expect(normalizeName("Smith & Sons LLC")).toBe("smith and sons");
    expect(normalizeZip("7114")).toBe("07114");
    expect(normalizeZip("60431-1234")).toBe("60431");
  });
  it("vocabularies", () => {
    expect(equipmentType("53' Dry Van")).toBe("dry_van");
    expect(equipmentType("R")).toBe("reefer");
    expect(equipmentType("Flatbed")).toBe("flatbed");
    expect(loadStatus("Cancelled - TONU")).toBe("cancelled");
    expect(loadStatus("Invoiced")).toBe("delivered");
    expect(fuelProduct("ULSD")).toBe("diesel");
    expect(fuelProduct("DEF")).toBe("def");
    expect(fuelProduct("Reefer Diesel")).toBe("reefer_fuel");
  });
});

describe("reading files", () => {
  it("finds the header below report titles and detects the delimiter", () => {
    const t = parseCsv("Load History Report\nPrinted 12/01/2026\n\nLoad #;Customer;Line Haul;Delivery Date\n1001;Acme;1.250,00;12/01/2026\n1002;Beta;900;12/02/2026\n");
    expect(t.delimiter).toBe(";");
    expect(t.headerRow).toBe(4);
    expect(t.headers).toEqual(["Load #", "Customer", "Line Haul", "Delivery Date"]);
    expect(t.rows.map((r) => r.rowNumber)).toEqual([5, 6]);
  });
  it("names blank and repeated headers", () => {
    const t = parseCsv("Truck,,Truck\n1,2,3\n");
    expect(t.headers).toEqual(["Truck", "Column 2", "Truck (2)"]);
  });
  it("refuses old Excel and empty files with a clear message", async () => {
    await expect(parseFile("x.xls", new Uint8Array([0xd0, 0xcf, 0x11]))).rejects.toThrow(ImportFileError);
    await expect(parseFile("x.csv", new Uint8Array())).rejects.toThrow("empty");
    await expect(parseFile("x.csv", new TextEncoder().encode("a,b\n"))).rejects.toThrow("no data rows");
  });
  it("reads an Excel workbook", async () => {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Loads");
    ws.addRow(["Load #", "Delivery Date", "Total"]);
    ws.addRow(["A1", new Date(Date.UTC(2026, 0, 5, 14, 30)), 1200.5]);
    const buf = new Uint8Array(await wb.xlsx.writeBuffer());
    const t = await parseFile("loads.xlsx", buf);
    expect(t.format).toBe("xlsx");
    expect(t.rows[0]!.cells).toEqual(["A1", "2026-01-05 14:30:00", "1200.5"]);
  });
});

describe("column mapping heuristics", () => {
  const tms = ["Load #", "Status", "Customer", "Equipment", "Truck", "Driver", "Driver Code", "Dispatcher", "Pickup Date", "Shipper City", "Shipper State", "Shipper Zip", "Delivery Date", "Consignee City", "Consignee State", "Consignee Zip", "Loaded Miles", "Empty Miles", "Line Haul", "Fuel Surcharge", "Accessorials", "Total Rate", "Driver Pay"];
  const fuel = ["Transaction Date", "Card #", "Unit", "Driver ID", "Location Name", "City", "State", "Item", "Quantity", "PPU", "Amount"];
  it("recognises the demo TMS export completely", () => {
    expect(guessEntity(tms)).toBe("loads");
    const m = Object.fromEntries(suggestMapping("loads", tms).map((s) => [s.field, s.header]));
    expect(m).toMatchObject({ reference: "Load #", driver: "Driver", driver_code: "Driver Code", driver_pay: "Driver Pay", origin_zip: "Shipper Zip", dest_city: "Consignee City", linehaul: "Line Haul", total_rate: "Total Rate", empty_miles: "Empty Miles" });
    expect(Object.keys(m).length).toBe(tms.length);
  });
  it("recognises the demo fuel-card export completely", () => {
    expect(guessEntity(fuel)).toBe("fuel");
    const m = Object.fromEntries(suggestMapping("fuel", fuel).map((s) => [s.field, s.header]));
    expect(m).toMatchObject({ txn_at: "Transaction Date", truck: "Unit", driver_code: "Driver ID", gallons: "Quantity", price_per_gallon: "PPU", amount: "Amount", product: "Item" });
  });
  it("matches other vendors' wording", () => {
    const m = Object.fromEntries(suggestMapping("loads", ["Pro Number", "Bill To", "Tractor", "Deadhead Miles", "Del Date", "PU Date", "Rate", "FSC"]).map((s) => [s.field, s.header]));
    expect(m).toMatchObject({ reference: "Pro Number", customer: "Bill To", truck: "Tractor", empty_miles: "Deadhead Miles", delivery_at: "Del Date", pickup_at: "PU Date", linehaul: "Rate", fuel_surcharge: "FSC" });
    expect(guessEntity(["Unit #", "VIN", "Make", "Model", "Year"])).toBe("trucks");
  });
});

describe("row checks", () => {
  const mapping = { entity: "loads" as const, fields: { reference: "Load", delivery_at: "Del", pickup_at: "PU", linehaul: "LH", loaded_miles: "Mi", empty_miles: "MT", truck: "Truck" } };
  it("rejects rows without a reference, date or revenue, or with unreadable values", () => {
    const r = transformRow(mapping, { Load: "", Del: "", PU: "", LH: "abc", Mi: "100", MT: "5", Truck: "1" }, "America/Chicago");
    expect(r.errors.map((e) => e.message)).toEqual(expect.arrayContaining(["Load number is missing", "No pickup or delivery date", 'Line haul ($): "abc" is not an amount']));
  });
  it("keeps implausible rows with warnings for the Data Health Check", () => {
    const r = transformRow(mapping, { Load: "9", Del: "01/01/2026", PU: "01/03/2026", LH: "100", Mi: "5000", MT: "-3", Truck: "1" }, "America/Chicago");
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.message)).toEqual(expect.arrayContaining(["Delivery is before pickup", "Negative miles", "More than 3,500 loaded miles"]));
    expect(ENTITIES.loads.fields.find((f) => f.key === "reference")?.required).toBe(true);
  });
});
