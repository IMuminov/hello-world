/** Billing checks for pages and server actions, from the organisation in the request context. */
import type { OrgContext } from "@/lib/tenant";
import { accessOf, canWrite, FEATURE_LABEL, hasFeature, PLANS, planWith, type Feature } from "./plans";

export const orgAccess = (ctx: Pick<OrgContext, "org">) => accessOf(ctx.org);

export const READ_ONLY_MESSAGE = "The free pilot has ended and the account is read-only. Choose a plan under Settings → Billing to switch updates back on.";

/** Throw for a write (import, sync, connection change) on a read-only account. */
export function requireWritable(ctx: Pick<OrgContext, "org">) {
  if (!canWrite(orgAccess(ctx))) throw new Error(READ_ONLY_MESSAGE);
}

export function featureMessage(f: Feature) {
  return `${FEATURE_LABEL[f]} is included from the ${PLANS[planWith(f)].name} plan. Change plan under Settings → Billing.`;
}

export function requireFeature(ctx: Pick<OrgContext, "org">, f: Feature) {
  const a = orgAccess(ctx);
  if (!canWrite(a)) throw new Error(READ_ONLY_MESSAGE);
  if (!hasFeature(a, f)) throw new Error(featureMessage(f));
}
