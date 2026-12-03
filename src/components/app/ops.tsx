/**
 * Shared pieces of the Operations pages (PLAN.md 5.7–5.9): sub-tabs, stat tiles, a server-sorted table and the
 * "connect this data" empty state. Server components: sorting is plain links, so the pages work without JavaScript.
 */
import Link from "next/link";
import { hrefWith } from "@/components/app/period-picker";
import { SortHeader } from "@/components/app/sort-header";
import { Card, EmptyState } from "@/components/ui/card";
import { one, periodInput, type SP } from "@/lib/search-params";
import { cn } from "@/lib/utils";

export function OpsTabs({ base, tabs, active, query = {} }: { base: string; tabs: [string, string][]; active: string; query?: Record<string, string> }) {
  return (
    <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-border text-sm" aria-label="Sections">
      {tabs.map(([k, label]) => (
        <Link key={k} href={hrefWith(base, { ...query, tab: k })} aria-current={active === k ? "page" : undefined}
          className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2", active === k ? "border-brand font-medium text-brand" : "border-transparent text-muted hover:text-text")}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function Stat({ label, value, sub, tone, help }: { label: string; value: string; sub?: React.ReactNode; tone?: "bad" | "good"; help?: string }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-3" title={help}>
      <p className="text-xs text-muted">{label}</p>
      <p className={cn("num mt-1 text-2xl font-semibold tracking-tight", tone === "bad" && "text-bad", tone === "good" && "text-good")}>{value}</p>
      {sub && <p className="num mt-1 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function StatGrid({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{children}</div>;
}

/** Shown when a module has no data yet: what it needs and where to connect it. */
export function NeedsData({ slug, title, children }: { slug: string; title: string; children: React.ReactNode }) {
  return (
    <EmptyState
      title={title}
      action={<span className="flex justify-center gap-3 text-sm">
        <Link href={`/${slug}/data/connections`} className="text-brand hover:underline">Connect a system</Link>
        <Link href={`/${slug}/data/imports`} className="text-brand hover:underline">Import a file</Link>
      </span>}
    >
      {children}
    </EmptyState>
  );
}

/** Operations pages default to the latest complete quarter: idle, MPG and detention need more than a month to compare. */
export function opsPeriodInput(sp: SP) {
  const p = periodInput(sp);
  return !p.period && !p.from && !p.end ? { ...p, period: "quarter" } : p;
}

export type Col<T> = {
  key: string; label: string; get: (r: T) => number | string | null; fmt?: (r: T) => React.ReactNode;
  help?: string; right?: boolean; tone?: (r: T) => "bad" | "good" | null;
};

/** A table sorted on the server by `sort` / `dir` in the URL. The first column is the row label. */
export function SortedTable<T>({ rows, cols, sp, base, keep, rowKey, defaultSort, footer, highlight, minWidth = 900, limit }: {
  rows: T[]; cols: Col<T>[]; sp: SP; base: string; keep: Record<string, string>; rowKey: (r: T) => string; defaultSort: string;
  footer?: React.ReactNode; highlight?: (r: T) => boolean; minWidth?: number;
  /** Show the first `limit` rows, with a link to all of them. */
  limit?: number;
}) {
  const sort = cols.some((c) => c.key === one(sp.sort)) ? one(sp.sort)! : defaultSort;
  const dir = one(sp.dir) === "asc" ? "asc" : "desc";
  const col = cols.find((c) => c.key === sort)!;
  const sorted = rows.slice().sort((a, b) => {
    const x = col.get(a), y = col.get(b);
    if (x == null) return 1;
    if (y == null) return -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return dir === "asc" ? c : -c;
  });
  const all = one(sp.all) === "1";
  const shown = limit && !all ? sorted.slice(0, limit) : sorted;
  const href = (k: string) => hrefWith(base, { ...keep, ...(all ? { all: "1" } : {}), sort: k, dir: sort === k && dir === "desc" ? "asc" : "desc" });
  return (
    <Card className="overflow-x-auto">
      <table className="num w-full text-sm" style={{ minWidth }}>
        <thead className="border-b border-border text-left text-xs text-muted">
          <tr>{cols.map((c, i) => <SortHeader key={c.key} active={sort === c.key} dir={dir} href={href(c.key)} title={c.help} right={c.right ?? i > 0} className={i === 0 ? "px-3" : undefined}>{c.label}</SortHeader>)}</tr>
        </thead>
        <tbody>
          {footer}
          {shown.map((r) => (
            <tr key={rowKey(r)} className={cn("border-b border-border last:border-0 hover:bg-surface-2", highlight?.(r) && "bg-bad/5")}>
              {cols.map((c, i) => {
                const tone = c.tone?.(r);
                return (
                  <td key={c.key} className={cn(i === 0 ? "px-3 py-1.5" : "px-2 py-1.5", (c.right ?? i > 0) && "text-right", tone === "bad" && "font-medium text-bad", tone === "good" && "text-good")}>
                    {c.fmt ? c.fmt(r) : (c.get(r) ?? "—")}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length < sorted.length && (
        <p className="border-t border-border px-3 py-2 text-xs text-muted">
          Showing {shown.length} of {sorted.length}. <Link href={hrefWith(base, { ...keep, sort, dir, all: "1" })} className="text-brand hover:underline">Show all</Link>
        </p>
      )}
    </Card>
  );
}
