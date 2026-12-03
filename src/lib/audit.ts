import "server-only";
import { auditLog } from "@/db/schema";
import { systemDb } from "@/db/system";
import type { OrgContext } from "./tenant";

/** Append to the audit log (PLAN.md section 12). Uses the system connection so audit writes cannot be blocked or forged by tenant code. */
export async function audit(ctx: Pick<OrgContext, "userId" | "viaOperatorGrant"> & { orgId: string | null }, action: string, entity?: string, entityId?: string, details?: Record<string, unknown>) {
  await systemDb.insert(auditLog).values({
    orgId: ctx.orgId,
    userId: ctx.userId,
    actorType: ctx.viaOperatorGrant ? "operator" : "user",
    action,
    entity,
    entityId,
    details,
  });
}
