/** Billing notices: the banner across the app and the card shown in place of a feature the plan does not include. */
import Link from "next/link";
import { EmptyState } from "@/components/ui/card";
import { FEATURE_LABEL, GRACE_DAYS, PLANS, planWith, type Access, type Feature } from "@/billing/plans";

export function BillingBanner({ access, slug, canManage }: { access: Access; slug: string; canManage: boolean }) {
  const link = canManage ? <Link href={`/${slug}/settings/billing`} className="font-medium underline">Choose a plan</Link> : <span>Ask an owner or admin to choose a plan.</span>;
  if (access.state === "pilot" && access.daysLeft <= 14) return <div className="bg-brand/10 px-4 py-1.5 text-center text-xs text-brand">Your free pilot ends in {access.daysLeft} day{access.daysLeft === 1 ? "" : "s"}. {link}</div>;
  if (access.state === "grace") return <div className="bg-warn/15 px-4 py-1.5 text-center text-xs text-warn">The free pilot has ended. Everything keeps working for {access.daysLeft} more day{access.daysLeft === 1 ? "" : "s"}, then the account becomes read-only. {link}</div>;
  if (access.state === "past_due") return <div className="bg-warn/15 px-4 py-1.5 text-center text-xs text-warn">The last payment did not go through. {canManage ? <Link href={`/${slug}/settings/billing`} className="font-medium underline">Update the payment method</Link> : "Ask an owner or admin to update the payment method."}</div>;
  if (access.state === "locked") return <div className="bg-bad/10 px-4 py-1.5 text-center text-xs text-bad">Read-only: the pilot ended more than {GRACE_DAYS} days ago. Your numbers are still here; data no longer updates. {link}</div>;
  return null;
}

/** Shown instead of a page whose feature the plan does not include. */
export function FeatureLocked({ feature, slug, title }: { feature: Feature; slug: string; title: string }) {
  const plan = PLANS[planWith(feature)];
  return (
    <EmptyState title={`${title} is part of the ${plan.name} plan`} action={<Link href={`/${slug}/settings/billing`} className="text-sm font-medium text-brand underline">See plans</Link>}>
      {FEATURE_LABEL[feature]} is included from {plan.name} upwards. Your data is kept: change plan and it is here straight away.
    </EmptyState>
  );
}
