/**
 * Rebuild fact_load for every organisation that has loads (or one, by slug). Run after a release that changes
 * how facts are built, e.g. a new fact_load column:
 *   npm run facts:rebuild
 *   npm run facts:rebuild -- demo
 */
import "dotenv/config";
import { appSql, withOrg } from "../src/db/client";
import { systemSql } from "../src/db/system";
import { rebuildFacts } from "../src/metrics/facts";

const slug = process.argv[2];
const orgs = slug
  ? await systemSql<{ id: string; slug: string }[]>`select id, slug from organizations where slug = ${slug}`
  : await systemSql<{ id: string; slug: string }[]>`select distinct o.id, o.slug from organizations o join loads l on l.org_id = o.id`;
for (const o of orgs) {
  const r = await withOrg({ orgId: o.id }, (tx) => rebuildFacts(tx, o.id));
  console.log(`${o.slug}: ${r.loads} loads in ${r.ms} ms`);
}
await appSql.end();
await systemSql.end();
