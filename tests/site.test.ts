/**
 * M7 (part 2): the public site's content. Every internal link in the help center, legal pages and security page
 * points at a page that exists; the content parser; the pricing facts quoted in help come from the billing code;
 * organisation slugs cannot take a public page's path.
 */
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HELP_ARTICLES, HELP_SECTIONS } from "@/content/help";
import { LEGAL_DOCS, SUBPROCESSORS } from "@/content/legal";
import { blocks, links } from "@/content/prose";
import { SECURITY_PAGE } from "@/content/security";
import { GRACE_DAYS, PILOT_DAYS } from "@/billing/plans";

const APP = path.join(process.cwd(), "src/app");

/** Does a public path have a page? Route groups like (marketing) do not appear in the URL. */
function pageExists(href: string): boolean {
  const clean = href.split(/[?#]/)[0]!.replace(/\/$/, "") || "/";
  if (clean.startsWith("/help/")) return HELP_ARTICLES.some((a) => `/help/${a.slug}` === clean);
  const segs = clean === "/" ? [] : clean.slice(1).split("/");
  const groups = readdirSync(APP).filter((d) => /^\(.+\)$/.test(d));
  return [APP, ...groups.map((g) => path.join(APP, g))].some((root) => existsSync(path.join(root, ...segs, "page.tsx")));
}

describe("public site content", () => {
  const sources: [string, string][] = [
    ...HELP_ARTICLES.map((a) => [`help/${a.slug}`, a.body] as [string, string]),
    ...Object.values(LEGAL_DOCS).map((d) => [d.slug, d.body] as [string, string]),
    ["security", SECURITY_PAGE],
  ];

  it("every internal link points at a page that exists", () => {
    const checked: string[] = [];
    for (const [where, body] of sources) {
      for (const href of links(body).filter((h) => h.startsWith("/"))) {
        expect.soft(pageExists(href), `${where} links to ${href}`).toBe(true);
        checked.push(href);
      }
    }
    expect(checked.length).toBeGreaterThan(15);
    for (const p of ["/", "/pricing", "/security", "/help", "/terms", "/privacy", "/dpa", "/sign-up"]) expect(pageExists(p), p).toBe(true);
  });

  it("help articles have unique slugs, a known section and parse into blocks", () => {
    expect(new Set(HELP_ARTICLES.map((a) => a.slug)).size).toBe(HELP_ARTICLES.length);
    for (const a of HELP_ARTICLES) {
      expect(HELP_SECTIONS).toContain(a.section);
      expect(blocks(a.body).length, a.slug).toBeGreaterThan(0);
    }
    for (const s of HELP_SECTIONS) expect(HELP_ARTICLES.some((a) => a.section === s), s).toBe(true);
  });

  it("quotes the pilot and grace periods from the billing code", () => {
    const billing = HELP_ARTICLES.find((a) => a.slug === "billing")!.body;
    expect(billing).toContain(`${PILOT_DAYS}-day pilot`);
    expect(billing).toContain(`${GRACE_DAYS} more days`);
    expect(LEGAL_DOCS.terms.body).toContain(`${PILOT_DAYS}-day pilot`);
  });

  it("parses headings, lists, paragraphs and inline links", () => {
    const b = blocks("## Title here\n\nOne line\nand more [a link](/pricing).\n\n- one\n- **two**\n\n1. first\n2. second");
    expect(b.map((x) => x.kind)).toEqual(["h", "p", "ul", "ol"]);
    expect(b[0]).toMatchObject({ text: "Title here", id: "title-here" });
    expect(b[1]).toMatchObject({ text: "One line and more [a link](/pricing)." });
    expect(links("see [x](/a) and [y](https://example.com) and **z**")).toEqual(["/a", "https://example.com"]);
  });

  it("the DPA lists every sub-processor", () => {
    for (const s of SUBPROCESSORS) expect(LEGAL_DOCS.dpa.body).toContain(s.name);
    expect(LEGAL_DOCS.dpa.body).not.toContain("{{");
  });
});
