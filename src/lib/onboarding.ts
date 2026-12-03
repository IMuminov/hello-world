/**
 * Getting started (PLAN.md section 15, M7): the steps from a new account to the first Weekly Briefing, worked out
 * from the data rather than ticked by hand, so the checklist is always true.
 */
import { sql } from "drizzle-orm";
import type { Tx } from "@/db/client";

export type Step = { key: string; title: string; detail: string; href: string; cta: string; done: boolean; optional?: boolean };

export async function gettingStarted(tx: Tx, slug: string): Promise<{ steps: Step[]; done: number; required: number; complete: boolean }> {
  const [r] = (await tx.execute(sql`
    select exists (select 1 from loads) as loads,
      exists (select 1 from fuel_transactions) or exists (select 1 from telematics_daily) as ops,
      exists (select 1 from data_quality_runs) as health,
      exists (select 1 from audit_log where action = 'cost_model.updated') as cost_model,
      exists (select 1 from briefings) as briefing,
      (select count(*) from memberships where org_id = nullif(current_setting('app.org_id', true), '')::uuid) > 1 as team`)) as unknown as Record<string, boolean>[];
  const has = r ?? {};
  const b = `/${slug}`;
  const steps: Step[] = [
    { key: "loads", title: "Add your loads", detail: "Upload a load (trip) export from your dispatch system, or have it emailed to you nightly. Three to six months is ideal.", href: `${b}/data/imports`, cta: "Import loads", done: Boolean(has.loads) },
    { key: "ops", title: "Connect your ELD or fuel card", detail: "Adds real fuel cost, idle time and miles per truck. Direct for Motive and Samsara; any system by file.", href: `${b}/data/connections`, cta: "Connect", done: Boolean(has.ops), optional: true },
    { key: "health", title: "Check Data Health", detail: "See what is missing or odd in the data, and fix unknown units in a click.", href: `${b}/data/health`, cta: "Open Data Health", done: Boolean(has.health) },
    { key: "cost_model", title: "Review your cost model", detail: "Driver pay, insurance, truck payments and overhead per mile. Defaults work; your own numbers make margins exact.", href: `${b}/settings/cost-model`, cta: "Review costs", done: Boolean(has.cost_model) },
    { key: "briefing", title: "Read your first Weekly Briefing", detail: "Written as soon as a full week of loads is in, then every Monday morning by email.", href: `${b}/briefings`, cta: "Open briefings", done: Boolean(has.briefing) },
    { key: "team", title: "Invite your team", detail: "Dispatchers, your accountant, a partner. Unlimited users on every plan.", href: `${b}/settings/team`, cta: "Invite", done: Boolean(has.team), optional: true },
  ];
  const req = steps.filter((s) => !s.optional);
  const done = req.filter((s) => s.done).length;
  return { steps, done, required: req.length, complete: done === req.length };
}
