/**
 * The Weekly Briefing as an email: the same structured content the app shows, rendered as simple HTML (inline
 * styles, one column, works without images) and plain text. Every finding links to its insight in the app.
 */
import { escapeHtml as h, type Email } from "@/lib/email";
import type { BriefingContent, BriefingSnapshot } from "./briefing-content";

export function renderBriefingEmail(opts: { to: string; content: BriefingContent; snapshot: BriefingSnapshot; appUrl: string; slug: string; briefingId: string }): Email {
  const { content: c, snapshot: s, appUrl, slug, briefingId } = opts;
  const base = `${appUrl}/${slug}`;
  const url = `${base}/briefings/${briefingId}`;
  const prefs = `${base}/briefings#email`;
  const kpis = s.kpis.filter((k) => ["revenue", "loads", "revenue_per_mile", "cost_per_mile", "margin_per_mile", "net_margin", "deadhead_pct"].includes(k.key));
  const tone = (t: string) => (t === "good" ? "#1f6fd1" : t === "bad" ? "#d55e00" : "#5b6676");

  const html = `<!doctype html><html><body style="margin:0;background:#f7f8fa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#141a23">
<div style="max-width:640px;margin:0 auto;padding:24px">
<p style="margin:0 0 4px;font-size:12px;color:#5b6676">${h(s.company)} · Weekly Briefing · ${h(s.week.label)}</p>
<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${h(c.headline)}</h1>
<p style="margin:0 0 16px;font-size:14px;line-height:1.5">${h(c.summary)}</p>
<table role="presentation" style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e2e6ec;border-radius:8px;font-size:13px;margin-bottom:16px">
${kpis.map((k) => `<tr><td style="padding:6px 12px;border-top:1px solid #e2e6ec;color:#5b6676">${h(k.label)}</td><td style="padding:6px 12px;border-top:1px solid #e2e6ec;text-align:right;font-weight:600">${h(k.value)}</td><td style="padding:6px 12px;border-top:1px solid #e2e6ec;text-align:right;color:${tone(k.tone)}">${h(k.change)}</td></tr>`).join("\n")}
</table>
${c.findings.map((f, n) => `<div style="background:#fff;border:1px solid #e2e6ec;border-radius:8px;padding:12px 14px;margin-bottom:10px">
<p style="margin:0 0 4px;font-weight:600;font-size:14px">${n + 1}. ${h(f.title)}</p>
<p style="margin:0 0 6px;font-size:14px;line-height:1.5">${h(f.detail)}</p>
<p style="margin:0;font-size:14px;line-height:1.5"><strong>Do:</strong> ${h(f.action)}${f.insightId ? ` <a href="${h(`${base}/insights/${f.insightId}`)}" style="color:#1d4ed8">Evidence →</a>` : ""}</p>
</div>`).join("\n")}
${c.watchList.length ? `<p style="margin:16px 0 4px;font-weight:600;font-size:14px">Watch next week</p><ul style="margin:0 0 16px;padding-left:18px;font-size:14px;line-height:1.5">${c.watchList.map((w) => `<li>${h(w)}</li>`).join("")}</ul>` : ""}
<p style="margin:16px 0"><a href="${h(url)}" style="display:inline-block;background:#1d4ed8;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;font-size:14px">Open the briefing</a></p>
<p style="margin:0;font-size:12px;color:#5b6676;line-height:1.5">Week of ${h(s.week.label)} compared with ${h(s.previousWeek.label)}; data through ${h(s.dataThrough)}. ${h(s.estimatedCosts.join(". "))}. Every figure comes from the briefing's snapshot, shown with the briefing in the app.<br><a href="${h(prefs)}" style="color:#5b6676">Stop these emails</a></p>
</div></body></html>`;

  const text = [
    `${s.company} · Weekly Briefing · ${s.week.label}`, "", c.headline, "", c.summary, "",
    ...kpis.map((k) => `${k.label}: ${k.value} (${k.change})`), "",
    ...c.findings.flatMap((f, n) => [`${n + 1}. ${f.title}`, f.detail, `Do: ${f.action}`, ...(f.insightId ? [`Evidence: ${base}/insights/${f.insightId}`] : []), ""]),
    ...(c.watchList.length ? ["Watch next week:", ...c.watchList.map((w) => `- ${w}`), ""] : []),
    `Open the briefing: ${url}`, `Stop these emails: ${prefs}`,
  ].join("\n");

  return { to: opts.to, subject: `Weekly Briefing, ${s.week.label}: ${c.headline}`.slice(0, 180), html, text };
}
