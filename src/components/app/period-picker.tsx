import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { latestComplete, nextRange, periodParams, previousRange, type Period, type PeriodKind } from "@/metrics/period";

export const hrefWith = (path: string, params: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
};

/** Week / month / quarter / custom, with previous and next. Plain links and a GET form: works without JavaScript. */
export function PeriodPicker({ path, period, asOf, keep = {} }: { path: string; period: Period; asOf: string; keep?: Record<string, string | undefined> }) {
  const kinds: { kind: Exclude<PeriodKind, "custom">; label: string }[] = [
    { kind: "week", label: "Week" }, { kind: "month", label: "Month" }, { kind: "quarter", label: "Quarter" },
  ];
  const prev = previousRange(period.kind, period.range);
  const next = nextRange(period.kind, period.range);
  const canNext = next.from <= asOf;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <div className="inline-flex rounded-md border border-border bg-surface p-0.5" role="group" aria-label="Period length">
        {kinds.map((k) => (
          <Link
            key={k.kind}
            href={hrefWith(path, { ...keep, ...periodParams(k.kind, latestComplete(k.kind, asOf)) })}
            className={cn("rounded px-2.5 py-1 text-xs font-medium", period.kind === k.kind ? "bg-brand text-brand-fg" : "text-muted hover:text-text")}
            aria-current={period.kind === k.kind ? "true" : undefined}
          >
            {k.label}
          </Link>
        ))}
      </div>
      <div className="inline-flex items-center gap-1">
        <Link href={hrefWith(path, { ...keep, ...periodParams(period.kind, prev) })} className="rounded-md border border-border bg-surface p-1 hover:bg-surface-2" aria-label="Previous period">
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <span className="min-w-36 text-center font-medium">{period.label}</span>
        {canNext ? (
          <Link href={hrefWith(path, { ...keep, ...periodParams(period.kind, next) })} className="rounded-md border border-border bg-surface p-1 hover:bg-surface-2" aria-label="Next period">
            <ChevronRight className="h-4 w-4" />
          </Link>
        ) : (
          <span className="rounded-md border border-border p-1 opacity-40" aria-hidden><ChevronRight className="h-4 w-4" /></span>
        )}
      </div>
      <details className="relative">
        <summary className="cursor-pointer list-none rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium text-muted hover:text-text">Custom…</summary>
        <form method="get" action={path} className="absolute right-0 z-20 mt-1 flex items-end gap-2 rounded-md border border-border bg-surface p-3 shadow-lg">
          {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
          <input type="hidden" name="period" value="custom" />
          <label className="text-xs text-muted">From<input type="date" name="from" defaultValue={period.range.from} max={asOf} className="mt-1 block rounded border border-border bg-surface px-2 py-1 text-sm text-text" required /></label>
          <label className="text-xs text-muted">To<input type="date" name="to" defaultValue={period.range.to} max={asOf} className="mt-1 block rounded border border-border bg-surface px-2 py-1 text-sm text-text" required /></label>
          <button className="rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-brand-fg">Apply</button>
        </form>
      </details>
    </div>
  );
}
