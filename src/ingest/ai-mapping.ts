/**
 * Second-pass column mapping with a language model (PLAN.md 8.2, step 2): for the fields the header heuristics
 * left unmapped, Claude sees the remaining headers and three sample rows and proposes matches. The user confirms
 * every suggestion before anything is imported. Optional: without ANTHROPIC_API_KEY this returns nothing.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { env } from "@/lib/env";
import { ENTITIES, type EntityKey, type Suggestion } from "./entities";

const Output = z.object({
  mappings: z.array(z.object({ field: z.string(), header: z.string() })),
});

export async function suggestMappingWithAi(
  entity: EntityKey,
  headers: string[],
  samples: Record<string, string>[],
  already: Suggestion[],
): Promise<Suggestion[]> {
  if (!env.anthropicKey) return [];
  const spec = ENTITIES[entity];
  const openFields = spec.fields.filter((f) => !already.some((s) => s.field === f.key));
  const openHeaders = headers.filter((h) => !already.some((s) => s.header === h));
  if (!openFields.length || !openHeaders.length) return [];

  const sampleLines = samples.slice(0, 3).map((r, i) => `Row ${i + 1}: ` + openHeaders.map((h) => `${JSON.stringify(h)}=${JSON.stringify((r[h] ?? "").slice(0, 60))}`).join(", "));
  const prompt = [
    `A trucking carrier uploaded a ${spec.label.toLowerCase()} export. Match the file's unmapped columns to the target fields below.`,
    `Only match when the column clearly holds that field's data, judging by both its name and the sample values. Leave a field out rather than guess. Each column may be used once.`,
    ``,
    `Target fields (key: meaning):`,
    ...openFields.map((f) => `- ${f.key}: ${f.label}${f.help ? ` (${f.help})` : ""}`),
    ``,
    `Unmapped columns: ${openHeaders.map((h) => JSON.stringify(h)).join(", ")}`,
    ``,
    `Sample rows:`,
    ...sampleLines,
  ].join("\n");

  try {
    const client = new Anthropic({ apiKey: env.anthropicKey, timeout: 30_000, maxRetries: 1 });
    const res = await client.messages.parse({
      model: env.aiModelFast,
      max_tokens: 2000,
      output_config: { format: zodOutputFormat(Output), effort: "low" },
      messages: [{ role: "user", content: prompt }],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) return [];
    const fieldKeys = new Set(openFields.map((f) => f.key));
    const headerSet = new Set(openHeaders);
    const usedF = new Set<string>(), usedH = new Set<string>();
    const out: Suggestion[] = [];
    for (const m of res.parsed_output.mappings) {
      if (!fieldKeys.has(m.field) || !headerSet.has(m.header) || usedF.has(m.field) || usedH.has(m.header)) continue;
      usedF.add(m.field); usedH.add(m.header);
      out.push({ field: m.field, header: m.header, score: 0.5, by: "ai" });
    }
    return out;
  } catch (e) {
    // Suggestions are a convenience: a failed call leaves the fields for the user to map.
    if (e instanceof Anthropic.APIError) console.warn(`AI column mapping unavailable (${e.status}): ${e.message}`);
    else console.warn("AI column mapping failed:", (e as Error).message);
    return [];
  }
}
