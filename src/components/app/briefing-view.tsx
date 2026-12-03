/**
 * A stored Weekly Briefing as the app shows it, with the snapshot it was written from underneath, so any figure in
 * the text can be checked against its source.
 */
import Link from "next/link";
import { briefingContent, briefingSnapshot, type StoredBriefing } from "@/ai/briefing";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const TONE = { good: "text-good", bad: "text-bad", neutral: "text-muted" } as const;

export function BriefingView({ b, slug }: { b: StoredBriefing; slug: string }) {
  const c = briefingContent(b), s = briefingSnapshot(b);
  const base = `/${slug}`;
  const weekQs = `?period=week&end=${s.week.to}`;
  return (
    <div className="space-y-4">
      <Card>
        <CardBody className="space-y-3">
          <p className="text-xs text-muted">Week of {s.week.label}, compared with {s.previousWeek.label}</p>
          <h2 className="text-lg font-semibold leading-snug">{c.headline}</h2>
          <p>{c.summary}</p>
        </CardBody>
      </Card>

      <section aria-label="The week in numbers" className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {s.kpis.filter((k) => ["revenue", "loads", "revenue_per_mile", "cost_per_mile", "margin_per_mile", "net_margin", "deadhead_pct", "operating_ratio"].includes(k.key)).map((k) => (
          <Link key={k.key} href={`${base}${weekQs}`} className="rounded-lg border border-border bg-surface p-3 hover:border-brand/50">
            <p className="text-xs text-muted">{k.label}</p>
            <p className="num text-lg font-semibold">{k.value}</p>
            <p className={cn("num text-xs", TONE[k.tone])}>{k.change} <span className="text-muted">vs {k.previous}</span></p>
          </Link>
        ))}
      </section>

      <ol className="space-y-2">
        {c.findings.map((f, n) => (
          <li key={n} className="rounded-lg border border-border bg-surface p-4">
            <p className="font-medium">{n + 1}. {f.title}</p>
            <p className="mt-1 text-sm">{f.detail}</p>
            <p className="mt-1 text-sm"><span className="font-medium">Do: </span>{f.action}</p>
            {f.insightId && <Link href={`${base}/insights/${f.insightId}`} className="mt-2 inline-block text-sm font-medium text-brand">Evidence →</Link>}
          </li>
        ))}
      </ol>

      {c.watchList.length > 0 && (
        <Card>
          <CardHeader title="Watch next week" />
          <CardBody><ul className="list-disc space-y-1 pl-5 text-sm">{c.watchList.map((w, n) => <li key={n}>{w}</li>)}</ul></CardBody>
        </Card>
      )}

      <details className="rounded-lg border border-border bg-surface p-4 text-sm">
        <summary className="cursor-pointer font-medium">Where the numbers come from</summary>
        <p className="mt-2 text-muted">
          {b.generator === "ai" ? <>Written by Claude ({c.model}) from the snapshot below, then checked: every figure in the text appears in the snapshot.</> : <>Written from a template using the snapshot below{c.validation?.error ? ` (the language model was unavailable: ${c.validation.error})` : c.validation?.attempts ? " because the language model's text used figures that were not in the snapshot" : ""}.</>}
          {" "}Created {fmtDateTime(b.createdAt)}; data through {fmtDate(s.dataThrough)}.{b.emailedAt ? ` Emailed to ${b.emailedTo} people on ${fmtDateTime(b.emailedAt)}.` : ""}
        </p>
        <table className="mt-3 w-full">
          <thead className="text-left text-xs text-muted"><tr><th className="py-1 font-normal">Figure</th><th className="py-1 text-right font-normal">{s.week.label}</th><th className="py-1 text-right font-normal">{s.previousWeek.label}</th><th className="py-1 text-right font-normal">Change</th></tr></thead>
          <tbody>
            {s.kpis.map((k) => (
              <tr key={k.key} className="border-t border-border"><td className="py-1">{k.label}</td><td className="num py-1 text-right">{k.value}</td><td className="num py-1 text-right">{k.previous}</td><td className={cn("num py-1 text-right", TONE[k.tone])}>{k.change}</td></tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Insights given to the briefing ({s.openInsights.count} open, {s.openInsights.monthlyImpact} a month)</p>
        <ul className="mt-1 space-y-1">
          {s.insights.map((i) => (
            <li key={i.id}><Link href={`${base}/insights/${i.id}`} className="text-brand">{i.title}</Link> <span className="text-muted">· {i.impact}</span> {i.isNew && <Badge tone="brand">new</Badge>}</li>
          ))}
        </ul>
        {s.dataHealth && <p className="mt-3">Data Health {s.dataHealth.score}{s.dataHealth.problems.length ? `: ${s.dataHealth.problems.join("; ")}` : ""}.</p>}
        <p className="mt-2 text-muted">{s.estimatedCosts.join(". ")}.</p>
      </details>
    </div>
  );
}
