import Link from "next/link";
import { HELP_ARTICLES, HELP_SECTIONS } from "@/content/help";
import { SUPPORT_EMAIL, SUPPORT_HOURS } from "@/content/site";

export const metadata = { title: "Help center", description: "How to import your data, read your numbers, connect your systems and manage your account." };

export default function HelpIndex() {
  return (
    <div className="mx-auto max-w-5xl px-6 py-14">
      <h1 className="text-3xl font-semibold tracking-tight">Help center</h1>
      <p className="mt-2 max-w-2xl text-muted">Getting set up, understanding the numbers and managing your account. Signed in? Use <span className="font-medium text-text">Contact support</span> in the app&apos;s help menu, or email <a className="text-brand" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> ({SUPPORT_HOURS}).</p>
      <div className="mt-10 grid gap-8 md:grid-cols-2">
        {HELP_SECTIONS.map((s) => (
          <section key={s} aria-labelledby={`sec-${s}`}>
            <h2 id={`sec-${s}`} className="text-sm font-medium uppercase tracking-wide text-muted">{s}</h2>
            <ul className="mt-3 space-y-3">
              {HELP_ARTICLES.filter((a) => a.section === s).map((a) => (
                <li key={a.slug}>
                  <Link href={`/help/${a.slug}`} className="font-medium text-brand hover:underline">{a.title}</Link>
                  <p className="text-sm text-muted">{a.summary}</p>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
