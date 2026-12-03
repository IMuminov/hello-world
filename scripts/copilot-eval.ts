/**
 * Run the copilot evaluation set (src/ai/copilot/eval.ts) against Claude on a seeded demo organisation and report
 * accuracy. Exits with an error when accuracy is below the required 90% (PLAN.md 10.4 and 15, M5).
 *   npm run copilot:eval                    # the "demo" organisation
 *   npm run copilot:eval -- demo --only march_cost_spike,worst_lane_round_trip --json eval.json
 * Needs ANTHROPIC_API_KEY. Uses AI_MODEL_MAIN, like the app.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { appSql, withOrg } from "../src/db/client";
import { systemSql } from "../src/db/system";
import { claudeModel, runCopilot } from "../src/ai/copilot/agent";
import { EVAL_SET, grade, REQUIRED_ACCURACY } from "../src/ai/copilot/eval";
import { config } from "../src/lib/config";
import { dataCoverage } from "../src/metrics/query";

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const slug = args[0] && !args[0].startsWith("--") ? args[0] : "demo";
const only = flag("--only")?.split(",");
const jsonOut = flag("--json");

if (!config.anthropicKey) { console.error("ANTHROPIC_API_KEY is not set: the evaluation runs against Claude."); process.exit(2); }
const [org] = await systemSql<{ id: string; name: string }[]>`select id, name from organizations where slug = ${slug}`;
if (!org) { console.error(`No organisation "${slug}". Seed it with npm run demo:seed.`); process.exit(2); }
const run = <T>(fn: Parameters<typeof withOrg<T>>[1]) => withOrg({ orgId: org.id }, fn);
const cov = await run((tx) => dataCoverage(tx));
if (!cov.first || !cov.last) { console.error(`"${slug}" has no loads.`); process.exit(2); }
const coverage = { first: cov.first, last: cov.last };
const model = claudeModel();

const cases = EVAL_SET.filter((c) => !only || only.includes(c.id));
const results: { id: string; question: string; pass: boolean; answer: string; grade: ReturnType<typeof grade>; steps: number; tokens: number; ms: number }[] = [];
for (const c of cases) {
  const p = await c.prepare({ run, orgId: org.id, coverage });
  const t0 = Date.now();
  let n = 0;
  try {
    const r = await runCopilot({ question: p.question, company: org.name, model, ctx: { slug, role: "owner", coverage, run }, });
    const g = grade(p.expected, r);
    n = r.usage.reduce((s, u) => s + u.inputTokens + u.outputTokens, 0);
    results.push({ id: c.id, question: p.question, pass: g.pass, answer: r.answer, grade: g, steps: r.trace.length, tokens: n, ms: Date.now() - t0 });
  } catch (e) {
    results.push({ id: c.id, question: p.question, pass: false, answer: `ERROR: ${(e as Error).message}`, grade: { pass: false, missingFigures: p.expected.figures, missingMentions: [], unanswerableMismatch: false }, steps: 0, tokens: n, ms: Date.now() - t0 });
  }
  const r = results.at(-1)!;
  console.log(`${r.pass ? "PASS" : "FAIL"}  ${c.id}  (${r.steps} steps, ${(r.ms / 1000).toFixed(1)} s, ${r.tokens} tokens)`);
  if (!r.pass) console.log(`      Q: ${p.question}\n      A: ${r.answer.replace(/\n/g, " ")}\n      ${JSON.stringify(r.grade)}`);
}
const passed = results.filter((r) => r.pass).length;
const accuracy = passed / Math.max(1, results.length);
console.log(`\n${passed}/${results.length} passed: ${(accuracy * 100).toFixed(1)}% (required ${(REQUIRED_ACCURACY * 100).toFixed(0)}%). Model ${config.aiModelMain}; ${results.reduce((s, r) => s + r.tokens, 0)} tokens.`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ model: config.aiModelMain, accuracy, results }, null, 2));
await appSql.end();
await systemSql.end();
process.exit(accuracy >= REQUIRED_ACCURACY ? 0 : 1);
