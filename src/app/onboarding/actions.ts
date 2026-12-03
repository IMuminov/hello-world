"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { createOrganization } from "@/lib/orgs";
import { requireUser } from "@/lib/tenant";

const schema = z.object({
  name: z.string().trim().min(2, "Enter your company name").max(120),
  dotNumber: z.string().trim().regex(/^\d{0,8}$/, "USDOT number is digits only").optional(),
  mcNumber: z.string().trim().max(12).optional(),
  timeZone: z.string().trim().max(64).optional(),
});

export async function createOrgAction(_: unknown, form: FormData) {
  const user = await requireUser();
  const parsed = schema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const org = await createOrganization(user.id, parsed.data);
  await audit({ orgId: org.id, userId: user.id, viaOperatorGrant: false }, "organization.created", "organization", org.id);
  // The Overview explains how to get data in until the Connections page ships (M2).
  redirect(`/${org.slug}`);
}
