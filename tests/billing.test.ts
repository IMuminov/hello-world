/**
 * M7 (part 1): plans and access rules, the Stripe client and webhook (signatures, idempotency, current field
 * locations), read-only accounts, pilot reminders, the first briefing right after the first data, the getting-started
 * checklist, the data export and deleting an organisation.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import JSZip from "jszip";
import { eq, sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { auditLog, briefings, integrations, memberships, organizations } from "@/db/schema";
import { systemDb, systemSql } from "@/db/system";
import { POST as stripeWebhook } from "@/app/api/billing/stripe/route";
import { maybeFirstBriefing } from "@/ai/first-briefing";
import { accessOf, canWrite, choosablePlans, hasFeature, planForFleet, priceCents, type BillingFields } from "@/billing/plans";
import { handleStripeEvent, sendPilotReminders, startCheckout } from "@/billing/service";
import { formEncode, signWebhook, verifyWebhook, type StripeFetch } from "@/billing/stripe";
import { dueIntegrations, receiveFiles, syncIntegration } from "@/integrations/run";
import { newInboundToken } from "@/integrations/file-drop";
import { exportOrganization } from "@/lib/data-export";
import { gettingStarted } from "@/lib/onboarding";
import { deleteOrganization } from "@/lib/org-deletion";
import type { Email } from "@/lib/email";
import { generateDemo } from "@demo/generate";
import { seedDemo } from "@demo/seed";

const DAY = 86_400_000;
const NOW = new Date("2026-12-03T15:00:00Z");
const base: BillingFields = { plan: "pilot", isDemo: false, pilotEndsAt: new Date(NOW.getTime() + 10 * DAY), subscriptionStatus: null, currentPeriodEnd: null };

async function newOrg(name: string, extra: Partial<typeof organizations.$inferInsert> = {}) {
  const [o] = await systemDb.insert(organizations).values({ name, slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${Date.now()}-${Math.round(Math.random() * 1e6)}`, ...extra }).returning();
  return o!;
}
async function newUser(tag: string) {
  const id = `u-${tag}-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  await systemSql`insert into "user" (id, name, email) values (${id}, ${tag}, ${`${id}@example.com`})`;
  return id;
}

let seededOrg: string;
beforeAll(async () => {
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
  const ds = generateDemo({ trucks: 12, months: 3, end: "2026-05-31", seed: 777 });
  seededOrg = (await seedDemo(ds, { slug: "billing-test", briefing: false })).orgId;
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("plans and access", () => {
  it("prices by fleet size, upward choice only, annual at ten months", () => {
    expect([10, 50, 51, 150, 151, 300, 301].map(planForFleet)).toEqual(["starter", "starter", "growth", "growth", "scale", "scale", "enterprise"]);
    expect(choosablePlans(80)).toEqual(["growth", "scale", "enterprise"]);
    expect(priceCents("growth", "month")).toBe(149_900);
    expect(priceCents("growth", "year")).toBe(1_499_000);
    expect(priceCents("enterprise", "year")).toBeNull();
  });

  it("pilot, paid, past due, grace and read-only", () => {
    expect(accessOf(base, NOW)).toEqual({ state: "pilot", daysLeft: 10 });
    const ended = { ...base, pilotEndsAt: new Date(NOW.getTime() - 3 * DAY) };
    expect(accessOf(ended, NOW)).toMatchObject({ state: "grace", daysLeft: 11 });
    const locked = { ...base, pilotEndsAt: new Date(NOW.getTime() - 20 * DAY) };
    expect(accessOf(locked, NOW)).toMatchObject({ state: "locked" });
    expect(canWrite(accessOf(locked, NOW))).toBe(false);
    expect(accessOf({ ...locked, plan: "starter", subscriptionStatus: "active" }, NOW)).toEqual({ state: "paid", plan: "starter" });
    expect(accessOf({ ...locked, plan: "growth", subscriptionStatus: "past_due" }, NOW)).toEqual({ state: "past_due", plan: "growth" });
    // Cancelled: runs to the end of the paid period, then grace, then read-only.
    const cancelled = { ...locked, plan: "growth", subscriptionStatus: "canceled", currentPeriodEnd: new Date(NOW.getTime() + DAY) };
    expect(accessOf(cancelled, NOW).state).toBe("paid");
    expect(accessOf({ ...cancelled, currentPeriodEnd: new Date(NOW.getTime() - DAY) }, NOW).state).toBe("grace");
    expect(accessOf({ ...locked, plan: "scale", subscriptionStatus: "manual", currentPeriodEnd: new Date(NOW.getTime() + 30 * DAY) }, NOW)).toEqual({ state: "paid", plan: "scale" });
    expect(accessOf({ ...base, isDemo: true }, NOW)).toEqual({ state: "demo" });
  });

  it("features follow the plan; the pilot includes everything", () => {
    expect(hasFeature({ state: "pilot", daysLeft: 3 }, "copilot")).toBe(true);
    expect(hasFeature({ state: "paid", plan: "starter" }, "copilot")).toBe(false);
    expect(hasFeature({ state: "paid", plan: "starter" }, "operations")).toBe(false);
    expect(hasFeature({ state: "paid", plan: "growth" }, "direct_connections")).toBe(true);
    expect(hasFeature({ state: "locked", plan: "growth" }, "copilot")).toBe(false);
  });
});

describe("Stripe client and webhook", () => {
  it("form-encodes nested parameters the way Stripe expects", () => {
    expect(decodeURIComponent(formEncode({ a: 1, line_items: [{ price_data: { recurring: { interval: "month" } } }], metadata: { org_id: "x" }, skip: undefined }).join("&")))
      .toBe("a=1&line_items[0][price_data][recurring][interval]=month&metadata[org_id]=x");
  });

  it("verifies signatures: any v1 matches, wrong secret and old timestamps fail", () => {
    const body = JSON.stringify({ id: "evt_1", type: "x", data: { object: {} } });
    const t = Math.floor(NOW.getTime() / 1000);
    const header = signWebhook(body, "whsec_a", t);
    expect(verifyWebhook(body, header, "whsec_a", NOW.getTime())).toMatchObject({ id: "evt_1" });
    expect(verifyWebhook(body, `v0=zz,v1=deadbeef,${header.split(",")[1]},t=${t}`, "whsec_a", NOW.getTime())).toMatchObject({ id: "evt_1" });
    expect(() => verifyWebhook(body, header, "whsec_b", NOW.getTime())).toThrow(/does not match/);
    expect(() => verifyWebhook(body + " ", header, "whsec_a", NOW.getTime())).toThrow(/does not match/);
    expect(() => verifyWebhook(body, header, "whsec_a", NOW.getTime() + 10 * 60_000)).toThrow(/tolerance/);
    expect(() => verifyWebhook(body, null, "whsec_a")).toThrow();
  });

  it("checkout creates the customer once, pins the API version and uses inline monthly or annual prices", async () => {
    const org = await newOrg("Checkout Co");
    const calls: { url: string; headers: Record<string, string>; body: URLSearchParams }[] = [];
    const f: StripeFetch = async (url, init) => {
      calls.push({ url, headers: init.headers, body: new URLSearchParams(init.body ?? "") });
      const json = url.endsWith("/customers") ? { id: "cus_1" } : { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" };
      return { ok: true, status: 200, json: async () => json };
    };
    const url = await startCheckout(org, { plan: "growth", interval: "year", email: "owner@example.com", userId: "u" }, f);
    expect(url).toBe("https://checkout.stripe.com/c/pay/cs_1");
    const [cust, cs] = calls;
    expect(cust!.headers).toMatchObject({ authorization: "Bearer sk_test_x", "stripe-version": "2026-11-18.endive" });
    expect(cust!.body.get("metadata[org_id]")).toBe(org.id);
    expect(Object.fromEntries(cs!.body)).toMatchObject({
      mode: "subscription", customer: "cus_1", client_reference_id: org.id,
      "line_items[0][price_data][unit_amount]": "1499000", "line_items[0][price_data][recurring][interval]": "year",
      "line_items[0][price_data][product_data][name]": "Deep Cluster Growth (annual)", "subscription_data[metadata][plan]": "growth",
    });
    expect(cs!.body.get("success_url")).toContain("session_id={CHECKOUT_SESSION_ID}");
    const [saved] = await systemDb.select().from(organizations).where(eq(organizations.id, org.id));
    expect(saved!.stripeCustomerId).toBe("cus_1");
    calls.length = 0;
    await startCheckout(saved!, { plan: "growth", interval: "month", email: null, userId: "u" }, f);
    expect(calls.map((c) => c.url.split("/v1")[1])).toEqual(["/checkout/sessions"]);
  });

  it("webhook: checkout, subscription updates (period end from the item), payment failure, cancellation; duplicates ignored", async () => {
    const org = await newOrg("Webhook Co", { plan: "pilot", pilotEndsAt: new Date(Date.now() + 5 * DAY) });
    const send = (e: object) => {
      const body = JSON.stringify(e);
      return stripeWebhook(new Request("http://x/api/billing/stripe", { method: "POST", body, headers: { "stripe-signature": signWebhook(body, "whsec_test") } }));
    };
    const bad = await stripeWebhook(new Request("http://x", { method: "POST", body: "{}", headers: { "stripe-signature": "t=1,v1=00" } }));
    expect(bad.status).toBe(400);

    const sub = (status: string, id: string, extra = {}) => ({ id, type: `customer.subscription.${status === "deleted" ? "deleted" : "updated"}`, data: { object: {
      id: "sub_9", customer: "cus_9", status: status === "deleted" ? "canceled" : status, metadata: { org_id: org.id, plan: "growth" },
      items: { data: [{ current_period_end: 1_800_000_000, price: { recurring: { interval: "month" } } }] }, ...extra } } });
    expect(await (await send({ id: "evt_c1", type: "checkout.session.completed", data: { object: { customer: "cus_9", subscription: "sub_9", client_reference_id: org.id, metadata: { org_id: org.id, plan: "growth" } } } })).json()).toMatchObject({ applied: true });
    let [o] = await systemDb.select().from(organizations).where(eq(organizations.id, org.id));
    expect(o).toMatchObject({ plan: "growth", subscriptionStatus: "active", stripeCustomerId: "cus_9", stripeSubscriptionId: "sub_9" });

    await send(sub("active", "evt_s1"));
    [o] = await systemDb.select().from(organizations).where(eq(organizations.id, org.id));
    expect(o!.currentPeriodEnd!.getTime()).toBe(1_800_000_000_000);
    expect(o!.billingInterval).toBe("month");
    expect(accessOf(o!)).toEqual({ state: "paid", plan: "growth" });

    // invoice.payment_failed finds the subscription under parent.subscription_details (API 2025-03-31 and later).
    await send({ id: "evt_i1", type: "invoice.payment_failed", data: { object: { customer: "cus_9", parent: { type: "subscription_details", subscription_details: { subscription: "sub_9" } } } } });
    [o] = await systemDb.select().from(organizations).where(eq(organizations.id, org.id));
    expect(o!.subscriptionStatus).toBe("past_due");

    expect(await handleStripeEvent(sub("active", "evt_s1") as never)).toMatchObject({ applied: false, reason: "duplicate" });
    await send(sub("deleted", "evt_d1"));
    [o] = await systemDb.select().from(organizations).where(eq(organizations.id, org.id));
    expect(o!.subscriptionStatus).toBe("canceled");
    expect(await handleStripeEvent({ id: "evt_x", type: "customer.subscription.updated", data: { object: { id: "sub_unknown", customer: "cus_unknown", status: "active" } } })).toMatchObject({ applied: false });
    const n = await systemSql`select count(*)::int as n from billing_events where org_id = ${org.id}`;
    expect(n[0]!.n).toBe(4);
  });

  it("the app role cannot change its own plan or billing fields", async () => {
    const org = await newOrg("Sneaky Co");
    await expect(withOrg({ orgId: org.id }, (tx) => tx.update(organizations).set({ plan: "scale", subscriptionStatus: "active" }).where(eq(organizations.id, org.id)))).rejects.toThrow();
    await withOrg({ orgId: org.id }, (tx) => tx.update(organizations).set({ name: "Renamed Co" }).where(eq(organizations.id, org.id)));
  });
});

describe("read-only accounts", () => {
  it("stop syncing, refuse file drops and are not scheduled", async () => {
    const org = await newOrg("Lapsed Co", { pilotEndsAt: new Date(Date.now() - 30 * DAY), timeZone: "America/Chicago" });
    const token = newInboundToken();
    const [direct] = await withOrg({ orgId: org.id }, (tx) => tx.insert(integrations).values({ orgId: org.id, providerKey: "samsara", method: "direct", status: "active" }).returning());
    await withOrg({ orgId: org.id }, (tx) => tx.insert(integrations).values({ orgId: org.id, providerKey: "efs", method: "file_drop", status: "active", inboundToken: token }));
    expect(await syncIntegration(direct!.id, { trigger: "manual", insights: false })).toMatchObject({ status: "skipped" });
    expect(await receiveFiles(token, [{ name: "a.csv", bytes: new TextEncoder().encode("x") }])).toMatchObject({ status: "error", error: expect.stringMatching(/read-only/) });
    expect(await dueIntegrations()).not.toContain(direct!.id);
  });
});

describe("pilot reminders", () => {
  it("sends each step once to owners and admins, skipping stale steps", async () => {
    const org = await newOrg("Reminder Co", { pilotEndsAt: new Date(NOW.getTime() + 10 * DAY + 3_600_000) });
    const owner = await newUser("owner"), member = await newUser("member");
    await systemDb.insert(memberships).values([{ orgId: org.id, userId: owner, role: "owner" }, { orgId: org.id, userId: member, role: "member" }]);
    const sent: Email[] = [];
    const mailer = async (e: Email) => { sent.push(e); return { ok: true }; };
    await sendPilotReminders(NOW, mailer);
    const mine = () => sent.filter((e) => e.to.startsWith(`${owner}@`) || e.to.startsWith(`${member}@`));
    expect(mine().map((e) => e.subject)).toEqual(["Your Deep Cluster pilot ends in 14 days"]);
    await sendPilotReminders(NOW, mailer);
    expect(mine()).toHaveLength(1);
    await sendPilotReminders(new Date(NOW.getTime() + 11 * DAY), mailer);
    expect(mine().at(-1)!.subject).toBe("Your Deep Cluster pilot has ended");
    await sendPilotReminders(new Date(NOW.getTime() + 30 * DAY), mailer);
    expect(mine().at(-1)!.subject).toBe("Your Deep Cluster account is now read-only");
    expect(mine()).toHaveLength(3);
    expect(mine().every((e) => e.to.startsWith(`${owner}@`))).toBe(true);
  });
});

describe("from data to first briefing", () => {
  it("the checklist tracks real progress, and the first briefing is written once after the first data", async () => {
    const fresh = await newOrg("Fresh Co");
    const s0 = await withOrg({ orgId: fresh.id }, (tx) => gettingStarted(tx, fresh.slug));
    expect(s0).toMatchObject({ done: 0, complete: false });
    expect(await maybeFirstBriefing(fresh.id, { writer: null })).toBeNull(); // no data yet

    await systemDb.delete(briefings).where(eq(briefings.orgId, seededOrg));
    const sent: Email[] = [];
    const first = await maybeFirstBriefing(seededOrg, { writer: null, mailer: async (e) => { sent.push(e); return { ok: true }; } });
    expect(first?.briefingId).toBeTruthy();
    expect(await maybeFirstBriefing(seededOrg, { writer: null })).toBeNull();
    const s1 = await withOrg({ orgId: seededOrg }, (tx) => gettingStarted(tx, "billing-test"));
    expect(s1.steps.find((s) => s.key === "loads")!.done).toBe(true);
    expect(s1.steps.find((s) => s.key === "briefing")!.done).toBe(true);
  });
});

describe("data export and deletion", () => {
  it("exports every table as CSV without secrets or other organisations' rows", async () => {
    const u = await newUser("exporter");
    const other = await newOrg("Other Co");
    await systemDb.insert(memberships).values([{ orgId: seededOrg, userId: u, role: "owner" }, { orgId: other.id, userId: u, role: "owner" }]);
    await withOrg({ orgId: seededOrg }, (tx) => tx.insert(integrations).values({ orgId: seededOrg, providerKey: "motive", method: "direct", credentialsEncrypted: "v1:secret", inboundToken: "tok-secret" }));
    const { zip, counts } = await withOrg({ orgId: seededOrg, userId: u }, (tx) => exportOrganization(tx, { name: "Billing Test", slug: "billing-test" }));
    const z = await JSZip.loadAsync(zip);
    const [loads] = await systemSql`select count(*)::int as n from loads where org_id = ${seededOrg}`;
    expect(counts.loads).toBe(loads!.n);
    const loadsCsv = await z.file("loads.csv")!.async("string");
    expect(loadsCsv.trim().split("\n")).toHaveLength(loads!.n + 1);
    const integ = await z.file("integrations.csv")!.async("string");
    expect(integ).not.toContain("secret");
    expect(integ.split("\n")[0]).not.toContain("credentials_encrypted");
    const mem = await z.file("memberships.csv")!.async("string");
    expect(mem).not.toContain(other.id);
    expect(Object.keys(z.files)).not.toContain("fact_load.csv");
    expect(await z.file("README.txt")!.async("string")).toContain("loads:");
  });

  it("deletes the organisation and all its rows, cancels the subscription and keeps an audit record", async () => {
    const org = await newOrg("Leaving Co", { stripeSubscriptionId: `sub_leave_${Date.now()}`, subscriptionStatus: "active", plan: "starter" });
    await withOrg({ orgId: org.id }, (tx) => tx.execute(sql`insert into trucks (org_id, unit_number) values (${org.id}, '1')`));
    const calls: string[] = [];
    const f: StripeFetch = async (url, init) => { calls.push(`${init.method} ${url}`); return { ok: true, status: 200, json: async () => ({ id: "sub", status: "canceled" }) }; };
    const r = await deleteOrganization(org.id, { userId: "u-x", viaOperatorGrant: false }, f);
    expect(r.cancelled).toBe(true);
    expect(calls).toEqual([`DELETE https://api.stripe.com/v1/subscriptions/${org.stripeSubscriptionId}`]);
    expect(await systemSql`select 1 from organizations where id = ${org.id}`).toHaveLength(0);
    expect(await systemSql`select 1 from trucks where org_id = ${org.id}`).toHaveLength(0);
    const [log] = await systemDb.select().from(auditLog).where(sql`${auditLog.action} = 'organization.deleted' and ${auditLog.entityId} = ${org.id}`);
    expect(log).toMatchObject({ orgId: null, details: { name: "Leaving Co" } });
  });
});
