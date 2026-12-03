/**
 * Deleting an organisation (PLAN.md section 12, M7). Cancels any Stripe subscription, records the deletion in the
 * audit log with no organisation (so the record outlives the data), then deletes the organisation: every tenant
 * table cascades from organizations. User accounts remain; they lose access to this organisation only.
 */
import { eq } from "drizzle-orm";
import { auditLog, organizations } from "@/db/schema";
import { systemDb } from "@/db/system";
import { cancelSubscriptionNow } from "@/billing/service";
import type { StripeFetch } from "@/billing/stripe";

export async function deleteOrganization(orgId: string, by: { userId: string; viaOperatorGrant: boolean }, f?: StripeFetch) {
  const [org] = await systemDb.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
  if (!org) throw new Error("Organisation not found.");
  if (org.isDemo) throw new Error("The demo organisation cannot be deleted.");
  const cancelled = await cancelSubscriptionNow(org, f);
  await systemDb.transaction(async (tx) => {
    await tx.insert(auditLog).values({ orgId: null, userId: by.userId, actorType: by.viaOperatorGrant ? "operator" : "user", action: "organization.deleted", entity: "organization", entityId: org.id, details: { name: org.name, slug: org.slug, subscriptionCancelled: cancelled } });
    await tx.delete(organizations).where(eq(organizations.id, org.id));
  });
  return { cancelled };
}
