/**
 * The first Weekly Briefing (PLAN.md section 15, M7: "from the website to a first briefing"). A new carrier should
 * not wait for Monday: as soon as its first data is in (an import, a sync or a file drop) and covers a complete
 * week, its first briefing is written and emailed. After that, briefings follow the normal Monday schedule.
 */
import { sql } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { organizations } from "@/db/schema";
import { accessOf, canWrite } from "@/billing/plans";
import { eq } from "drizzle-orm";
import { generateBriefing, type BriefingWriter } from "./briefing";
import { emailBriefing } from "./briefing-delivery";
import type { Mailer } from "@/lib/email";

export async function maybeFirstBriefing(orgId: string, opts: { writer?: BriefingWriter | null; mailer?: Mailer } = {}) {
  return withOrg({ orgId }, async (tx) => {
    const [org] = await tx.select().from(organizations).where(eq(organizations.id, orgId)).limit(1);
    if (!org || org.isDemo || !canWrite(accessOf(org))) return null;
    const [r] = (await tx.execute(sql`select exists (select 1 from briefings) as any`)) as unknown as { any: boolean }[];
    if (r?.any) return null;
    const b = await generateBriefing(tx, orgId, org.name, { writer: opts.writer });
    if (!b) return null;
    const email = await emailBriefing(tx, b, org.slug, opts.mailer);
    return { briefingId: b.id, ...email };
  });
}

/** Never let the first briefing break the import or sync that triggered it. */
export async function firstBriefingQuietly(orgId: string) {
  try { return await maybeFirstBriefing(orgId); }
  catch (e) { console.error("first briefing failed", e); return null; }
}
