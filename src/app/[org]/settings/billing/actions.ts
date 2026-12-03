"use server";
/**
 * Settings → Billing actions: start a Stripe Checkout for a plan, or open the Stripe billing portal (card, invoices,
 * cancellation). Owners and admins only, never an operator acting under a grant: paying is the customer's decision.
 */
import { redirect } from "next/navigation";
import { z } from "zod";
import { withOrg } from "@/db/client";
import { choosablePlans } from "@/billing/plans";
import { fleetSize, portalUrl, startCheckout } from "@/billing/service";
import { stripeConfigured } from "@/billing/stripe";
import { can } from "@/lib/permissions";
import { requireOrg, requireUser } from "@/lib/tenant";

async function billingCtx(slug: string) {
  const ctx = await requireOrg(slug);
  if (ctx.org.isDemo) throw new Error("The demo account has no billing.");
  if (ctx.viaOperatorGrant) throw new Error("Only the customer can choose a plan or change billing.");
  if (!can.grantOperatorAccess(ctx.role)) throw new Error("Only owners and admins can manage billing.");
  if (!stripeConfigured()) throw new Error("Online billing is not set up yet: contact us and we will invoice you.");
  return ctx;
}

export async function checkoutAction(slug: string, form: FormData) {
  const ctx = await billingCtx(slug);
  const { plan, interval } = z.object({ plan: z.enum(["starter", "growth", "scale"]), interval: z.enum(["month", "year"]) }).parse(Object.fromEntries(form));
  const trucks = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, (tx) => fleetSize(tx));
  if (!choosablePlans(trucks).includes(plan)) throw new Error(`With ${trucks} active trucks the plan starts at a larger size.`);
  const u = await requireUser();
  const url = await startCheckout(ctx.org, { plan, interval, email: u.email, userId: ctx.userId });
  redirect(url);
}

export async function portalAction(slug: string) {
  const ctx = await billingCtx(slug);
  redirect(await portalUrl(ctx.org));
}
