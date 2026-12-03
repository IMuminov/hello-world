/**
 * Stripe webhook (PLAN.md 16.1). Verifies the Stripe-Signature over the raw body with STRIPE_WEBHOOK_SECRET, then
 * applies the event (src/billing/service.ts). Subscribe the endpoint to checkout.session.completed,
 * customer.subscription.created / updated / deleted and invoice.payment_failed, with the API version pinned in
 * src/billing/stripe.ts. Answers 400 for a bad signature (Stripe retries) and 200 once the event is stored.
 */
import { handleStripeEvent } from "@/billing/service";
import { verifyWebhook } from "@/billing/stripe";

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "billing not configured" }, { status: 503 });
  const raw = await req.text();
  let event;
  try { event = verifyWebhook(raw, req.headers.get("stripe-signature"), secret); }
  catch (e) { return Response.json({ error: (e as Error).message }, { status: 400 }); }
  const r = await handleStripeEvent(event);
  return Response.json({ received: true, applied: r.applied });
}
