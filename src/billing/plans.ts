/**
 * Plans and what each organisation may use (PLAN.md 16.1). Pure functions, unit-tested directly.
 *
 * - Plans are priced by fleet size: Starter 20–50 trucks, Growth 51–150, Scale 151–300, Enterprise 300+ (quote).
 *   A carrier may choose a higher plan for its features, not a lower one than its fleet size.
 * - Annual prepay: ten months' price for twelve.
 * - Free pilot: every feature for three months. When it ends without a subscription there are GRACE_DAYS more with
 *   everything working and a banner; after that the account is read-only ("locked"): numbers, insights and
 *   briefings stay visible and exportable, but imports, syncs, the copilot and new briefings stop until a plan is
 *   chosen. Nothing is deleted.
 */
export type PlanKey = "starter" | "growth" | "scale" | "enterprise";
export type Feature = "copilot" | "direct_connections" | "operations";
export type Interval = "month" | "year";

export type Plan = { key: PlanKey; name: string; minTrucks: number; maxTrucks: number | null; monthlyCents: number | null; features: Feature[]; blurb: string };

export const PLANS: Record<PlanKey, Plan> = {
  starter: { key: "starter", name: "Starter", minTrucks: 0, maxTrucks: 50, monthlyCents: 49_900, features: [], blurb: "Data hub, Overview, Profitability, Lanes, Insights and the Weekly Briefing." },
  growth: { key: "growth", name: "Growth", minTrucks: 51, maxTrucks: 150, monthlyCents: 149_900, features: ["copilot", "direct_connections", "operations"], blurb: "Starter, plus the copilot, direct ELD connections and the operations modules." },
  scale: { key: "scale", name: "Scale", minTrucks: 151, maxTrucks: 300, monthlyCents: 299_900, features: ["copilot", "direct_connections", "operations"], blurb: "Growth, with priority support." },
  enterprise: { key: "enterprise", name: "Enterprise", minTrucks: 301, maxTrucks: null, monthlyCents: null, features: ["copilot", "direct_connections", "operations"], blurb: "Custom integrations, SSO and a named support contact. Priced by quote." },
};
export const PLAN_ORDER: PlanKey[] = ["starter", "growth", "scale", "enterprise"];
export const FEATURE_LABEL: Record<Feature, string> = { copilot: "Ask (the copilot)", direct_connections: "Direct ELD connections", operations: "Operations (utilization, fuel and detention)" };

export const PILOT_DAYS = 90;
export const GRACE_DAYS = 14;
export const ANNUAL_MONTHS_CHARGED = 10;

export function isPlanKey(x: unknown): x is PlanKey { return typeof x === "string" && x in PLANS; }

/** The plan for a fleet of this many active trucks. */
export function planForFleet(trucks: number): PlanKey {
  if (trucks > 300) return "enterprise";
  if (trucks > 150) return "scale";
  if (trucks > 50) return "growth";
  return "starter";
}

/** Plans the carrier may choose: its fleet-size plan and the ones above it. */
export function choosablePlans(trucks: number): PlanKey[] {
  return PLAN_ORDER.slice(PLAN_ORDER.indexOf(planForFleet(trucks)));
}

export function priceCents(plan: PlanKey, interval: Interval): number | null {
  const m = PLANS[plan].monthlyCents;
  return m == null ? null : interval === "year" ? m * ANNUAL_MONTHS_CHARGED : m;
}

export type BillingFields = {
  plan: string; isDemo: boolean; pilotEndsAt: Date | null;
  subscriptionStatus: string | null; currentPeriodEnd: Date | null;
};

export type Access =
  | { state: "demo" }
  | { state: "pilot"; daysLeft: number }
  | { state: "paid"; plan: PlanKey }
  | { state: "past_due"; plan: PlanKey }
  | { state: "grace"; daysLeft: number; plan: PlanKey | null }
  | { state: "locked"; plan: PlanKey | null };

const DAY = 86_400_000;

/** What the organisation's billing state allows now. */
export function accessOf(o: BillingFields, now = new Date()): Access {
  if (o.isDemo) return { state: "demo" };
  const plan = isPlanKey(o.plan) ? o.plan : null;
  const st = o.subscriptionStatus;
  if (plan && (st === "active" || st === "trialing")) return { state: "paid", plan };
  // A manually billed plan (invoice, set by an operator) is paid until currentPeriodEnd.
  if (plan && st === "manual" && o.currentPeriodEnd && o.currentPeriodEnd > now) return { state: "paid", plan };
  if (plan && (st === "past_due" || st === "unpaid" || st === "incomplete")) return { state: "past_due", plan };
  // A cancelled subscription runs to the end of the period it was paid for.
  if (plan && st === "canceled" && o.currentPeriodEnd && o.currentPeriodEnd > now) return { state: "paid", plan };
  if (o.plan === "pilot" && o.pilotEndsAt && o.pilotEndsAt > now) return { state: "pilot", daysLeft: Math.ceil((o.pilotEndsAt.getTime() - now.getTime()) / DAY) };
  const ended = st === "canceled" || st === "manual" ? o.currentPeriodEnd : o.pilotEndsAt;
  if (ended && now.getTime() < ended.getTime() + GRACE_DAYS * DAY) {
    return { state: "grace", plan, daysLeft: Math.ceil((ended.getTime() + GRACE_DAYS * DAY - now.getTime()) / DAY) };
  }
  if (!ended) return { state: "pilot", daysLeft: PILOT_DAYS }; // no end date recorded: treat as a fresh pilot
  return { state: "locked", plan };
}

/** May the organisation add or change data (imports, syncs, copilot, new briefings)? */
export const canWrite = (a: Access) => a.state !== "locked";

/** Is a feature included? Pilot and grace include everything, like the pilot itself. */
export function hasFeature(a: Access, f: Feature): boolean {
  switch (a.state) {
    case "demo": case "pilot": return true;
    case "grace": return a.plan ? PLANS[a.plan].features.includes(f) : true;
    case "paid": case "past_due": return PLANS[a.plan].features.includes(f);
    case "locked": return false;
  }
}

/** The cheapest plan that includes a feature. */
export const planWith = (f: Feature): PlanKey => PLAN_ORDER.find((k) => PLANS[k].features.includes(f))!;

/** Pilot reminders: days before the end on which the owners are emailed. */
export const PILOT_REMINDER_DAYS = [30, 14, 7, 1] as const;
