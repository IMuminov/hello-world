import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { CATEGORY_LABEL, SEVERITY_TONE, STATUS_LABEL, impactText, type InsightRow } from "@/insights/display";
import { savingsRealised } from "@/insights/engine";
import type { Category, Severity } from "@/insights/types";
import { fmtDate, fmtMoney } from "@/lib/format";

/** One insight in a list: badges, title, summary, action and its dollar figure. Links to the detail page. */
export function InsightItem({ i, href }: { i: InsightRow; href: string }) {
  const realised = savingsRealised(i);
  return (
    <li>
      <Link href={href} className="flex items-start justify-between gap-4 rounded-lg border border-border bg-surface p-4 hover:border-brand/50">
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge tone={SEVERITY_TONE[i.severity as Severity] ?? "neutral"}>{i.severity}</Badge>
            <Badge>{CATEGORY_LABEL[i.category as Category] ?? i.category}</Badge>
            {i.status !== "open" && <Badge tone="brand">{STATUS_LABEL[i.status]}</Badge>}
            {i.resolvedAt && <Badge tone="good">No longer found</Badge>}
            {i.usesEstimatedCosts && <Badge tone="warn" title="Margins include fixed costs from the cost model">Estimated costs</Badge>}
            <span className="text-xs text-muted">{i.confidence} confidence · first seen {fmtDate(i.firstSeenAt)}</span>
          </div>
          <p className="font-medium">{i.title}</p>
          <p className="mt-0.5 text-sm text-muted">{i.summary}</p>
          <p className="mt-1 text-sm"><span className="font-medium">Do: </span>{i.action}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="num whitespace-nowrap font-semibold">{impactText(i, true)}</p>
          {realised != null && <p className="num text-xs text-good">{fmtMoney(realised)}/mo saved</p>}
        </div>
      </Link>
    </li>
  );
}
