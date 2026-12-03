/**
 * Settings → Billing (PLAN.md 16.1): where the account stands (pilot, paid, past due, grace, read-only), the fleet
 * size that sets the plan, the plans with monthly and annual prices, and Stripe Checkout / billing portal.
 */
import { Check } from "lucide-react";
import { withOrg } from "@/db/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { orgAccess } from "@/billing/access";
import { ANNUAL_MONTHS_CHARGED, choosablePlans, GRACE_DAYS, PLAN_ORDER, PLANS, planForFleet, type Access } from "@/billing/plans";
import { fleetSize } from "@/billing/service";
import { stripeConfigured } from "@/billing/stripe";
import { fmtDate, fmtMoney } from "@/lib/format";
import { can } from "@/lib/permissions";
import { one, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { checkoutAction, portalAction } from "./actions";

export const metadata = { title: "Billing" };

function StateLine({ a, end }: { a: Access; end: Date | null }) {
  switch (a.state) {
    case "demo": return <p>The demo account has no billing.</p>;
    case "pilot": return <p><Badge tone="brand">Free pilot</Badge> <span className="ml-1">{a.daysLeft} days left. Every feature and support are included.</span></p>;
    case "paid": return <p><Badge tone="good">{PLANS[a.plan].name}</Badge> <span className="ml-1">{end ? `Paid through ${fmtDate(end)}.` : "Active."}</span></p>;
    case "past_due": return <p><Badge tone="warn">Payment due</Badge> <span className="ml-1">The last payment did not go through. Update the card in the billing portal.</span></p>;
    case "grace": return <p><Badge tone="warn">Pilot ended</Badge> <span className="ml-1">Everything keeps working for {a.daysLeft} more days, then the account becomes read-only.</span></p>;
    case "locked": return <p><Badge tone="bad">Read-only</Badge> <span className="ml-1">No plan for more than {GRACE_DAYS} days after the pilot. Numbers stay visible and exportable; data no longer updates. Choose a plan to switch it back on.</span></p>;
  }
}

export default async function BillingPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug, "admin");
  const access = orgAccess(ctx);
  const trucks = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => fleetSize(tx));
  const fit = planForFleet(trucks);
  const allowed = new Set(choosablePlans(trucks));
  const configured = stripeConfigured();
  const manage = can.grantOperatorAccess(ctx.role) && !ctx.viaOperatorGrant && !ctx.org.isDemo && configured;
  const current = access.state === "paid" || access.state === "past_due" ? access.plan : null;
  const checkout = one(sp.checkout);

  return (
    <div className="space-y-5">
      {checkout === "success" && <p role="status" className="rounded-md bg-good/10 p-3 text-sm text-good">Thank you. Your plan switches on as soon as Stripe confirms the payment, usually within a few seconds; refresh this page.</p>}
      {checkout === "cancelled" && <p className="rounded-md bg-surface-2 p-3 text-sm">Checkout was cancelled; nothing was charged.</p>}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Your plan" />
          <CardBody className="space-y-3 text-sm">
            <StateLine a={access} end={ctx.org.currentPeriodEnd} />
            <p className="text-muted">
              {trucks} active truck{trucks === 1 ? "" : "s"} in the last 30 days of data, which fits the <span className="font-medium text-text">{PLANS[fit].name}</span> plan.
              Plans are priced by fleet size; you can pick a larger plan for its features, not a smaller one. Unlimited users on every plan.
            </p>
            {ctx.org.subscriptionStatus === "manual" && <p className="text-muted">Billed by invoice. Contact us to change the plan.</p>}
            {!configured && <p className="rounded-md bg-surface-2 p-3">Online payment is not set up on this server yet. Contact us and we will invoice you; your pilot keeps running meanwhile.</p>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Payment and invoices" />
          <CardBody className="space-y-3 text-sm">
            {ctx.org.stripeCustomerId && manage ? (
              <form action={portalAction.bind(null, slug)}>
                <p className="mb-3 text-muted">Change the card, download invoices, switch between monthly and annual, or cancel, in Stripe&apos;s secure portal.</p>
                <Button variant="secondary">Open billing portal</Button>
              </form>
            ) : <p className="text-muted">Payments are handled by Stripe; Deep Cluster never sees your card number. Invoices appear here after the first payment.</p>}
          </CardBody>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {PLAN_ORDER.map((k) => {
          const p = PLANS[k];
          const ok = allowed.has(k);
          return (
            <div key={k} className={cn("flex flex-col rounded-lg border bg-surface p-4", k === fit ? "border-brand" : "border-border", !ok && "opacity-60")}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{p.name}</h3>
                {current === k ? <Badge tone="good">Current</Badge> : k === fit ? <Badge tone="brand">Fits your fleet</Badge> : null}
              </div>
              <p className="mt-1 text-xs text-muted">{p.maxTrucks ? `${p.minTrucks || 20}–${p.maxTrucks} trucks` : `${p.minTrucks}+ trucks`}</p>
              <p className="num mt-3 text-2xl font-semibold">{p.monthlyCents ? `${fmtMoney(p.monthlyCents)}` : "Quote"}<span className="text-sm font-normal text-muted">{p.monthlyCents ? " / month" : ""}</span></p>
              {p.monthlyCents && <p className="num text-xs text-muted">or {fmtMoney(p.monthlyCents * ANNUAL_MONTHS_CHARGED)} / year (two months free)</p>}
              <p className="mt-3 flex-1 text-sm"><Check className="mr-1 inline h-4 w-4 text-good" aria-hidden />{p.blurb}</p>
              {k === "enterprise" ? (
                <a href="mailto:sales@deepcluster.app?subject=Enterprise%20plan" className="mt-4 text-sm font-medium text-brand hover:underline">Contact us</a>
              ) : manage && ok && current !== k ? (
                <form action={checkoutAction.bind(null, slug)} className="mt-4 flex gap-2">
                  <input type="hidden" name="plan" value={k} />
                  <Button name="interval" value="month" size="sm">Monthly</Button>
                  <Button name="interval" value="year" size="sm" variant="secondary">Annual</Button>
                </form>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted">Prices in US dollars, before any sales tax. Support, including done-for-you set-up of your connections, is included on every plan.</p>
    </div>
  );
}
