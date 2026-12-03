/**
 * Run the Insight Engine for every organisation with loads (or one, by slug) and print what it found:
 *   npm run insights:run
 *   npm run insights:run -- demo
 * VERBOSE=1 also lists the organisation's insights.
 */
import "dotenv/config";
import { appSql, withOrg } from "../src/db/client";
import { systemSql } from "../src/db/system";
import { runInsights } from "../src/insights/engine";

const slug = process.argv[2];
const orgs = slug
  ? await systemSql<{ id: string; slug: string }[]>`select id, slug from organizations where slug = ${slug}`
  : await systemSql<{ id: string; slug: string }[]>`select distinct o.id, o.slug from organizations o join fact_load f on f.org_id = o.id`;
for (const o of orgs) {
  const r = await withOrg({ orgId: o.id }, (tx) => runInsights(tx, o.id, { trigger: "manual" }));
  console.log(`${o.slug}: ${r.found} found, ${r.created} new, ${r.resolved} resolved, ${r.suppressed} below threshold in ${r.ms} ms${r.errors.length ? `; errors: ${JSON.stringify(r.errors)}` : ""}`);
  if (process.env.VERBOSE) {
    const rows = await systemSql<{ detector: string; title: string; impact: number | null; severity: string; confidence: string; resolved: boolean }[]>`
      select detector, title, monthly_impact_cents as impact, severity, confidence, resolved_at is not null as resolved
      from insights where org_id = ${o.id} order by resolved, monthly_impact_cents desc nulls last`;
    for (const i of rows) {
      const impact = i.impact == null ? "no $" : `$${Math.round(Number(i.impact) / 100).toLocaleString("en-US")}/mo`;
      console.log(`  ${i.resolved ? "(resolved) " : ""}[${i.detector}] ${i.title} — ${impact} (${i.severity}, ${i.confidence})`);
    }
  }
}
await appSql.end();
await systemSql.end();
