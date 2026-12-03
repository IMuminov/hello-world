import Link from "next/link";
import { Logo } from "@/components/app/logo";
import { buttonVariants } from "@/components/ui/button";
import { getSession } from "@/lib/auth";

const FEATURES = [
  ["Profit by load, lane, customer, truck and driver", "One consistent margin model across your dispatch, ELD, fuel card and accounting data — with every number traceable to the loads behind it."],
  ["Where to send the truck next", "Lane scorecards and destination value: what happens after you deliver — how long trucks wait, how far they run empty, what the next load pays."],
  ["Findings in dollars, every Monday", "A one-page weekly briefing: the biggest leaks, what each one costs per month, and what to change."],
  ["Ask in plain English", "“Which customers had the worst margin per mile last quarter?” Answers come from the same numbers as your dashboards."],
  ["Connects to what you already run", "Any dispatch system, ELD, fuel card or accounting package — by file, scheduled email report or direct connection. Set it up yourself or have us do it."],
  ["Free for three months", "Full features during the pilot, with support included. No credit card to start."],
];

export default async function Home() {
  const session = await getSession();
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Logo />
        <nav className="flex items-center gap-2">
          {session ? (
            <Link href="/app" className={buttonVariants({})}>Open app</Link>
          ) : (
            <>
              <Link href="/sign-in" className={buttonVariants({ variant: "ghost" })}>Sign in</Link>
              <Link href="/sign-up" className={buttonVariants({})}>Start free pilot</Link>
            </>
          )}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-6">
        <section className="py-16 md:py-24">
          <p className="text-sm font-medium text-brand">Analytics and AI for trucking carriers</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight md:text-5xl">Know which lanes, customers and trucks actually make you money.</h1>
          <p className="mt-5 max-w-2xl text-lg text-muted">
            Deep Cluster joins the data scattered across your dispatch system, ELD, fuel cards and accounting, computes one set of numbers you can trust, and tells you — in dollars — what to change this week.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/sign-up" className={buttonVariants({ size: "lg" })}>Start the free 3-month pilot</Link>
            <Link href="/sign-up?demo=1" className={buttonVariants({ size: "lg", variant: "secondary" })}>Explore the demo fleet</Link>
          </div>
        </section>
        <section className="grid gap-4 pb-20 md:grid-cols-3">
          {FEATURES.map(([t, d]) => (
            <div key={t} className="rounded-lg border border-border bg-surface p-5">
              <h3 className="font-semibold">{t}</h3>
              <p className="mt-2 text-sm text-muted">{d}</p>
            </div>
          ))}
        </section>
      </main>
      <footer className="border-t border-border py-8 text-center text-xs text-muted">© {new Date().getFullYear()} Deep Cluster LLC</footer>
    </div>
  );
}
