import Link from "next/link";
import { notFound } from "next/navigation";
import { Prose } from "@/components/site/prose";
import { helpArticle, HELP_ARTICLES } from "@/content/help";

export function generateStaticParams() {
  return HELP_ARTICLES.map((a) => ({ slug: a.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const a = helpArticle((await params).slug);
  return a ? { title: a.title, description: a.summary } : {};
}

export default async function HelpArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const a = helpArticle((await params).slug);
  if (!a) notFound();
  const related = HELP_ARTICLES.filter((x) => x.section === a.section && x.slug !== a.slug);
  return (
    <div className="mx-auto grid max-w-5xl gap-10 px-6 py-14 md:grid-cols-[1fr_220px]">
      <article>
        <p className="text-sm text-muted"><Link href="/help" className="text-brand">Help center</Link> · {a.section}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{a.title}</h1>
        <p className="mt-2 text-muted">{a.summary}</p>
        <div className="mt-8"><Prose source={a.body} /></div>
        <p className="mt-10 rounded-lg border border-border bg-surface p-4 text-sm text-muted">Still stuck? <Link href="/help/support" className="text-brand">Contact support</Link>; help is included in every plan.</p>
      </article>
      {related.length > 0 && (
        <aside className="text-sm">
          <p className="font-medium">More in {a.section}</p>
          <ul className="mt-2 space-y-2">{related.map((r) => <li key={r.slug}><Link href={`/help/${r.slug}`} className="text-brand hover:underline">{r.title}</Link></li>)}</ul>
        </aside>
      )}
    </div>
  );
}
