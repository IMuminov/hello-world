/**
 * M4: Insight Engine and Weekly Briefing on the demo carrier (40 trucks, December 2025 to May 2026).
 *
 * "Done when" (PLAN.md section 15): the planted stories detectable from available data appear as insights with
 * reasonable dollar estimates and no obvious false positives, and a briefing email arrives with every number
 * traceable. Stories 1, 2, 3, 8, 9 and 10 are detectable from loads, invoices and Data Health; 4 to 7 come from the
 * ELD, fuel-purchase and stop-time detectors added in M6 (tests/operations.test.ts covers their figures).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { appSql, withOrg } from "@/db/client";
import { aiUsage, briefings, insights } from "@/db/schema";
import { systemSql } from "@/db/system";
import { briefingContent, briefingSnapshot, buildSnapshot, generateBriefing, writeBriefing, type BriefingWriter } from "@/ai/briefing";
import { checkContent, isClean, normalizeNumber, numbersIn, templateBriefing } from "@/ai/briefing-content";
import { emailBriefing } from "@/ai/briefing-delivery";
import { isAnomaly } from "@/insights/detectors";
import { detectorThresholds, runInsights, savingsRealised } from "@/insights/engine";
import { dueJobs, localParts } from "@/jobs/schedule";
import type { Email } from "@/lib/email";
import { queryMetrics } from "@/metrics/query";
import { generateDemo, type DemoDataset } from "@demo/generate";
import { seedDemo } from "@demo/seed";

let ds: DemoDataset;
let orgId: string;
const ctx = () => ({ orgId });
const allInsights = () => withOrg(ctx(), (tx) => tx.select().from(insights).where(eq(insights.orgId, orgId)));
const byFp = async (fp: string) => (await allInsights()).find((i) => i.fingerprint === fp);
const active = async () => (await allInsights()).filter((i) => !i.resolvedAt && (i.status === "open" || i.status === "acknowledged"));

beforeAll(async () => {
  ds = generateDemo({ trucks: 40, months: 6, end: "2026-05-31" });
  // Same data and ids as demo.test.ts and explorer.test.ts: re-seeding the same organisation replaces it.
  orgId = (await seedDemo(ds, { slug: "demo-test", briefing: false })).orgId;
  await systemSql`delete from insights where org_id = ${orgId}`;
  await systemSql`delete from briefings where org_id = ${orgId}`;
  await withOrg(ctx(), (tx) => runInsights(tx, orgId, { trigger: "manual" }));
});

afterAll(async () => {
  await appSql.end();
  await systemSql.end();
});

describe("planted stories become insights", () => {
  it("story 1: the losing lane, with the trip after delivery as the cause", async () => {
    const i = await byFp(`lane_round_trip:${ds.stories.losingLane.origin}>${ds.stories.losingLane.dest}`);
    expect(i).toBeDefined();
    expect(i!.summary).toMatch(/after delivering in Denver/);
    expect(i!.monthlyImpactCents!).toBeGreaterThan(10_000);
    expect(i!.entityType).toBe("lane");
  });

  it("story 2: the trap market", async () => {
    const i = await byFp(`trap_market:${ds.stories.trapMarket}`);
    expect(i).toBeDefined();
    expect(i!.title).toMatch(/stuck after delivering/);
    expect(i!.summary).toMatch(/wait/);
  });

  it("story 3: the large broker pays below other customers on the same lanes, and late", async () => {
    const rate = await byFp(`underpriced_customer:${ds.stories.slowBrokerId}`);
    const late = await byFp(`slow_payer:${ds.stories.slowBrokerId}`);
    expect(rate).toBeDefined();
    expect(late).toBeDefined();
    expect(late!.title).toMatch(/pays in \d+ days on 30-day terms/);
  });

  it("story 8: the dispatcher with high empty miles, and no other dispatcher", async () => {
    const all = await active();
    const disp = all.filter((i) => i.entityType === "dispatcher");
    expect(disp.map((i) => i.entityId)).toEqual([ds.stories.highDeadheadDispatcher]);
    // Trucks under that dispatcher are explained by it, not raised one by one.
    expect(all.filter((i) => i.entityType === "truck").length).toBeLessThanOrEqual(2);
  });

  it("story 9: the March cost-per-mile jump, with fuel and maintenance as causes, and no other anomalous month", async () => {
    const anomalies = (await active()).filter((i) => i.detector === "kpi_anomaly");
    expect(anomalies.map((i) => i.fingerprint)).toEqual([`kpi_anomaly:cost_per_mile:${ds.stories.costSpikeMonth}-01`]);
    const a = anomalies[0]!;
    expect(a.summary).toMatch(/fuel/);
    expect(a.summary).toMatch(/maintenance/);
    // March is within the last three months of the data, so it carries a (one-month) dollar figure.
    expect(a.monthlyImpactCents!).toBeGreaterThan(0);
    expect((a.evidence as { oneOff?: boolean }).oneOff).toBe(true);
  });

  it("story 4: the high-idle trucks, as one insight naming exactly those trucks", async () => {
    const i = await byFp("idle_outlier:trucks");
    expect(i).toBeDefined();
    const units = ds.trucks.filter((t) => ds.stories.highIdleTruckIds.includes(t.id)).map((t) => t.unitNumber);
    const facts = (i!.evidence as { facts: { label: string }[] }).facts;
    const named = facts.map((f) => /^Truck (\S+)/.exec(f.label)?.[1]).filter(Boolean);
    expect(named.sort()).toEqual(units.sort());
    expect(i!.monthlyImpactCents!).toBeGreaterThan(10_000);
  });

  it("story 5: the Harlan HX-400 model's fuel economy, with its rising repair cost, and no single truck flagged", async () => {
    const i = await byFp(`mpg_outlier:model:${ds.stories.poorModel.make} ${ds.stories.poorModel.model}`);
    expect(i).toBeDefined();
    expect(i!.summary).toMatch(/repairs/);
    const mpg = (await active()).filter((x) => x.detector === "mpg_outlier");
    expect(mpg).toHaveLength(1);
  });

  it("story 6: the two detention facilities, and no other facility", async () => {
    const det = (await active()).filter((x) => x.detector === "unbilled_detention");
    expect(det.map((x) => x.entityId).sort()).toEqual([...ds.stories.detentionFacilityIds].sort());
    for (const x of det) expect(x.title).toMatch(/never billed/);
  });

  it("story 7: the drivers who buy expensive fuel, and no other driver", async () => {
    const i = await byFp("fuel_overpayment:drivers");
    expect(i).toBeDefined();
    const names = ds.drivers.filter((d) => ds.stories.expensiveFuelDriverIds.includes(d.id)).map((d) => d.name);
    const raw = (i!.evidence as { raw: { drivers: number } }).raw;
    // Drivers of the story who bought enough fuel in the window are named; no one else is.
    const flagged = names.filter((n) => i!.summary.includes(n));
    expect(flagged.length).toBe(raw.drivers);
    expect(flagged.length).toBeGreaterThanOrEqual(2);
  });

  it("story 10: messy data is a data-gap risk flag with no dollar figure", async () => {
    const i = await byFp("data_health:health");
    expect(i).toBeDefined();
    expect(i!.monthlyImpactCents).toBeNull();
    expect(i!.summary).toMatch(/duplicates/);
  });
});

describe("no obvious false positives, and reasonable dollar estimates", () => {
  it("raises a short list, every figure positive and well below monthly revenue", async () => {
    const all = await active();
    expect(all.length).toBeGreaterThanOrEqual(11);
    expect(all.length).toBeLessThanOrEqual(17);
    const r = await withOrg(ctx(), (tx) => queryMetrics(tx, { metrics: ["revenue"], dateRange: { from: "2026-03-03", to: "2026-05-31" } }));
    const monthlyRevenue = (r.rows[0]!.values.revenue! * 30.4) / 90;
    for (const i of all) {
      if (i.monthlyImpactCents == null) continue;
      expect(i.monthlyImpactCents).toBeGreaterThan(0);
      // One-off anomalies are a month's extra cost; recurring findings are each a small share of revenue.
      expect(i.monthlyImpactCents).toBeLessThan(monthlyRevenue * ((i.evidence as { oneOff?: boolean }).oneOff ? 0.25 : 0.1));
    }
  });

  it("every insight has evidence, an estimate basis and an action, and never ranks a lane on a few loads", async () => {
    for (const i of await active()) {
      const ev = i.evidence as { facts: unknown[]; basis: string; links: unknown[]; loads?: number };
      expect(ev.facts.length).toBeGreaterThan(0);
      expect(ev.basis.length).toBeGreaterThan(10);
      expect(i.action.length).toBeGreaterThan(10);
      if (i.entityType === "lane") expect(ev.loads!).toBeGreaterThanOrEqual(20);
    }
  });

  it("a second run updates the same insights instead of adding new ones", async () => {
    const before = (await allInsights()).length;
    const r = await withOrg(ctx(), (tx) => runInsights(tx, orgId, { trigger: "manual" }));
    expect(r.created).toBe(0);
    expect(r.errors).toEqual([]);
    expect((await allInsights()).length).toBe(before);
  });
});

describe("statuses and feedback", () => {
  it("a dismissed insight stays dismissed, and comes back only when it has grown well past its size at dismissal", async () => {
    const fp = `trap_market:${ds.stories.trapMarket}`;
    const i = (await byFp(fp))!;
    await withOrg(ctx(), (tx) => tx.update(insights).set({ status: "dismissed", statusReason: "known", statusChangedAt: new Date(), dismissedImpactCents: i.monthlyImpactCents }).where(eq(insights.id, i.id)));
    await withOrg(ctx(), (tx) => runInsights(tx, orgId, { trigger: "manual" }));
    expect((await byFp(fp))!.status).toBe("dismissed");
    // As if it had been dismissed when it was a third of its size.
    await withOrg(ctx(), (tx) => tx.update(insights).set({ dismissedImpactCents: Math.round(i.monthlyImpactCents! / 3) }).where(eq(insights.id, i.id)));
    const r = await withOrg(ctx(), (tx) => runInsights(tx, orgId, { trigger: "manual" }));
    expect(r.reopened).toBe(1);
    const after = (await byFp(fp))!;
    expect(after.status).toBe("open");
    expect(after.statusReason).toMatch(/Raised again/);
  });

  it("dismissing as too small raises that detector's threshold", async () => {
    const base = (await withOrg(ctx(), (tx) => detectorThresholds(tx, orgId))).get("lane_round_trip")!;
    expect(base.dismissals).toBe(0);
    await withOrg(ctx(), (tx) => tx.insert(insights).values([1, 2].map((n) => ({
      orgId, detector: "lane_round_trip", fingerprint: `lane_round_trip:TEST${n}>X`, category: "lanes", title: "t", summary: "s", action: "a",
      status: "dismissed", statusReason: "too_small: tiny lane", statusChangedAt: new Date(), resolvedAt: new Date(),
    }))));
    const t = (await withOrg(ctx(), (tx) => detectorThresholds(tx, orgId))).get("lane_round_trip")!;
    expect(t.dismissals).toBe(2);
    expect(t.min).toBe(base.min * 2);
  });

  it("an insight no longer found is resolved, and a done one counts its savings", async () => {
    const [stale] = await withOrg(ctx(), (tx) => tx.insert(insights).values({
      orgId, detector: "underpriced_customer", fingerprint: "underpriced_customer:00000000-0000-4000-8000-000000000000", category: "customers",
      title: "Old finding", summary: "s", action: "a", monthlyImpactCents: 80_000, status: "done", doneImpactCents: 80_000,
    }).returning());
    await withOrg(ctx(), (tx) => runInsights(tx, orgId, { trigger: "manual" }));
    const after = (await allInsights()).find((i) => i.id === stale!.id)!;
    expect(after.resolvedAt).not.toBeNull();
    expect(savingsRealised(after)).toBe(80_000);
  });
});

describe("briefing", () => {
  it("the snapshot holds the latest complete week, its KPIs and the top insights", async () => {
    const s = (await withOrg(ctx(), (tx) => buildSnapshot(tx, orgId, "Demo Carrier")))!;
    expect(s.week).toMatchObject({ from: "2026-05-25", to: "2026-05-31" });
    expect(s.previousWeek).toMatchObject({ from: "2026-05-18", to: "2026-05-24" });
    expect(s.kpis.find((k) => k.key === "revenue")!.value).toMatch(/^\$[\d,]+$/);
    expect(s.insights.length).toBeGreaterThanOrEqual(5);
    expect(s.dataHealth!.score).toMatch(/^\d+\/100$/);
  });

  it("the template's text uses only figures from the snapshot", async () => {
    const s = (await withOrg(ctx(), (tx) => buildSnapshot(tx, orgId, "Demo Carrier")))!;
    const c = templateBriefing(s);
    expect(checkContent(c, s)).toEqual({ unknownNumbers: [], unknownInsights: [], problems: [] });
    expect(c.findings.length).toBeGreaterThanOrEqual(3);
    expect(c.findings[0]!.insightId).toBe(s.insights[0]!.id);
  });

  it("a model text with an invented figure is retried, then replaced by the template", async () => {
    const calls: (string | undefined)[] = [];
    const liar: BriefingWriter = async (s, feedback) => {
      calls.push(feedback);
      const c = templateBriefing(s);
      return { content: { ...c, headline: "Margin rose 37.5% to $1,234,567." }, model: "test-model", inputTokens: 100, outputTokens: 50 };
    };
    const s = (await withOrg(ctx(), (tx) => buildSnapshot(tx, orgId, "Demo Carrier")))!;
    const r = await withOrg(ctx(), (tx) => writeBriefing(tx, orgId, s, liar));
    expect(r.generator).toBe("template");
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatch(/37\.5/);
    expect(r.validation.rejected[0]!.unknownNumbers).toEqual(expect.arrayContaining(["37.5", "1234567"]));
    const usage = await withOrg(ctx(), (tx) => tx.select().from(aiUsage).where(and(eq(aiUsage.orgId, orgId), eq(aiUsage.feature, "briefing"))));
    expect(usage.length).toBeGreaterThanOrEqual(2);
  });

  it("a model text that passes the check is stored as written, with its snapshot", async () => {
    const honest: BriefingWriter = async (s) => ({ content: { ...templateBriefing(s), headline: `Net margin was ${s.kpis.find((k) => k.key === "net_margin")!.value} last week.` }, model: "test-model", inputTokens: 1, outputTokens: 1 });
    const b = (await withOrg(ctx(), (tx) => generateBriefing(tx, orgId, "Demo Carrier", { writer: honest })))!;
    expect(b.generator).toBe("ai");
    const c = briefingContent(b), s = briefingSnapshot(b);
    expect(isClean(checkContent(c, s))).toBe(true);
    expect(b.insightIds).toEqual(s.insights.map((i) => i.id));
    // One briefing per week: writing it again replaces it.
    await withOrg(ctx(), (tx) => generateBriefing(tx, orgId, "Demo Carrier", { writer: null }));
    const rows = await withOrg(ctx(), (tx) => tx.select().from(briefings).where(eq(briefings.orgId, orgId)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.generator).toBe("template");
  });

  it("emails members who have not turned it off, once, with every number from the snapshot", async () => {
    const tag = Date.now();
    const users = [`brief-a-${tag}`, `brief-b-${tag}`];
    for (const id of users) {
      await systemSql`insert into "user" (id, name, email) values (${id}, ${id}, ${`${id}@example.com`})`;
      await systemSql`insert into memberships (org_id, user_id, role) values (${orgId}, ${id}, 'member')`;
    }
    await systemSql`insert into notification_prefs (org_id, user_id, weekly_briefing) values (${orgId}, ${users[1]!}, false)`;
    const sent: Email[] = [];
    const mailer = async (e: Email) => { sent.push(e); return { ok: true }; };
    const [b] = await withOrg(ctx(), (tx) => tx.select().from(briefings).where(eq(briefings.orgId, orgId)));
    const r = await withOrg(ctx(), (tx) => emailBriefing(tx, b!, "demo-test", mailer));
    const mine = sent.filter((e) => e.to.includes(`-${tag}@`));
    expect(mine.map((e) => e.to)).toEqual([`${users[0]}@example.com`]);
    expect(r.sent).toBe(sent.length);
    const e = mine[0]!;
    expect(e.html).toContain(`/demo-test/briefings/${b!.id}`);
    expect(e.html).toContain(`/demo-test/insights/`);
    // Every figure in the email's text comes from the snapshot, apart from the links (ids, dates in URLs).
    const allowed = new Set(numbersIn(JSON.stringify(briefingSnapshot(b!))));
    const body = e.text.split("\n").filter((l) => !/https?:\/\//.test(l)).join("\n");
    expect(numbersIn(body).filter((n) => !allowed.has(n))).toEqual([]);
    // Sent once.
    const [again] = await withOrg(ctx(), (tx) => tx.select().from(briefings).where(eq(briefings.orgId, orgId)));
    expect(again!.emailedAt).not.toBeNull();
    expect((await withOrg(ctx(), (tx) => emailBriefing(tx, again!, "demo-test", mailer))).skipped).toBe(true);
    await systemSql`delete from "user" where id in ${systemSql(users)}`;
  });

  it("insights and briefings are invisible to another organisation", async () => {
    const [other] = await systemSql<{ id: string }[]>`insert into organizations (name, slug) values ('Other', ${`other-m4-${Date.now()}`}) returning id`;
    const seen = await withOrg({ orgId: other!.id }, async (tx) => ({
      insights: (await tx.execute(sql`select count(*)::int as n from insights`)) as unknown as { n: number }[],
      briefings: (await tx.execute(sql`select count(*)::int as n from briefings`)) as unknown as { n: number }[],
    }));
    expect(seen.insights[0]!.n).toBe(0);
    expect(seen.briefings[0]!.n).toBe(0);
  });
});

describe("pure helpers", () => {
  it("number extraction normalises separators and trailing zeros", () => {
    expect(numbersIn("Revenue $1,234,567.50, up 3.0% on 2,100 loads.")).toEqual(["1234567.5", "3", "2100"]);
    expect(normalizeNumber("0.90")).toBe("0.9");
  });

  it("anomaly test needs a material change beyond the usual spread", () => {
    const rule = { metric: "cost_per_mile", label: "Cost per mile", adverse: "up" as const, minRelative: 0.06 };
    expect(isAnomaly(229, [202, 205, 201, 207, 204, 206], rule)).not.toBeNull();
    expect(isAnomaly(210, [202, 205, 201, 207, 204, 206], rule)).toBeNull(); // within 6%
    expect(isAnomaly(190, [202, 205, 201, 207, 204, 206], rule)).toBeNull(); // cheaper is not adverse
    expect(isAnomaly(229, [202, 205, 201], rule)).toBeNull(); // too few months
  });

  it("schedules in the organisation's time zone", () => {
    const tz = "America/Chicago";
    const base = { timeZone: tz, dataThrough: "2026-11-30", lastInsightRunAt: null, briefedWeeks: new Set<string>() };
    // Monday 2026-11-30: 12:30 UTC is 06:30 in Chicago, 11:00 UTC is 05:00.
    expect(localParts(new Date("2026-11-30T12:30:00Z"), tz)).toMatchObject({ weekday: 1, hour: 6 });
    expect(dueJobs(new Date("2026-11-30T12:30:00Z"), base).briefing).toEqual({ weekEnd: "2026-11-29" });
    expect(dueJobs(new Date("2026-11-30T11:00:00Z"), base).briefing).toBeNull();
    expect(dueJobs(new Date("2026-12-02T18:00:00Z"), base).briefing).toBeNull(); // Wednesday: too late
    expect(dueJobs(new Date("2026-11-30T12:30:00Z"), { ...base, briefedWeeks: new Set(["2026-11-29"]) }).briefing).toBeNull();
    // Insights from 03:00 local, once a local day.
    expect(dueJobs(new Date("2026-12-02T08:30:00Z"), base).insights).toBe(false); // 02:30 Chicago
    expect(dueJobs(new Date("2026-12-02T09:30:00Z"), base).insights).toBe(true);
    expect(dueJobs(new Date("2026-12-02T20:00:00Z"), { ...base, lastInsightRunAt: new Date("2026-12-02T09:31:00Z") }).insights).toBe(false);
    expect(dueJobs(new Date("2026-12-02T20:00:00Z"), { ...base, dataThrough: null }).insights).toBe(false);
  });
});
