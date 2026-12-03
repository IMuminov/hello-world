/**
 * Generate this week's briefing for an organisation and print it; --email also sends it (or logs it without
 * RESEND_API_KEY). Uses Claude when ANTHROPIC_API_KEY is set, the template otherwise.
 *   npm run briefing -- demo
 *   npm run briefing -- acme-freight --email
 */
import "dotenv/config";
import { appSql, withOrg } from "../src/db/client";
import { systemSql } from "../src/db/system";
import { briefingContent, generateBriefing } from "../src/ai/briefing";
import { emailBriefing } from "../src/ai/briefing-delivery";

const slug = process.argv[2];
if (!slug) { console.error("Usage: npm run briefing -- <org-slug> [--email]"); process.exit(1); }
const [org] = await systemSql<{ id: string; name: string; slug: string }[]>`select id, name, slug from organizations where slug = ${slug}`;
if (!org) { console.error(`No organisation ${slug}`); process.exit(1); }
const b = await withOrg({ orgId: org.id }, (tx) => generateBriefing(tx, org.id, org.name));
if (!b) console.log("No loads yet: nothing to brief.");
else {
  const c = briefingContent(b);
  console.log(`${b.generator} briefing for ${b.periodStart} to ${b.periodEnd} (${c.validation.attempts} model attempts${c.validation.error ? `; ${c.validation.error}` : ""})\n`);
  console.log(`${c.headline}\n\n${c.summary}\n`);
  c.findings.forEach((f, n) => console.log(`${n + 1}. ${f.title}\n   ${f.detail}\n   Do: ${f.action}\n`));
  if (c.watchList.length) console.log(`Watch: ${c.watchList.join(" | ")}`);
  if (process.argv.includes("--email")) {
    const r = await withOrg({ orgId: org.id }, (tx) => emailBriefing(tx, b, org.slug));
    console.log(`\nEmail: ${r.skipped ? "already sent" : `${r.sent} sent, ${r.failed} failed`}`);
  }
}
await appSql.end();
await systemSql.end();
