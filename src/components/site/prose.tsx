/**
 * Renders the plain-text format used by help articles and legal pages (src/content/): blank lines separate blocks,
 * "## " starts a heading, lines starting "- " or "1. " form lists, and text may contain **bold** and [links](/path).
 * Kept deliberately small so content stays readable as source and needs no Markdown dependency.
 */
import Link from "next/link";
import { Fragment } from "react";
import { blocks, INLINE } from "@/content/prose";

export function inline(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={k++} className="font-semibold">{m[1]}</strong>);
    else {
      const href = m[3]!;
      out.push(href.startsWith("/")
        ? <Link key={k++} href={href} className="text-brand underline-offset-2 hover:underline">{m[2]}</Link>
        : <a key={k++} href={href} className="text-brand underline-offset-2 hover:underline">{m[2]}</a>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Prose({ source }: { source: string }) {
  return (
    <div className="space-y-4 text-[15px] leading-relaxed">
      {blocks(source).map((b, i) => (
        <Fragment key={i}>
          {b.kind === "h" && <h2 id={b.id} className="scroll-mt-6 pt-4 text-lg font-semibold tracking-tight">{b.text}</h2>}
          {b.kind === "p" && <p>{inline(b.text)}</p>}
          {b.kind === "ul" && <ul className="list-disc space-y-1.5 pl-6">{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>}
          {b.kind === "ol" && <ol className="list-decimal space-y-1.5 pl-6">{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ol>}
        </Fragment>
      ))}
    </div>
  );
}
