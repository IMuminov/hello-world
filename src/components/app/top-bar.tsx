"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Moon, Sun, LogOut, ChevronDown, CircleHelp, BookOpen, LifeBuoy, Inbox } from "lucide-react";
import { authClient } from "@/lib/auth-client";

export function OrgSwitcher({ current, orgs }: { current: string; orgs: { slug: string; name: string; isDemo: boolean }[] }) {
  const router = useRouter();
  return (
    <div className="relative">
      <label className="sr-only" htmlFor="org-switch">Organisation</label>
      <select
        id="org-switch"
        value={current}
        onChange={(e) => router.push(e.target.value === "__new" ? "/onboarding" : `/${e.target.value}`)}
        className="h-8 max-w-56 appearance-none truncate rounded-md border border-border bg-surface pl-2 pr-7 text-sm font-medium"
      >
        {orgs.map((o) => <option key={o.slug} value={o.slug}>{o.name}{o.isDemo ? " (demo)" : ""}</option>)}
        <option value="__new">+ Add your company…</option>
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-2 h-4 w-4 text-muted" />
    </div>
  );
}

function subscribeTheme(cb: () => void) {
  window.addEventListener("themechange", cb);
  return () => window.removeEventListener("themechange", cb);
}

export function ThemeToggle() {
  const dark = useSyncExternalStore(subscribeTheme, () => document.documentElement.classList.contains("dark"), () => false);
  return (
    <button
      aria-label="Toggle dark mode"
      className="rounded-md p-1.5 hover:bg-surface-2"
      onClick={() => {
        const d = !dark;
        document.documentElement.classList.toggle("dark", d);
        localStorage.setItem("theme", d ? "dark" : "light");
        window.dispatchEvent(new Event("themechange"));
      }}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}

export function UserMenu({ name, isOperator }: { name: string; isOperator: boolean }) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2 text-sm">
      {isOperator && <Link href="/operator" className="rounded-md px-2 py-1 text-xs font-medium text-brand hover:bg-surface-2">Operator console</Link>}
      <span className="hidden text-muted sm:inline">{name}</span>
      <button
        aria-label="Sign out"
        className="rounded-md p-1.5 hover:bg-surface-2"
        onClick={async () => { await authClient.signOut(); router.push("/"); }}
      >
        <LogOut className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Help menu: the help center (public, new tab), the support form with the current page attached, and past requests. */
export function HelpMenu({ slug }: { slug: string }) {
  const path = usePathname();
  const ref = useRef<HTMLDetailsElement>(null);
  // Close when the page changes or on a click outside.
  useEffect(() => { ref.current?.removeAttribute("open"); }, [path]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) ref.current.removeAttribute("open"); };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  const supportBase = `/${slug}/support`;
  const from = path.startsWith(supportBase) ? "" : `?from=${encodeURIComponent(path)}`;
  const item = "flex items-center gap-2 rounded px-2 py-1.5 hover:bg-surface-2";
  return (
    <details ref={ref} className="relative">
      <summary aria-label="Help" className="list-none cursor-pointer rounded-md p-1.5 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        <CircleHelp className="h-4 w-4" />
      </summary>
      <div className="absolute right-0 z-20 mt-1 w-52 rounded-md border border-border bg-surface p-1 text-sm shadow-lg" role="menu">
        <Link role="menuitem" href="/help" target="_blank" className={item}><BookOpen className="h-4 w-4 text-muted" />Help center</Link>
        <Link role="menuitem" href={supportBase + from} className={item}><LifeBuoy className="h-4 w-4 text-muted" />Contact support</Link>
        <Link role="menuitem" href={supportBase} className={item}><Inbox className="h-4 w-4 text-muted" />Your requests</Link>
      </div>
    </details>
  );
}
