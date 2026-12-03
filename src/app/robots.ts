import type { MetadataRoute } from "next";

const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");

/** Crawl the public site only. Organisation pages need a session anyway; keep crawlers off them and the API. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: ["/", "/pricing", "/security", "/help", "/terms", "/privacy", "/dpa"], disallow: ["/api/", "/app", "/onboarding", "/operator", "/sign-in", "/sign-up"] },
    sitemap: `${base}/sitemap.xml`,
  };
}
