/** Parser for the plain-text content format (see src/components/site/prose.tsx for the rules). No JSX, so tests and scripts can use it. */
export const INLINE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** Splits prose into blocks. */
export function blocks(source: string) {
  return source.trim().split(/\n\s*\n/).map((b) => {
    const lines = b.split("\n").map((l) => l.trim()).filter(Boolean);
    if (lines[0]!.startsWith("## ")) return { kind: "h" as const, text: lines[0]!.slice(3), id: anchor(lines[0]!.slice(3)) };
    if (lines.every((l) => l.startsWith("- "))) return { kind: "ul" as const, items: lines.map((l) => l.slice(2)) };
    if (lines.every((l) => /^\d+\. /.test(l))) return { kind: "ol" as const, items: lines.map((l) => l.replace(/^\d+\. /, "")) };
    return { kind: "p" as const, text: lines.join(" ") };
  });
}

export const anchor = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");


/** Every link target in a piece of prose. */
export const links = (source: string) => [...source.matchAll(INLINE)].map((m) => m[3]).filter((x): x is string => Boolean(x));
