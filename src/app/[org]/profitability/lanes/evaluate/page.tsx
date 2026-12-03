/**
 * Load evaluator (PLAN.md 5.4, first version): enter origin, destination, rate and miles; get the expected margin
 * per mile and per day, including the typical trip to the next load after delivering at the destination, compared
 * with the carrier's own history on that lane and its average load. A GET form, so results can be shared as a link.
 */
import Link from "next/link";
import { sql } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { entityHref } from "@/components/app/explorer-page";
import { LaneTabs } from "@/components/app/lane-tabs";
import { hrefWith } from "@/components/app/period-picker";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader, EmptyState, PageHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { fmtDate, fmtMoney, fmtNum, fmtNum1, fmtPerMile } from "@/lib/format";
import { one, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { getCostModel } from "@/metrics/facts";
import { evaluateLoad, evaluatorContext } from "@/metrics/lanes";
import { dataCoverage } from "@/metrics/query";

export const metadata = { title: "Load evaluator" };

const signedMoney = (c: number | null | undefined) => (c == null ? "—" : c < 0 ? `−${fmtMoney(-c)}` : fmtMoney(c));
const signedPerMile = (c: number | null | undefined) => (c == null ? "—" : c < 0 ? `−${fmtPerMile(-c)}` : fmtPerMile(c));
const num = (v: string | undefined) => {
  if (!v) return null;
  const n = Number(v.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export default async function EvaluatePage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);
  const origin = one(sp.origin), dest = one(sp.dest);
  const rate = num(one(sp.rate)), loaded = num(one(sp.miles)), empty = num(one(sp.empty));

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    // Markets the carrier has run, busiest first, then the rest alphabetically.
    const markets = (await tx.execute(sql`
      select m.code, m.name, coalesce(u.n, 0)::int as n
      from markets m left join (
        select code, count(*) as n from (select origin_market as code from fact_load union all select dest_market from fact_load) x group by 1
      ) u on u.code = m.code
      order by (coalesce(u.n, 0) > 0) desc, m.name`)) as unknown as { code: string; name: string; n: number }[];
    const known = new Set(markets.map((m) => m.code));
    if (!origin || !dest || rate == null || !known.has(origin) || !known.has(dest) || origin === dest) return { cov, markets, result: null };
    const model = await getCostModel(tx, ctx.org.id);
    const c = await evaluatorContext(tx, cov.last, origin, dest, model);
    const e = evaluateLoad({ origin, dest, rateCents: Math.round(rate * 100), loadedMiles: loaded, emptyMiles: empty }, c);
    return { cov, markets, result: { c, e } };
  });
  const base = `/${slug}/profitability/lanes/evaluate`;
  if (!data) return (<><PageHeader title="Load evaluator" /><LaneTabs slug={slug} active="evaluate" /><EmptyState title="No loads yet">The evaluator uses your own history; import a load export first.</EmptyState></>);
  const { cov, markets, result } = data;
  const name = (code: string | undefined) => markets.find((m) => m.code === code)?.name ?? code ?? "";
  const used = markets.filter((m) => m.n > 0);
  const others = markets.filter((m) => m.n === 0);
  const options = (
    <>
      <optgroup label="Markets you run">{used.map((m) => <option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}</optgroup>
      <optgroup label="Other markets">{others.map((m) => <option key={m.code} value={m.code}>{m.name} ({m.code})</option>)}</optgroup>
    </>
  );

  return (
    <>
      <PageHeader title="Load evaluator" description={<>Is this load worth taking? Priced with your costs over the 90 days to {fmtDate(cov.last)}, including what it usually takes to get the truck to its next load from the destination.</>} />
      <LaneTabs slug={slug} active="evaluate" />

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="The load" />
          <CardBody>
            <form method="get" action={base} className="grid gap-3">
              <Field label="Pickup market"><Select name="origin" defaultValue={origin ?? used[0]?.code} className="w-full" required>{options}</Select></Field>
              <Field label="Delivery market"><Select name="dest" defaultValue={dest ?? ""} className="w-full" required><option value="" disabled>Choose…</option>{options}</Select></Field>
              <Field label="All-in rate ($)" hint="Linehaul plus fuel surcharge."><Input name="rate" inputMode="decimal" defaultValue={one(sp.rate) ?? ""} placeholder="2,450" required /></Field>
              <Field label="Loaded miles" hint="Leave empty to use your average on this lane, or the distance between the markets."><Input name="miles" inputMode="numeric" defaultValue={one(sp.miles) ?? ""} /></Field>
              <Field label="Empty miles to the pickup" hint="From where the truck is now."><Input name="empty" inputMode="numeric" defaultValue={one(sp.empty) ?? ""} placeholder="0" /></Field>
              <Button type="submit">Evaluate</Button>
              {origin && dest && origin === dest && <p role="alert" className="text-sm text-bad">Pickup and delivery are the same market; this version prices loads between markets.</p>}
            </form>
          </CardBody>
        </Card>

        <div className="space-y-4 lg:col-span-2">
          {!result && (
            <EmptyState title="Enter a load to price it">
              The evaluator uses your fleet&apos;s recent variable cost per mile, your cost model&apos;s fixed cost per truck-day, and, from your own
              history, how long trucks wait and how far they drive empty after delivering in the destination market.
            </EmptyState>
          )}
          {result && !result.e && <EmptyState title="Not enough to price this load">Enter the loaded miles: there is no history on this lane and the markets have no distance on file.</EmptyState>}
          {result?.e && (() => {
            const { c, e } = result;
            const tone = e.verdict === "better" ? "border-good/50" : e.verdict === "worse" ? "border-bad/50" : "border-border";
            return (
              <>
                <Card className={cn("border-2", tone)}>
                  <CardBody>
                    <p className="text-xs text-muted">{name(origin)} → {name(dest)} · {fmtMoney(Math.round(rate! * 100))} for {fmtNum(e.loadedMiles)} loaded miles ({fmtPerMile(e.revenuePerLoadedMile)} per loaded mile)</p>
                    <p className={cn("mt-1 text-lg font-semibold", e.verdict === "better" ? "text-good" : e.verdict === "worse" ? "text-bad" : "")}>
                      {e.verdict === "better" ? "Better than your average load" : e.verdict === "worse" ? "Worse than your average load" : "About your average load"}
                    </p>
                    <p className="mt-1 text-sm">{e.verdictText}</p>
                  </CardBody>
                </Card>
                <div className="grid gap-4 md:grid-cols-2">
                  <Card>
                    <CardHeader title="This load" description={`${fmtNum(e.totalMiles)} miles, about ${fmtNum1(e.days)} truck-days at ${fmtNum(c.milesPerDay)} loaded miles a day`} />
                    <CardBody>
                      <dl className="num grid grid-cols-2 gap-y-1 text-sm">
                        <dt className="text-muted">Rate</dt><dd className="text-right">{fmtMoney(Math.round(rate! * 100))}</dd>
                        <dt className="text-muted">Variable cost ({fmtPerMile(c.variableCentsPerMile)}/mi)</dt><dd className="text-right">−{fmtMoney(e.variableCost)}</dd>
                        <dt className="text-muted">Fixed cost ({fmtMoney(c.fixedCentsPerDay)}/day)</dt><dd className="text-right">−{fmtMoney(e.fixedCost)}</dd>
                        <dt className="border-t border-border pt-1 font-medium">Net margin</dt><dd className={cn("border-t border-border pt-1 text-right font-medium", e.netMargin < 0 && "text-bad")}>{signedMoney(e.netMargin)}</dd>
                        <dt className="text-muted">Per mile</dt><dd className={cn("text-right", e.netMargin < 0 && "text-bad")}>{signedPerMile(e.marginPerMile)}</dd>
                        <dt className="text-muted">Per day on the road</dt><dd className={cn("text-right", e.netMargin < 0 && "text-bad")}>{signedMoney(e.marginPerDay)}</dd>
                      </dl>
                    </CardBody>
                  </Card>
                  <Card>
                    <CardHeader title="Including the trip after delivery" description={c.dest.fromFleet ? `Few deliveries to ${name(dest)} in 90 days; using your fleet average` : `From ${fmtNum(c.dest.deliveries)} deliveries to ${name(dest)} in 90 days`} />
                    <CardBody>
                      <dl className="num grid grid-cols-2 gap-y-1 text-sm">
                        <dt className="text-muted">Days to the next load</dt><dd className="text-right">{fmtNum1(c.dest.nextDays)}</dd>
                        <dt className="text-muted">Empty miles to it</dt><dd className="text-right">{fmtNum(c.dest.nextEmptyMiles)}</dd>
                        <dt className="text-muted">Cost of that</dt><dd className="text-right">−{fmtMoney(e.costAfter)}</dd>
                        <dt className="border-t border-border pt-1 font-medium">Round-trip margin</dt><dd className={cn("border-t border-border pt-1 text-right font-medium", e.roundTripMargin < 0 && "text-bad")}>{signedMoney(e.roundTripMargin)}</dd>
                        <dt className="text-muted">Per mile</dt><dd className={cn("text-right", e.roundTripMargin < 0 && "text-bad")}>{signedPerMile(e.roundTripPerMile)}</dd>
                        <dt className="text-muted">Per truck-day</dt><dd className={cn("text-right font-medium", e.roundTripMargin < 0 && "text-bad")}>{signedMoney(e.roundTripPerDay)}</dd>
                      </dl>
                      <p className="mt-2 text-xs text-muted">Round-trip margin leaves out the empty miles to this pickup and adds the destination&apos;s usual cost to reach the next load.</p>
                    </CardBody>
                  </Card>
                </div>
                <Card>
                  <CardHeader title="Compared with your history" description="The 90 days to the end of your data" />
                  <CardBody className="overflow-x-auto">
                    <table className="num w-full text-sm">
                      <thead className="text-left text-xs text-muted"><tr><th className="py-1 font-medium" /><th className="py-1 text-right font-medium">Rate / loaded mi</th><th className="py-1 text-right font-medium">Margin / mi</th><th className="py-1 text-right font-medium">Round-trip / mi</th><th className="py-1 text-right font-medium">Round-trip / day</th></tr></thead>
                      <tbody>
                        <tr className="border-t border-border font-medium"><td className="py-1">This load</td><td className="py-1 text-right">{fmtPerMile(e.revenuePerLoadedMile)}</td><td className="py-1 text-right">{signedPerMile(e.marginPerMile)}</td><td className="py-1 text-right">{signedPerMile(e.roundTripPerMile)}</td><td className="py-1 text-right">{signedMoney(e.roundTripPerDay)}</td></tr>
                        <tr className="border-t border-border">
                          <td className="py-1">{c.lane ? <Link href={hrefWith(entityHref(slug, "lane", `${origin}>${dest}`), { period: "quarter" })} className="hover:text-brand hover:underline">{origin} → {dest}: {fmtNum(c.lane.loads)} loads</Link> : `${origin} → ${dest}: fewer than 3 loads`}</td>
                          <td className="py-1 text-right">{fmtPerMile(c.lane?.revenue_per_loaded_mile)}</td><td className="py-1 text-right">{signedPerMile(c.lane?.margin_per_mile)}</td><td className="py-1 text-right">{signedPerMile(c.lane?.round_trip_margin_per_mile)}</td><td className="py-1 text-right">{signedMoney(c.lane?.round_trip_margin_per_day)}</td>
                        </tr>
                        <tr className="border-t border-border"><td className="py-1">All your loads</td><td className="py-1 text-right">{fmtPerMile(c.fleet.revenue_per_loaded_mile)}</td><td className="py-1 text-right">{signedPerMile(c.fleet.margin_per_mile)}</td><td className="py-1 text-right">{signedPerMile(c.fleet.round_trip_margin_per_mile)}</td><td className="py-1 text-right">{signedMoney(c.fleet.round_trip_margin_per_day)}</td></tr>
                      </tbody>
                    </table>
                    <p className="mt-2 text-xs text-muted">Round-trip figures count the days loaded and the days until the next load, the same way for this load and your history. Estimates. Costs use your <Link href={`/${slug}/settings/cost-model`} className="text-brand hover:underline">cost model</Link> where your data has no actual cost.</p>
                  </CardBody>
                </Card>
              </>
            );
          })()}
        </div>
      </div>
    </>
  );
}
