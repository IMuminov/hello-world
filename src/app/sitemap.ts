import type { MetadataRoute } from "next";
import { HELP_ARTICLES } from "@/content/help";
import { LEGAL_UPDATED } from "@/content/legal";

const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Public pages only; everything under an organisation is private. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${base}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${base}/pricing`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${base}/security`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${base}/help`, changeFrequency: "weekly", priority: 0.7 },
    ...HELP_ARTICLES.map((a) => ({ url: `${base}/help/${a.slug}`, changeFrequency: "monthly" as const, priority: 0.5 })),
    ...["terms", "privacy", "dpa"].map((p) => ({ url: `${base}/${p}`, lastModified: LEGAL_UPDATED, changeFrequency: "yearly" as const, priority: 0.3 })),
  ];
}
