import "server-only";
import { eq } from "drizzle-orm";
import { costModels, memberships, organizations } from "@/db/schema";
import { systemDb } from "@/db/system";
import { DEFAULT_COST_MODEL } from "@/metrics/cost-model";

export function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "carrier";
}

/** Top-level paths that are not organisations: an organisation with one of these slugs could not be opened. */
export const RESERVED_SLUGS = new Set([
  "demo", "app", "api", "operator", "onboarding", "sign-in", "sign-up", "pricing", "security", "help", "terms", "privacy", "dpa",
  "sitemap.xml", "robots.txt", "favicon.ico", "_next", "status", "support", "legal", "docs", "blog", "about", "contact", "login", "signup",
]);

async function uniqueSlug(base: string) {
  let slug = base;
  for (let i = 2; ; i++) {
    const [hit] = await systemDb.select({ id: organizations.id }).from(organizations).where(eq(organizations.slug, slug)).limit(1);
    if (!hit && !RESERVED_SLUGS.has(slug)) return slug;
    slug = `${base}-${i}`;
  }
}

const PILOT_DAYS = 90;

/** Create a customer organisation: three-month free pilot, owner membership, default cost model. */
export async function createOrganization(userId: string, input: { name: string; dotNumber?: string; mcNumber?: string; timeZone?: string }) {
  const slug = await uniqueSlug(slugify(input.name));
  return systemDb.transaction(async (tx) => {
    const [org] = await tx
      .insert(organizations)
      .values({
        name: input.name.trim(),
        slug,
        dotNumber: input.dotNumber?.trim() || null,
        mcNumber: input.mcNumber?.trim() || null,
        timeZone: input.timeZone || "America/Chicago",
        plan: "pilot",
        pilotEndsAt: new Date(Date.now() + PILOT_DAYS * 86_400_000),
      })
      .returning();
    await tx.insert(memberships).values({ orgId: org!.id, userId, role: "owner" });
    await tx.insert(costModels).values({ orgId: org!.id, effectiveFrom: "2000-01-01", params: DEFAULT_COST_MODEL, createdBy: userId });
    return org!;
  });
}

/** Every new user can explore the demo fleet read-only. */
export async function joinDemoOrg(userId: string) {
  const [demo] = await systemDb.select({ id: organizations.id }).from(organizations).where(eq(organizations.isDemo, true)).limit(1);
  if (demo) await systemDb.insert(memberships).values({ orgId: demo.id, userId, role: "viewer" }).onConflictDoNothing();
}
