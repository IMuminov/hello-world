import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import type { Delta } from "@/lib/metric-format";
import { cn } from "@/lib/utils";

export function DeltaText({ d }: { d: Delta | null }) {
  if (!d) return <span className="text-muted">No comparison</span>;
  const Icon = d.direction === "up" ? ArrowUpRight : d.direction === "down" ? ArrowDownRight : ArrowRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-medium", d.tone === "good" ? "text-good" : d.tone === "bad" ? "text-bad" : "text-muted")}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {d.text}
      <span className="sr-only">{d.tone === "good" ? " (better)" : d.tone === "bad" ? " (worse)" : ""}</span>
    </span>
  );
}

/** A headline number with its change against the comparison period. Links through when given an href. */
export function Kpi({ title, value, delta, previous, help, href }: { title: string; value: string; delta: Delta | null; previous: string; help: string; href?: string }) {
  const body = (
    <>
      <p className="text-xs text-muted">{title}</p>
      <p className="num mt-1 text-2xl font-semibold tracking-tight">{value}</p>
      <p className="mt-1 text-xs"><DeltaText d={delta} /></p>
      <p className="num mt-0.5 text-[11px] text-muted">{previous}</p>
    </>
  );
  const cls = "group rounded-lg border border-border bg-surface p-3";
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:border-brand/50")} title={help}>{body}</Link>
  ) : (
    <div className={cls} title={help}>{body}</div>
  );
}
