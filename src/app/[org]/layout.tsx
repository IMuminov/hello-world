import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/app/logo";
import { Nav } from "@/components/app/nav";
import { HelpMenu, OrgSwitcher, ThemeToggle, UserMenu } from "@/components/app/top-bar";
import { listMyOrgs, requireOrg } from "@/lib/tenant";
import { BillingBanner } from "@/components/app/billing";
import { accessOf, hasFeature } from "@/billing/plans";
import { can } from "@/lib/permissions";

export default async function OrgLayout({ children, params }: { children: React.ReactNode; params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const orgs = await listMyOrgs(ctx.userId);
  const switcher = orgs.some((o) => o.slug === slug) ? orgs : [{ slug, name: ctx.org.name, isDemo: ctx.org.isDemo, id: ctx.org.id, role: ctx.role }, ...orgs];
  const access = accessOf(ctx.org);
  const pilotDaysLeft = access.state === "pilot" ? access.daysLeft : null;
  // Pages the plan does not include are marked in the navigation (they explain the plan when opened).
  const locked = [
    ...(hasFeature(access, "operations") ? [] : ["/operations/utilization", "/operations/fuel", "/operations/detention"]),
    ...(hasFeature(access, "copilot") ? [] : ["/ask"]),
  ];

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 overflow-y-auto border-r border-border bg-surface px-3 py-4 md:block">
        <Link href={`/${slug}`} className="mb-6 block px-3"><Logo /></Link>
        <Suspense><Nav slug={slug} locked={locked} /></Suspense>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {ctx.viaOperatorGrant && (
          <div className="bg-warn/15 px-4 py-1.5 text-center text-xs text-warn">
            You are working in this account as a Deep Cluster operator under a customer-granted access. Every action is logged and visible to the customer.
          </div>
        )}
        {ctx.org.isDemo && (
          <div className="bg-brand/10 px-4 py-1.5 text-center text-xs text-brand">
            Demo fleet with synthetic data. <Link href="/onboarding" className="font-medium underline">Set up your own company</Link> to see your numbers.
          </div>
        )}
        <BillingBanner access={access} slug={slug} canManage={can.manageOrganization(ctx.role) || can.grantOperatorAccess(ctx.role)} />
        <header className="sticky top-0 z-10 flex h-12 items-center justify-between gap-3 border-b border-border bg-surface/90 px-4 backdrop-blur">
          <div className="flex items-center gap-3">
            <OrgSwitcher current={slug} orgs={switcher} />
            {pilotDaysLeft !== null && <span className="hidden text-xs text-muted sm:inline">Free pilot · {pilotDaysLeft} days left</span>}
          </div>
          <div className="flex items-center gap-1">
            <HelpMenu slug={slug} />
            <ThemeToggle />
            <UserMenu name={ctx.userName} isOperator={ctx.isOperator} />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-6">{children}</main>
      </div>
    </div>
  );
}
