import Link from "next/link";
import { Logo } from "@/components/app/logo";
import { buttonVariants } from "@/components/ui/button";
import { listMyOrgs, requireUser } from "@/lib/tenant";
import { OnboardingForm } from "./form";

export const metadata = { title: "Set up your company" };

export default async function Onboarding() {
  const user = await requireUser();
  const demo = (await listMyOrgs(user.id)).find((o) => o.isDemo);
  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <Logo className="text-lg" />
      <h1 className="mt-8 text-2xl font-semibold">Set up your company</h1>
      <p className="mt-2 text-sm text-muted">Your pilot is free for three months with every feature and support included. Next, you will connect your data — or ask us to do it for you.</p>
      <div className="mt-6 rounded-lg border border-border bg-surface p-6"><OnboardingForm /></div>
      {demo && (
        <p className="mt-6 text-center text-sm text-muted">
          Not ready yet? <Link href={`/${demo.slug}`} className={buttonVariants({ variant: "link" })}>Explore the demo fleet first</Link>
        </p>
      )}
    </div>
  );
}
