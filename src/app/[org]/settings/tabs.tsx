"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  ["cost-model", "Cost model"],
  ["team", "Team"],
  ["copilot", "Copilot"],
  ["access", "Deep Cluster access"],
  ["organization", "Organisation"],
  ["billing", "Billing"],
  ["audit", "Activity log"],
] as const;

export function SettingsTabs({ slug }: { slug: string }) {
  const path = usePathname();
  return (
    <div className="flex gap-1 border-b border-border text-sm" role="tablist">
      {TABS.map(([k, l]) => {
        const href = `/${slug}/settings/${k}`;
        const active = path.startsWith(href);
        return (
          <Link key={k} href={href} role="tab" aria-selected={active} className={cn("-mb-px border-b-2 px-3 py-2", active ? "border-brand font-medium text-brand" : "border-transparent text-muted hover:text-text")}>
            {l}
          </Link>
        );
      })}
    </div>
  );
}
