import { Prose } from "./prose";
import { LEGAL_DOCS, LEGAL_REVIEWED, LEGAL_UPDATED, type LegalDoc } from "@/content/legal";
import { fmtDate } from "@/lib/format";

export const legalMetadata = (slug: LegalDoc["slug"]) => ({ title: LEGAL_DOCS[slug].title, description: LEGAL_DOCS[slug].summary });

export function LegalPage({ slug }: { slug: LegalDoc["slug"] }) {
  const doc = LEGAL_DOCS[slug];
  return (
    <article className="mx-auto max-w-3xl px-6 py-14">
      <h1 className="text-3xl font-semibold tracking-tight">{doc.title}</h1>
      <p className="mt-2 text-sm text-muted">Last updated {fmtDate(LEGAL_UPDATED)}</p>
      {!LEGAL_REVIEWED && (
        <p role="note" className="mt-4 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
          Draft pending legal review. It describes how Deep Cluster handles data today; the final wording may change before paid plans start.
        </p>
      )}
      <div className="mt-8"><Prose source={doc.body} /></div>
    </article>
  );
}
