import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { Kpi } from "@/components/app/kpi";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { fmtMoney } from "@/lib/format";
import { fmtDelta, fmtMetric } from "@/lib/metric-format";
import { demoShowcase } from "@/lib/showcase";
import { getMetric } from "@/metrics/definitions";

const FEATURES = [
  ["Profit by load, lane, customer, truck and driver", "One margin model across your dispatch, ELD, fuel card and accounting data, with every number traceable to the loads behind it."],
  ["Where to send the truck next", "Lane scorecards and destination value: what happens after you deliver, how long trucks wait, how far they run empty and what the next load pays."],
  ["Findings in dollars, every Monday", "A one-page weekly briefing: the biggest leaks, what each one costs per month, and what to change."],
  ["Ask in plain English", "“Which customers had the worst margin per mile last quarter?” Answers come from the same numbers as your dashboards."],
  ["Connects to what you already run", "Any dispatch system, ELD, fuel card or accounting package, by file, scheduled email report or direct connection. Set it up yourself or have us do it."],
  ["Free for three months", "Every feature during the pilot, with support included. No credit card to start."],
];

const STEPS = [
  ["Upload a load export", "A CSV or Excel export from your dispatch system. We suggest the column mapping and show every row's problems before anything is saved."],
  ["Check the data and costs", "The Data Health Check scores your data and says what to fix. Confirm the cost assumptions (or keep the defaults until your fuel and ELD data arrive)."],
  ["Read your first briefing", "Within minutes: margins by lane, customer and truck, and the findings with their dollar figures. Then a new briefing every Monday."],
  ["Connect the rest", "Add ELD, fuel cards and accounting when you are ready, yourself or with our help. Each one unlocks more findings."],
];

export default async function Home() {
  const demo = await demoShowcase();
  return (
    <div className="mx-auto max-w-6xl px-6">
      <section className="py-16 md:py-20">
        <p className="text-sm font-medium text-brand">Analytics and AI for trucking carriers</p>
        <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight md:text-5xl">Know which lanes, customers and trucks actually make you money.</h1>
        <p className="mt-5 max-w-2xl text-lg text-muted">
          Deep Cluster joins the data scattered across your dispatch system, ELD, fuel cards and accounting, computes one set of numbers you can trust, and tells you, in dollars, what to change this week.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link href="/sign-up" className={buttonVariants({ size: "lg" })}>Start the free 3-month pilot</Link>
          <Link href="/sign-up?demo=1" className={buttonVariants({ size: "lg", variant: "secondary" })}>Explore the demo fleet</Link>
        </div>
        <p className="mt-3 text-sm text-muted">For US truckload carriers with 20 to 500 trucks. No credit card. Works with whatever systems you run.</p>
      </section>

      {demo && (
        <section aria-labelledby="live-demo" className="mb-16 rounded-xl border border-border bg-surface p-5 md:p-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <Badge tone="brand">Live demo</Badge>
              <h2 id="live-demo" className="mt-2 text-xl font-semibold tracking-tight">A {demo.trucks ? `${Math.round(demo.trucks)}-truck` : "mid-size"} carrier, {demo.periodLabel}</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted">These figures come straight from the app, computed from the demo fleet&apos;s synthetic loads, fuel and ELD data, the same way they would be from yours.</p>
            </div>
            <Link href="/sign-up?demo=1" className={buttonVariants({ variant: "secondary" })}>Open the full demo <ArrowRight className="h-4 w-4" /></Link>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            {demo.tiles.map((t) => {
              const m = getMetric(t.metric);
              return <Kpi key={t.metric} title={m.label} value={fmtMetric(m.unit, t.value)} delta={fmtDelta(m.unit, m.better, t.value, t.previous)} previous={`Month before: ${fmtMetric(m.unit, t.previous)}`} help={m.description} />;
            })}
          </div>
          {demo.findings.length > 0 && (
            <div className="mt-5">
              <p className="text-sm font-medium">What the Insight Engine found: about {fmtMoney(demo.monthlyTotalCents)} a month in open findings</p>
              <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
                {demo.findings.map((f) => (
                  <li key={f.title} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm">
                    <span>{f.title}</span>
                    <span className="num font-medium">{f.impact}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="grid gap-4 pb-16 md:grid-cols-3">
        {FEATURES.map(([t, d]) => (
          <div key={t} className="rounded-lg border border-border bg-surface p-5">
            <h3 className="font-semibold">{t}</h3>
            <p className="mt-2 text-sm text-muted">{d}</p>
          </div>
        ))}
      </section>

      <section id="how-it-works" className="scroll-mt-6 pb-16">
        <h2 className="text-2xl font-semibold tracking-tight">From sign-up to your first briefing in an afternoon</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-4">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="rounded-lg border border-border bg-surface p-5">
              <span className="num text-sm font-semibold text-brand">{i + 1}</span>
              <h3 className="mt-1 font-semibold">{t}</h3>
              <p className="mt-2 text-sm text-muted">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="mb-20 grid gap-6 rounded-xl border border-border bg-surface p-6 md:grid-cols-2">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">Not another dispatch system</h2>
          <p className="mt-2 text-sm text-muted">Deep Cluster sits on top of the systems you already run. Your dispatchers keep working where they work today; nobody types anything twice.</p>
        </div>
        <ul className="space-y-2 text-sm">
          {["Read-only access to your systems", "Your data is isolated in the database itself, not only in the app", "Export or delete everything at any time", "Support and done-for-you set-up included in every plan"].map((x) => (
            <li key={x} className="flex gap-2"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-brand" aria-hidden />{x}</li>
          ))}
        </ul>
        <div className="flex flex-wrap gap-3 md:col-span-2">
          <Link href="/sign-up" className={buttonVariants({})}>Start the free pilot</Link>
          <Link href="/pricing" className={buttonVariants({ variant: "secondary" })}>See pricing</Link>
          <Link href="/security" className={buttonVariants({ variant: "ghost" })}>How we protect your data</Link>
        </div>
      </section>
    </div>
  );
}
