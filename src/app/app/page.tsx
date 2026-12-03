import { redirect } from "next/navigation";
import { joinDemoOrg } from "@/lib/orgs";
import { listMyOrgs, requireUser } from "@/lib/tenant";

/** Entry point after sign-in: go to the user's organisation, or to onboarding. */
export default async function AppEntry({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const user = await requireUser();
  await joinDemoOrg(user.id);
  const orgs = await listMyOrgs(user.id);
  const { demo } = await searchParams;
  const own = orgs.find((o) => !o.isDemo);
  const demoOrg = orgs.find((o) => o.isDemo);
  if (demo && demoOrg) redirect(`/${demoOrg.slug}`);
  if (own) redirect(`/${own.slug}`);
  if (user.isOperator) redirect("/operator");
  redirect("/onboarding");
}
