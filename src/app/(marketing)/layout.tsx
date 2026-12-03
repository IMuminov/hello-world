import Link from "next/link";
import { Logo } from "@/components/app/logo";
import { ThemeToggle } from "@/components/app/top-bar";
import { buttonVariants } from "@/components/ui/button";
import { getSession } from "@/lib/auth";
import { SUPPORT_EMAIL } from "@/content/site";

const NAV = [
  ["/#how-it-works", "How it works"],
  ["/pricing", "Pricing"],
  ["/security", "Security"],
  ["/help", "Help"],
] as const;

/** The public site: home, pricing, security, help and legal pages share this header and footer. */
export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-4">
          <Link href="/" aria-label="Deep Cluster home"><Logo /></Link>
          <nav className="hidden items-center gap-5 text-sm md:flex" aria-label="Site">
            {NAV.map(([href, label]) => <Link key={href} href={href} className="text-muted hover:text-text">{label}</Link>)}
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {session ? (
              <Link href="/app" className={buttonVariants({})}>Open app</Link>
            ) : (
              <>
                <Link href="/sign-in" className={buttonVariants({ variant: "ghost" })}>Sign in</Link>
                <Link href="/sign-up" className={buttonVariants({})}>Start free pilot</Link>
              </>
            )}
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-4 overflow-x-auto px-6 pb-3 text-sm md:hidden" aria-label="Site (mobile)">
          {NAV.map(([href, label]) => <Link key={href} href={href} className="text-muted">{label}</Link>)}
        </nav>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t border-border">
        <div className="mx-auto grid max-w-6xl gap-6 px-6 py-10 text-sm sm:grid-cols-4">
          <div>
            <Logo />
            <p className="mt-2 text-xs text-muted">Analytics and AI for trucking carriers.</p>
          </div>
          <div>
            <p className="font-medium">Product</p>
            <ul className="mt-2 space-y-1 text-muted">
              <li><Link href="/#how-it-works">How it works</Link></li>
              <li><Link href="/pricing">Pricing</Link></li>
              <li><Link href="/sign-up?demo=1">Demo fleet</Link></li>
            </ul>
          </div>
          <div>
            <p className="font-medium">Support</p>
            <ul className="mt-2 space-y-1 text-muted">
              <li><Link href="/help">Help center</Link></li>
              <li><Link href="/security">Security</Link></li>
              <li><a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a></li>
            </ul>
          </div>
          <div>
            <p className="font-medium">Legal</p>
            <ul className="mt-2 space-y-1 text-muted">
              <li><Link href="/terms">Terms of Service</Link></li>
              <li><Link href="/privacy">Privacy Policy</Link></li>
              <li><Link href="/dpa">Data Processing Agreement</Link></li>
            </ul>
          </div>
        </div>
        <p className="pb-8 text-center text-xs text-muted">© {new Date().getFullYear()} Deep Cluster LLC</p>
      </footer>
    </div>
  );
}
