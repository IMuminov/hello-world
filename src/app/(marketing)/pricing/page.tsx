import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ANNUAL_MONTHS_CHARGED, FEATURE_LABEL, GRACE_DAYS, PILOT_DAYS, PLAN_ORDER, PLANS, priceCents, type Feature } from "@/billing/plans";
import { fmtMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SUPPORT_EMAIL, SUPPORT_RESPONSE } from "@/content/site";

export const metadata = { title: "Pricing", description: "Priced by fleet size, with a free three-month pilot on every plan. Unlimited users, support and set-up included." };

const fleet = (min: number, max: number | null) => (max == null ? `${min - 1}+ trucks` : min === 0 ? `Up to ${max} trucks` : `${min}–${max} trucks`);

const ROWS: { label: string; plans: Record<string, boolean | string> }[] = [
  { label: "Overview, Profitability and Lanes", plans: { starter: true, growth: true, scale: true, enterprise: true } },
  { label: "Insights and the Weekly Briefing", plans: { starter: true, growth: true, scale: true, enterprise: true } },
  { label: "File imports, email file drops and Google Sheets", plans: { starter: true, growth: true, scale: true, enterprise: true } },
  ...(["copilot", "direct_connections", "operations"] as Feature[]).map((f) => ({
    label: FEATURE_LABEL[f],
    plans: Object.fromEntries(PLAN_ORDER.map((k) => [k, PLANS[k].features.includes(f)])),
  })),
  { label: "Unlimited users", plans: { starter: true, growth: true, scale: true, enterprise: true } },
  { label: "Done-for-you set-up", plans: { starter: true, growth: true, scale: true, enterprise: true } },
  { label: "Support reply target", plans: { starter: SUPPORT_RESPONSE.standard, growth: SUPPORT_RESPONSE.standard, scale: SUPPORT_RESPONSE.priority, enterprise: `${SUPPORT_RESPONSE.priority}, named contact` } },
  { label: "Custom integrations and SSO", plans: { starter: false, growth: false, scale: false, enterprise: true } },
];

const FAQ = [
  ["What happens after the free pilot?", `The pilot lasts ${PILOT_DAYS} days with every feature. We email you a month before it ends. If you do not choose a plan, everything keeps working for ${GRACE_DAYS} more days, then the account becomes read-only: your numbers, insights and briefings stay visible and exportable, but imports, syncs and new briefings stop until you choose a plan. Nothing is deleted, and you are never charged without choosing a plan.`],
  ["How is fleet size counted?", "By the trucks that moved or ran a load in your last 30 days of data (or, without that, the trucks marked active). You can choose a higher plan for its features, not a lower one than your fleet size."],
  ["Is there a discount for paying yearly?", `Yes: a year costs ${ANNUAL_MONTHS_CHARGED} months' price.`],
  ["Do you charge for set-up or support?", "No. Help with connections, column mappings and questions about the numbers is included, and we will set up your integrations for you if you prefer."],
  ["Can we pay by invoice?", `Yes, for annual plans. Write to ${SUPPORT_EMAIL}.`],
  ["Can we cancel?", "Yes, at any time from Settings → Billing. A cancelled plan runs to the end of the period you paid for. You can download all your data and delete your account whenever you want."],
];

export default function Pricing() {
  return (
    <div className="mx-auto max-w-6xl px-6 py-14">
      <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">Priced by fleet size. Free for the first three months.</h1>
      <p className="mt-3 max-w-2xl text-muted">Every plan starts with a {PILOT_DAYS}-day pilot with all features and no credit card. Unlimited users on every plan; support and set-up included.</p>

      <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {PLAN_ORDER.map((k) => {
          const p = PLANS[k];
          const m = priceCents(k, "month");
          const y = priceCents(k, "year");
          return (
            <div key={k} className={cn("flex flex-col rounded-lg border bg-surface p-5", k === "growth" ? "border-brand" : "border-border")}>
              <p className="text-sm font-medium text-muted">{fleet(p.minTrucks, p.maxTrucks)}</p>
              <h2 className="mt-1 text-xl font-semibold">{p.name}</h2>
              <p className="mt-3">
                {m == null ? <span className="text-2xl font-semibold">By quote</span> : <><span className="num text-3xl font-semibold">{fmtMoney(m)}</span><span className="text-sm text-muted"> / month</span></>}
              </p>
              <p className="mt-1 text-xs text-muted">{y == null ? "Annual contract" : `or ${fmtMoney(y)} a year`}</p>
              <p className="mt-4 flex-1 text-sm text-muted">{p.blurb}</p>
              {m == null
                ? <a href={`mailto:${SUPPORT_EMAIL}?subject=Enterprise%20plan`} className={cn(buttonVariants({ variant: "secondary" }), "mt-5")}>Talk to us</a>
                : <Link href="/sign-up" className={cn(buttonVariants({ variant: k === "growth" ? "primary" : "secondary" }), "mt-5")}>Start free pilot</Link>}
            </div>
          );
        })}
      </div>

      <div className="mt-12 overflow-x-auto rounded-lg border border-border bg-surface">
        <table className="w-full min-w-[720px] text-sm">
          <caption className="sr-only">What each plan includes</caption>
          <thead><tr className="text-left"><th className="px-4 py-3 font-medium">Included</th>{PLAN_ORDER.map((k) => <th key={k} className="px-4 py-3 font-medium">{PLANS[k].name}</th>)}</tr></thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.label} className="border-t border-border">
                <td className="px-4 py-2.5">{r.label}</td>
                {PLAN_ORDER.map((k) => {
                  const v = r.plans[k];
                  return (
                    <td key={k} className="px-4 py-2.5">
                      {v === true ? <><Check className="h-4 w-4 text-brand" aria-hidden /><span className="sr-only">Included</span></>
                        : v === false ? <><Minus className="h-4 w-4 text-muted" aria-hidden /><span className="sr-only">Not included</span></>
                        : <span className="text-muted">{v}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-14 max-w-3xl">
        <h2 className="text-xl font-semibold tracking-tight">Questions</h2>
        <dl className="mt-4 space-y-5">
          {FAQ.map(([q, a]) => (
            <div key={q}>
              <dt className="font-medium">{q}</dt>
              <dd className="mt-1 text-sm text-muted">{a}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
