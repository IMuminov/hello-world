/**
 * Run the monitoring checks once and print the findings (the worker runs them every five minutes):
 *   npm run monitor                 # also opens/resolves alerts and sends notifications
 *   npm run monitor -- --dry-run    # only print
 */
import "dotenv/config";
import { systemSql } from "../src/db/system";
import { runMonitoring } from "../src/monitoring/alerts";
import { evaluate, gatherSnapshot } from "../src/monitoring/checks";

const findings = process.argv.includes("--dry-run") ? evaluate(await gatherSnapshot()) : (await runMonitoring()).findings;
if (!findings.length) console.log("All checks pass.");
for (const f of findings) console.log(`${f.severity.toUpperCase()} ${f.key}: ${f.title} — ${f.detail}`);
await systemSql.end();
