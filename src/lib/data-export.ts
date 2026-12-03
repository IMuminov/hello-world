/**
 * Data export (PLAN.md section 12, M7): everything an organisation has in Deep Cluster, one CSV per table in a ZIP,
 * read inside withOrg so row-level security limits it to the organisation's own rows. Derived tables (fact_*) are
 * left out because they are rebuilt from the rest; secrets (stored API keys, inbound tokens) are never exported.
 */
import JSZip from "jszip";
import Papa from "papaparse";
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

/** Tables exported, in a readable order: master data, operations, then what Deep Cluster produced, then logs. */
export const EXPORT_TABLES = [
  "trucks", "trailers", "drivers", "customers", "facilities",
  "loads", "load_stops", "load_charges", "fuel_transactions", "telematics_daily", "hos_daily", "safety_events", "maintenance_events", "expenses", "invoices",
  "cost_models", "insights", "insight_runs", "briefings", "data_quality_runs", "conversations", "messages", "unanswered_questions",
  "integrations", "integration_runs", "integration_requests", "import_batches", "column_mappings", "entity_links", "raw_records",
  "memberships", "notification_prefs", "operator_grants", "audit_log", "billing_events", "ai_usage", "support_requests", "support_messages",
] as const;

const SECRET_COLUMNS = new Set(["credentials_encrypted", "inbound_token"]);

function cell(v: unknown): string | number | boolean | null {
  if (v == null) return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") return JSON.stringify(v);
  return v as string | number | boolean;
}

export async function exportOrganization(tx: Tx, org: { name: string; slug: string }): Promise<{ zip: Uint8Array; counts: Record<string, number> }> {
  const zip = new JSZip();
  const counts: Record<string, number> = {};
  for (const table of EXPORT_TABLES) {
    // Every table has org_id; filter on it as well as RLS (memberships are also visible for a user's other organisations).
    const rows = (await tx.execute(sql`select * from ${sql.identifier(table)} where org_id = nullif(current_setting('app.org_id', true), '')::uuid`)) as unknown as Record<string, unknown>[];
    counts[table] = rows.length;
    if (!rows.length) continue;
    const cols = Object.keys(rows[0]!).filter((c) => !SECRET_COLUMNS.has(c));
    zip.file(`${table}.csv`, Papa.unparse({ fields: cols, data: rows.map((r) => cols.map((c) => cell(r[c]))) }));
  }
  zip.file("README.txt", [
    `Deep Cluster data export for ${org.name} (${org.slug}), ${new Date().toISOString()}.`,
    "One CSV file per table; empty tables are left out. Amounts ending in _cents are US cents; *_milli are thousandths",
    "of a dollar. Times are UTC (ISO 8601). JSON columns are written as JSON text. Stored API keys are not included.",
    "",
    ...Object.entries(counts).map(([t, n]) => `${t}: ${n} rows`),
  ].join("\n"));
  return { zip: await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), counts };
}
