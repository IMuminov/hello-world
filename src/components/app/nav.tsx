"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  BarChart3, Bell, Headset, BookOpen, Database, Fuel, Gauge, LayoutDashboard, MessageSquare, Route, Settings, ShieldCheck, Timer, Truck, Users, Wrench, Building2, Package, FileText, PlugZap, Upload, HeartPulse,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Item = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; soon?: boolean };
type Group = { label?: string; items: Item[] };

const GROUPS: Group[] = [
  { items: [
    { href: "", label: "Overview", icon: LayoutDashboard },
    { href: "/briefings", label: "Briefings", icon: BookOpen },
    { href: "/insights", label: "Insights", icon: Bell },
  ] },
  { label: "Profitability", items: [
    { href: "/profitability/loads", label: "Loads", icon: Package },
    { href: "/profitability/lanes", label: "Lanes", icon: Route },
    { href: "/profitability/customers", label: "Customers", icon: Building2 },
    { href: "/profitability/trucks", label: "Trucks", icon: Truck },
    { href: "/profitability/drivers", label: "Drivers", icon: Users },
    { href: "/profitability/dispatchers", label: "Dispatchers", icon: Headset },
  ] },
  { label: "Operations", items: [
    { href: "/operations/utilization", label: "Utilization", icon: Gauge },
    { href: "/operations/fuel", label: "Fuel & Idle", icon: Fuel },
    { href: "/operations/detention", label: "Detention", icon: Timer },
    { href: "/operations/safety", label: "Safety", icon: ShieldCheck, soon: true },
    { href: "/operations/maintenance", label: "Maintenance", icon: Wrench, soon: true },
  ] },
  { items: [{ href: "/ask", label: "Ask", icon: MessageSquare }] },
  { label: "Data", items: [
    { href: "/data/connections", label: "Connections", icon: PlugZap },
    { href: "/data/imports", label: "Imports", icon: Upload },
    { href: "/data/health", label: "Data Health", icon: HeartPulse },
  ] },
  { items: [{ href: "/settings", label: "Settings", icon: Settings }] },
];

export function Nav({ slug, locked = [] }: { slug: string; locked?: string[] }) {
  const path = usePathname();
  const qs = useSearchParams();
  // Keep the selected period when moving between pages.
  const keep = new URLSearchParams();
  for (const k of ["from", "to", "period", "end"]) { const v = qs.get(k); if (v) keep.set(k, v); }
  const suffix = keep.toString() ? `?${keep}` : "";
  const base = `/${slug}`;
  return (
    <nav className="space-y-5 text-sm" aria-label="Main">
      {GROUPS.map((g, i) => (
        <div key={i}>
          {g.label && <p className="mb-1 px-3 text-xs font-medium uppercase tracking-wide text-muted">{g.label}</p>}
          <ul className="space-y-0.5">
            {g.items.map((it) => {
              const href = base + it.href;
              const active = it.href === "" ? path === base : path.startsWith(href);
              const Icon = it.icon;
              return (
                <li key={it.href}>
                  <Link
                    href={href + suffix}
                    className={cn("flex items-center gap-2.5 rounded-md px-3 py-1.5 hover:bg-surface-2", active && "bg-surface-2 font-medium text-brand")}
                    aria-current={active ? "page" : undefined}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="flex-1">{it.label}</span>
                    {it.soon && <span className="text-[10px] uppercase text-muted">soon</span>}
                    {!it.soon && locked.includes(it.href) && <span className="text-[10px] uppercase text-muted" title="Not in your plan">Growth</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export { BarChart3, Database, FileText };
