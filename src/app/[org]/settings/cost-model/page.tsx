/**
 * Settings → Cost model (PLAN.md section 6, "Cost model"). Every cost the data does not record comes from here.
 * Saving rebuilds the facts, so margins change everywhere at once: Overview, Profitability, Lanes and insights.
 */
import { sql } from "drizzle-orm";
import { withOrg } from "@/db/client";
import { ActionForm } from "@/components/app/forms";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { fmtDateTime, fmtMoney, fmtPct } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { COST_MODEL_FIELDS, DEFAULT_COST_MODEL, fixedCentsPerDay, toFormValue, UNIT_SUFFIX } from "@/metrics/cost-model";
import { costModelHistory, getCostModel } from "@/metrics/facts";
import { resetCostModelAction, saveCostModelAction } from "./actions";

export const metadata = { title: "Cost model" };

export default async function CostModelPage({ params }: { params: Promise<{ org: string }> }) {
  const { org: slug } = await params;
  const ctx = await requireOrg(slug);
  const editable = can.editCostModel(ctx.role) && (!ctx.org.isDemo || ctx.isOperator);
  const { model, history, shares } = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const rows = (await tx.execute(sql`
      select count(*)::int as loads,
        count(*) filter (where driver_pay_is_actual)::int as pay, count(*) filter (where fuel_is_actual)::int as fuel,
        count(*) filter (where maintenance_is_actual)::int as maint, count(*) filter (where miles_estimated)::int as miles
      from fact_load f where f.org_id = nullif(current_setting('app.org_id', true), '')::uuid
        and f.delivery_date > (select max(delivery_date) - 365 from fact_load where org_id = f.org_id)`)) as unknown as { loads: number; pay: number; fuel: number; maint: number; miles: number }[];
    return { model: await getCostModel(tx, ctx.org.id), history: await costModelHistory(tx, ctx.org.id, 5), shares: rows[0] ?? null };
  });
  const groups = [...new Set(COST_MODEL_FIELDS.map((f) => f.group))];
  const share = (n: number | undefined) => (shares?.loads ? fmtPct((n ?? 0) / shares.loads, 0) : "—");
  const replacedBy: Record<string, string> = {
    Driver: `Your loads carry driver pay on ${share(shares?.pay)} of loads in the last year; the rest use this rate.`,
    Fuel: `Fuel economy and prices come from your fuel and ELD data on ${share(shares?.fuel)} of loads.`,
    Equipment: `Maintenance comes from your repair records on ${share(shares?.maint)} of loads.`,
    "Fixed costs": "Used for every load until accounting is connected.",
  };

  const fields = (
            <fieldset disabled={!editable} className="space-y-6">
              {groups.map((g) => (
                <section key={g}>
                  <h3 className="text-sm font-semibold">{g}</h3>
                  {replacedBy[g] && <p className="text-xs text-muted">{replacedBy[g]}</p>}
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {COST_MODEL_FIELDS.filter((f) => f.group === g).map((f) => {
                      const changed = model[f.key] !== DEFAULT_COST_MODEL[f.key];
                      return (
                        <label key={f.key} className="block text-sm">
                          <span className="mb-1 flex items-center gap-1.5 font-medium">{f.label}{changed && <Badge tone="brand" className="py-0 text-[10px]">changed</Badge>}</span>
                          <span className="flex items-center gap-2">
                            <Input name={f.key} defaultValue={toFormValue(f.unit, model[f.key])} inputMode="decimal" className="num w-32" aria-describedby={`${f.key}-help`} />
                            <span className="text-xs text-muted">{UNIT_SUFFIX[f.unit]}</span>
                          </span>
                          <span id={`${f.key}-help`} className="mt-1 block text-xs text-muted">
                            {f.help} Industry default {toFormValue(f.unit, DEFAULT_COST_MODEL[f.key])}.
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              ))}
            </fieldset>
  );

  return (
    <div className="grid items-start gap-5 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader
          title="Cost model"
          description="Costs your data does not record are estimated with these values. Saving recalculates every margin in the product: Overview, Profitability, Lanes and insights."
        />
        <CardBody>
          {!editable && (
            <p className="mb-4 rounded-md bg-surface-2 px-3 py-2 text-sm text-muted">
              {ctx.org.isDemo ? "The demo account is read-only." : "Only admins and owners can change the cost model."} You can see the values in use below.
            </p>
          )}
          {editable ? (
            <ActionForm action={saveCostModelAction.bind(null, slug)} submit="Save and recalculate" pendingLabel="Recalculating…" hint="Rebuilding margins for every load; this can take a few seconds.">
              {fields}
            </ActionForm>
          ) : fields}
        </CardBody>
      </Card>

      <div className="space-y-5">
        <Card>
          <CardHeader title="In use" />
          <CardBody className="space-y-2 text-sm">
            <p>Fixed cost per truck-day: <span className="num font-medium">{fmtMoney(fixedCentsPerDay(model))}</span></p>
            <p className="text-muted">
              Defaults come from ATRI&apos;s operational cost study (2025 data: $2.336 per mile in total, about 86,000 miles per truck a year).
              Replace them with your own figures as you know them; connecting accounting will replace the fixed costs with actuals.
            </p>
            {shares && shares.miles > 0 && <p className="text-muted">Miles were estimated on {share(shares.miles)} of loads because they were missing in the data.</p>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Changes" />
          <CardBody>
            {history.length === 0 ? (
              <p className="text-sm text-muted">Using the industry defaults. No changes yet.</p>
            ) : (
              <ul className="space-y-1 text-sm">
                {history.map((h, i) => (
                  <li key={i}><span className="num">{fmtDateTime(h.createdAt)}</span> <span className="text-muted">by {h.createdBy ?? "set-up"}</span></li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        {editable && (
          <Card>
            <CardHeader title="Start over" />
            <CardBody>
              <ActionForm action={resetCostModelAction.bind(null, slug)} submit="Reset to industry defaults" pendingLabel="Recalculating…">
                <p className="text-sm text-muted">Puts every value back to the default above and recalculates margins.</p>
              </ActionForm>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
