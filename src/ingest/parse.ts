/**
 * File → table (PLAN.md 8.2, step 1). Reads CSV/TSV/TXT (delimiter detected) and Excel .xlsx (the sheet with
 * the most rows), finds the header row (reports often start with a title and blank lines), and returns every
 * data row as strings exactly as written. Nothing is interpreted here: values are parsed later by the mapping,
 * so the raw rows can be kept untouched and re-processed.
 */
import Papa from "papaparse";

export type ParsedTable = {
  format: "csv" | "xlsx";
  delimiter?: string;
  sheet?: string;
  /** 1-based line or sheet row of the header. */
  headerRow: number;
  headers: string[];
  /** Data rows with their 1-based row number in the file. */
  rows: { rowNumber: number; cells: string[] }[];
};

export class ImportFileError extends Error {}

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_ROWS = 250_000;

export async function parseFile(fileName: string, bytes: Uint8Array): Promise<ParsedTable> {
  if (bytes.byteLength === 0) throw new ImportFileError("The file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) throw new ImportFileError("The file is larger than 25 MB. Export a shorter period and import it in parts.");
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (ext === "xls" || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) {
    throw new ImportFileError("Old Excel files (.xls) are not supported. Open the file in Excel and save it as .xlsx or CSV.");
  }
  if (ext === "xlsx" || ext === "xlsm" || isZip) return parseXlsx(bytes);
  if (!["csv", "tsv", "txt", ""].includes(ext)) throw new ImportFileError(`Unsupported file type .${ext}. Upload a CSV or Excel (.xlsx) file.`);
  return parseCsv(decodeText(bytes));
}

export function decodeText(bytes: Uint8Array): string {
  let text = new TextDecoder("utf-8").decode(bytes);
  // Not UTF-8 (many Windows exports are Windows-1252): decode as that instead of showing replacement characters.
  if (text.includes("�")) text = new TextDecoder("windows-1252").decode(bytes);
  return text.replace(/^﻿/, "");
}

export function parseCsv(text: string): ParsedTable {
  // Empty lines are kept here (and dropped in finish) so that row numbers match the record's position in the
  // file, which is what a spreadsheet shows when the user opens it to fix a row.
  const res = Papa.parse<string[]>(text, { delimiter: "", skipEmptyLines: false });
  const numbered = res.data.map((r, i) => ({ rowNumber: i + 1, cells: r.map((c) => (c ?? "").trim()) }));
  if (!numbered.some((r) => r.cells.some((c) => c !== ""))) throw new ImportFileError("No rows found in the file.");
  return finish({ format: "csv", delimiter: res.meta.delimiter }, numbered);
}

async function parseXlsx(bytes: Uint8Array): Promise<ParsedTable> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ArrayBuffer);
  } catch {
    throw new ImportFileError("This Excel file could not be read. Save it again as .xlsx or CSV and retry.");
  }
  let best: (typeof wb.worksheets)[number] | undefined;
  for (const ws of wb.worksheets) if (!best || ws.actualRowCount > best.actualRowCount) best = ws;
  if (!best || best.actualRowCount === 0) throw new ImportFileError("The workbook has no rows.");
  const rows: { rowNumber: number; cells: string[] }[] = [];
  best.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let c = 1; c <= best!.columnCount; c++) cells.push(cellText(row.getCell(c).value));
    rows.push({ rowNumber, cells });
  });
  return finish({ format: "xlsx", sheet: best.name }, rows);
}

/** An Excel cell as the text a person sees. Dates are wall-clock times (Excel stores no time zone). */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) {
    const iso = v.toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.slice(0, 19).replace("T", " ");
  }
  if (typeof v === "object") {
    const o = v as { result?: unknown; text?: unknown; richText?: { text: string }[]; hyperlink?: string; error?: string };
    if ("result" in o) return cellText(o.result);
    if (o.richText) return o.richText.map((r) => r.text).join("").trim();
    if (typeof o.text === "string") return o.text.trim();
    if (o.error) return "";
    return "";
  }
  return String(v).trim();
}

/** Pick the header row: the first of the first 20 rows that is wide, mostly text and followed by data. */
export function findHeaderRow(rows: string[][]): number {
  const width = (r: string[]) => r.filter((c) => c !== "").length;
  const sample = rows.slice(0, 50);
  const widths = sample.map(width).sort((a, b) => b - a);
  const typical = widths[Math.floor(widths.length / 4)] ?? 0;
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const r = rows[i]!;
    const w = width(r);
    if (w < Math.max(2, typical * 0.6)) continue;
    const texty = r.filter((c) => c !== "" && !/^[-+$()0-9.,/: %]+$/.test(c)).length;
    if (texty / w >= 0.7) return i;
  }
  return 0;
}

function finish(meta: Pick<ParsedTable, "format" | "delimiter" | "sheet">, raw: { rowNumber: number; cells: string[] }[]): ParsedTable {
  const h = findHeaderRow(raw.map((r) => r.cells));
  const headerCells = raw[h]!.cells;
  // Columns: up to the last column that has a header or any value.
  let ncol = headerCells.length;
  for (const r of raw.slice(h + 1)) ncol = Math.max(ncol, r.cells.length);
  const seen = new Map<string, number>();
  const headers: string[] = [];
  for (let c = 0; c < ncol; c++) {
    let name = (headerCells[c] ?? "").replace(/\s+/g, " ").trim() || `Column ${c + 1}`;
    const n = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), n);
    if (n > 1) name = `${name} (${n})`;
    headers.push(name);
  }
  const rows = raw
    .slice(h + 1)
    .filter((r) => r.cells.some((c) => c !== ""))
    .map((r) => ({ rowNumber: r.rowNumber, cells: headers.map((_, c) => r.cells[c] ?? "") }));
  if (rows.length === 0) throw new ImportFileError("The file has a header row but no data rows.");
  if (rows.length > MAX_ROWS) throw new ImportFileError(`The file has ${rows.length.toLocaleString()} rows; the limit is ${MAX_ROWS.toLocaleString()}. Import it in parts.`);
  return { ...meta, headerRow: raw[h]!.rowNumber, headers, rows };
}
