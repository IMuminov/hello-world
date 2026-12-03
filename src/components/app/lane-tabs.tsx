import Link from "next/link";
import { cn } from "@/lib/utils";

export type LaneTab = "lanes" | "destinations" | "map" | "evaluate";
const TABS: [LaneTab, string, string][] = [
  ["lanes", "", "Lanes"],
  ["destinations", "/destinations", "Destinations"],
  ["map", "/map", "Network map"],
  ["evaluate", "/evaluate", "Load evaluator"],
];

/** Lane Intelligence sub-navigation (PLAN.md 5.4). `query` carries the selected period. */
export function LaneTabs({ slug, active, query = {} }: { slug: string; active: LaneTab; query?: Record<string, string> }) {
  const qs = new URLSearchParams(query).toString();
  return (
    <nav className="mb-4 flex gap-1 overflow-x-auto border-b border-border text-sm" aria-label="Lane Intelligence">
      {TABS.map(([k, path, label]) => (
        <Link key={k} href={`/${slug}/profitability/lanes${path}${qs ? `?${qs}` : ""}`} aria-current={active === k ? "page" : undefined}
          className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2", active === k ? "border-brand font-medium text-brand" : "border-transparent text-muted hover:text-text")}>
          {label}
        </Link>
      ))}
    </nav>
  );
}
