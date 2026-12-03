/**
 * A small Stripe client over fetch (no SDK): customers, Checkout Sessions for subscriptions, Billing Portal
 * sessions, cancellation and webhook signature checks. Requests are form-encoded with the API version pinned, so
 * response shapes do not change under us; set the same version on the webhook endpoint in the Stripe dashboard.
 * Configured by STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET; without them billing shows "not configured".
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const STRIPE_API = "https://api.stripe.com/v1";
export const STRIPE_VERSION = "2026-11-18.endive";
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export type StripeFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const stripeConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);

export class StripeError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Stripe's form encoding: nested objects and arrays as a[b][0][c]=v. */
export function formEncode(obj: Record<string, unknown>, prefix = ""): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => out.push(...(typeof x === "object" && x ? formEncode(x as Record<string, unknown>, `${key}[${i}]`) : [`${encodeURIComponent(`${key}[${i}]`)}=${encodeURIComponent(String(x))}`])));
    else if (typeof v === "object") out.push(...formEncode(v as Record<string, unknown>, key));
    else out.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return out;
}

export function stripeClient(opts: { key?: string; fetch?: StripeFetch } = {}) {
  const key = opts.key ?? process.env.STRIPE_SECRET_KEY;
  const f = opts.fetch ?? (fetch as unknown as StripeFetch);
  async function call<T>(method: "GET" | "POST" | "DELETE", path: string, params?: Record<string, unknown>, idempotencyKey?: string): Promise<T> {
    if (!key) throw new StripeError("Billing is not configured on this server.", 0);
    const body = params ? formEncode(params).join("&") : undefined;
    const r = await f(`${STRIPE_API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`, "stripe-version": STRIPE_VERSION, "content-type": "application/x-www-form-urlencoded",
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body,
    });
    const json = (await r.json()) as T & { error?: { message?: string } };
    if (!r.ok) throw new StripeError(json.error?.message ?? `Stripe returned HTTP ${r.status}`, r.status);
    return json;
  }
  return {
    createCustomer: (p: { name: string; email?: string | null; orgId: string }) =>
      call<{ id: string }>("POST", "/customers", { name: p.name, email: p.email ?? undefined, metadata: { org_id: p.orgId } }, `customer-${p.orgId}`),
    createCheckout: (p: { customer: string; orgId: string; plan: string; interval: "month" | "year"; unitAmount: number; productName: string; successUrl: string; cancelUrl: string }) =>
      call<{ id: string; url: string }>("POST", "/checkout/sessions", {
        mode: "subscription", customer: p.customer, client_reference_id: p.orgId,
        line_items: [{ quantity: 1, price_data: { currency: "usd", unit_amount: p.unitAmount, recurring: { interval: p.interval }, product_data: { name: p.productName } } }],
        success_url: p.successUrl, cancel_url: p.cancelUrl, allow_promotion_codes: true,
        metadata: { org_id: p.orgId, plan: p.plan },
        subscription_data: { metadata: { org_id: p.orgId, plan: p.plan } },
      }),
    portal: (p: { customer: string; returnUrl: string }) => call<{ url: string }>("POST", "/billing_portal/sessions", { customer: p.customer, return_url: p.returnUrl }),
    cancelNow: (subscriptionId: string) => call<{ id: string; status: string }>("DELETE", `/subscriptions/${subscriptionId}`),
  };
}

/**
 * Verify a Stripe-Signature header ("t=…,v1=…[,v1=…]") over the raw body: HMAC-SHA256 of `${t}.${body}` with the
 * endpoint secret, any v1 matching, timestamp within the tolerance. Returns the parsed event or throws.
 */
export function verifyWebhook<T = StripeEvent>(rawBody: string, header: string | null, secret: string, now = Date.now()): T {
  if (!header) throw new Error("Missing Stripe-Signature header");
  let t: number | null = null;
  const sigs: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    const k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === "t") t = Number(v);
    else if (k === "v1") sigs.push(v);
  }
  if (!t || !Number.isFinite(t) || !sigs.length) throw new Error("Malformed Stripe-Signature header");
  if (Math.abs(now / 1000 - t) > WEBHOOK_TOLERANCE_SECONDS) throw new Error("Stripe signature timestamp outside the tolerance");
  const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex"));
  const ok = sigs.some((s) => { const b = Buffer.from(s); return b.length === expected.length && timingSafeEqual(b, expected); });
  if (!ok) throw new Error("Stripe signature does not match");
  return JSON.parse(rawBody) as T;
}

/** Sign a payload the way Stripe does (tests, and local webhook replay). */
export function signWebhook(rawBody: string, secret: string, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex")}`;
}

export type StripeEvent = { id: string; type: string; data: { object: Record<string, unknown> } };
export type StripeSubscription = {
  id: string; customer: string; status: string; metadata?: Record<string, string>; cancel_at?: number | null;
  items?: { data?: { current_period_end?: number; price?: { recurring?: { interval?: string } } }[] };
};
