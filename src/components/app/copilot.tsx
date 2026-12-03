/**
 * Rendering a copilot answer: the text, its result blocks (table or chart plus the table under it) with links to the
 * screens they came from, and "how I got this", the tool calls behind the answer.
 */
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ResultBlock, TraceStep } from "@/ai/copilot/blocks";
import { BlockChart } from "@/components/charts/block-chart";
import { cn } from "@/lib/utils";

/** Plain text with paragraphs and "- " bullets (the model is told not to use other markdown). */
export function AnswerText({ text }: { text: string }) {
  const parts = text.trim().split(/\n{2,}/);
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {parts.map((p, i) => {
        const lines = p.split("\n");
        if (lines.every((l) => /^\s*[-•]\s+/.test(l))) {
          return <ul key={i} className="list-disc space-y-1 pl-5">{lines.map((l, j) => <li key={j}>{l.replace(/^\s*[-•]\s+/, "")}</li>)}</ul>;
        }
        return <p key={i} className="whitespace-pre-line">{p}</p>;
      })}
    </div>
  );
}

export function ResultBlockView({ block }: { block: ResultBlock }) {
  const chart = block.type !== "table" && block.x && block.series?.length;
  return (
    <figure className="overflow-hidden rounded-md border border-border bg-surface">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-3 py-2">
        <span>
          <span className="text-sm font-medium">{block.title}</span>
          <span className="ml-2 text-xs text-muted">{block.subtitle}</span>
        </span>
        {block.link && (
          <Link href={block.link.href} className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">
            {block.link.label}<ArrowUpRight className="h-3 w-3" aria-hidden />
          </Link>
        )}
      </figcaption>
      {chart ? <div className="px-2 pt-3"><BlockChart block={block} /></div> : null}
      <BlockTable block={block} compact={Boolean(chart)} />
      {block.truncated && <p className="border-t border-border px-3 py-1.5 text-xs text-muted">Showing the first {block.rows.length} rows. Open the full view for the rest.</p>}
    </figure>
  );
}

function BlockTable({ block, compact }: { block: ResultBlock; compact: boolean }) {
  const table = (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead className="bg-surface-2 text-muted">
          <tr>{block.columns.map((c) => <th key={c.key} scope="col" className={cn("px-3 py-1.5 font-medium", c.kind === "dimension" ? "text-left" : "text-right")}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {block.rows.map((r, i) => (
            <tr key={i} className="border-t border-border">
              {block.columns.map((c) => {
                const cell = r[c.key];
                const negative = c.kind !== "dimension" && /^[−-]/.test(cell?.text ?? "");
                return (
                  <td key={c.key} className={cn("px-3 py-1.5", c.kind === "dimension" ? "text-left" : "num text-right", negative && "text-bad")}>
                    {cell?.href ? <Link href={cell.href} className="text-brand hover:underline">{cell.text}</Link> : (cell?.text ?? "—")}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  if (!compact) return table;
  return (
    <details className="border-t border-border">
      <summary className="cursor-pointer px-3 py-1.5 text-xs text-muted hover:text-text">Show the numbers</summary>
      {table}
    </details>
  );
}

const TOOL_LABEL: Record<string, string> = {
  query_metrics: "Looked up figures", search_entities: "Searched", get_entity: "Opened", list_insights: "Checked insights",
  list_metrics: "Looked up metric definitions", report_unanswerable: "Logged as not answerable yet",
};

export function TraceView({ steps, model }: { steps: TraceStep[]; model: string | null }) {
  if (!steps.length) return null;
  return (
    <details className="text-xs text-muted">
      <summary className="cursor-pointer hover:text-text">How I got this ({steps.length} step{steps.length === 1 ? "" : "s"})</summary>
      <ol className="mt-1.5 space-y-1 border-l border-border pl-3">
        {steps.map((s, i) => (
          <li key={i}>
            <span className={cn("font-medium", s.ok ? "text-text" : "text-warn")}>{TOOL_LABEL[s.tool] ?? s.tool}</span>: {s.summary}
            <code className="mt-0.5 block truncate font-mono text-[11px] opacity-80" title={JSON.stringify(s.input)}>{JSON.stringify(s.input)}</code>
          </li>
        ))}
      </ol>
      {model && <p className="mt-1.5">Written by {model} from these results. Figures come from the same metrics as the dashboards.</p>}
    </details>
  );
}
