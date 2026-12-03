/**
 * One load (PLAN.md 5.3): its margin waterfall, where each cost came from (data or cost model), its stops and
 * charges, and the truck's load before and after it, which is where its empty miles and waiting come from.
 */
import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { sql } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { withOrg } from "@/db/client";
import { entityHref } from "@/components/app/explorer-page";
import { marginSteps, Waterfall } from "@/components/charts/waterfall";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader, PageHeader } from "@/components/ui/card";
import { fmtDateTime, fmtMoney, fmtNum, fmtNum1, fmtPerMile } from "@/lib/format";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { laneLabel } from "@/metrics/definitions";
import { laneNames, marketNames } from "@/metrics/explorer";

export const metadata = { title: "Load" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LoadRow = {
  load_id: string; reference: string; status: string; equipment_type: string | null; dispatcher: string | null;
  customer_id: string | null; customer: string | null; truck_id: string | null; truck: string | null; driver_id: string | null; driver: string | null;
  pickup_at: string | null; delivery_at: string | null; origin_city: string | null; origin_state: string | null; dest_city: string | null; dest_state: string | null;
  lane: string | null; source: string;
  loaded_miles: number; empty_miles: number; total_miles: number; miles_estimated: boolean; truck_days: number; run_days: number;
  revenue_cents: number; linehaul_cents: number; fsc_cents: number; accessorial_cents: number;
  fuel_cents: number; fuel_gallons: number; fuel_is_actual: boolean; driver_pay_cents: number; driver_pay_is_actual: boolean;
  tolls_cents: number; maintenance_cents: number; tires_cents: number; maintenance_is_actual: boolean; variable_cost_cents: number;
  contribution_cents: number; fixed_cost_cents: number; net_margin_cents: number;
  reposition_in_cents: number; reposition_out_cents: number; next_empty_miles: number; next_days: number; next_is_estimated: boolean;
  next_load_id: string | null; next_reference: string | null; prev_load_id: string | null; prev_reference: string | null;
};
type Stop = { seq: number; stop_type: string; facility: string | null; city: string | null; state: string | null; appt_start: string | null; appt_end: string | null; arrived_at: string | null; departed_at: string | null };
type Charge = { charge_type: string; amount_cents: number; description: string | null };

export default async function LoadPage({ params }: { params: Promise<{ org: string; id: string }> }) {
  const { org: slug, id } = await params;
  const ctx = await requireOrg(slug);
  if (!UUID.test(id)) notFound();
  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const rows = (await tx.execute(sql`
      select f.load_id, l.reference, l.status, l.equipment_type, f.dispatcher, f.customer_id, c.name as customer, f.truck_id, t.unit_number as truck,
        f.driver_id, d.name as driver, l.pickup_at::text, l.delivery_at::text, l.origin_city, l.origin_state, l.dest_city, l.dest_state, f.lane, l.source,
        f.loaded_miles, f.empty_miles, f.total_miles, f.miles_estimated, f.truck_days, f.run_days,
        f.revenue_cents::float8 as revenue_cents, f.linehaul_cents::float8 as linehaul_cents, f.fsc_cents::float8 as fsc_cents, f.accessorial_cents::float8 as accessorial_cents,
        f.fuel_cents::float8 as fuel_cents, f.fuel_gallons, f.fuel_is_actual, f.driver_pay_cents::float8 as driver_pay_cents, f.driver_pay_is_actual,
        f.tolls_cents::float8 as tolls_cents, f.maintenance_cents::float8 as maintenance_cents, f.tires_cents::float8 as tires_cents, f.maintenance_is_actual,
        f.variable_cost_cents::float8 as variable_cost_cents, f.contribution_cents::float8 as contribution_cents, f.fixed_cost_cents::float8 as fixed_cost_cents,
        f.net_margin_cents::float8 as net_margin_cents, f.reposition_in_cents::float8 as reposition_in_cents, f.reposition_out_cents::float8 as reposition_out_cents,
        f.next_empty_miles, f.next_days, f.next_is_estimated, f.next_load_id, nl.reference as next_reference,
        pf.load_id as prev_load_id, pl.reference as prev_reference
      from fact_load f
      join loads l on l.id = f.load_id
      left join customers c on c.id = f.customer_id
      left join trucks t on t.id = f.truck_id
      left join drivers d on d.id = f.driver_id
      left join loads nl on nl.id = f.next_load_id
      left join fact_load pf on pf.next_load_id = f.load_id
      left join loads pl on pl.id = pf.load_id
      where f.load_id = ${id}::uuid limit 1`)) as unknown as LoadRow[];
    const load = rows[0];
    if (!load) return null;
    const stops = (await tx.execute(sql`
      select s.seq, s.stop_type, fa.name as facility, fa.city, fa.state, s.appt_start::text, s.appt_end::text, s.arrived_at::text, s.departed_at::text
      from load_stops s left join facilities fa on fa.id = s.facility_id where s.load_id = ${id}::uuid order by s.seq`)) as unknown as Stop[];
    const charges = (await tx.execute(sql`select charge_type, amount_cents, description from load_charges where load_id = ${id}::uuid order by amount_cents desc`)) as unknown as Charge[];
    return { load, stops, charges, names: await marketNames(tx) };
  });
  if (!data) notFound();
  const { load: l, stops, charges, names } = data;
  const hidePay = !can.viewDriverPay(ctx.role);
  const n = (v: number | string) => Number(v);
  const v = {
    revenue: n(l.revenue_cents), fuel_cost: n(l.fuel_cents), driver_pay: n(l.driver_pay_cents), tolls: n(l.tolls_cents),
    maintenance: n(l.maintenance_cents) + n(l.tires_cents), variable_cost: n(l.variable_cost_cents), contribution: n(l.contribution_cents),
    fixed_cost: n(l.fixed_cost_cents), net_margin: n(l.net_margin_cents), reposition_in: n(l.reposition_in_cents), reposition_out: n(l.reposition_out_cents),
    loaded_miles: n(l.loaded_miles), next_empty_miles: n(l.next_empty_miles),
  };
  const tm = n(l.total_miles);
  const td = n(l.truck_days), rd = n(l.run_days);
  const dwell = (s: Stop) => (s.arrived_at && s.departed_at ? (Date.parse(s.departed_at) - Date.parse(s.arrived_at)) / 3_600_000 : null);
  const link = (href: string, text: string | null) => (text ? <Link href={href} className="font-medium hover:text-brand hover:underline">{text}</Link> : <span>—</span>);

  return (
    <>
      <Link href={`/${slug}/profitability/loads`} className="mb-2 inline-flex items-center gap-1 text-xs text-muted hover:text-text"><ArrowLeft className="h-3.5 w-3.5" aria-hidden />Loads</Link>
      <PageHeader
        title={`Load ${l.reference}`}
        description={<>{[l.origin_city, l.origin_state].filter(Boolean).join(", ") || "—"} → {[l.dest_city, l.dest_state].filter(Boolean).join(", ") || "—"} · picked up {fmtDateTime(l.pickup_at)}, delivered {fmtDateTime(l.delivery_at)}</>}
      />
      <dl className="mb-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <div><dt className="inline text-muted">Customer: </dt><dd className="inline">{link(l.customer_id ? entityHref(slug, "customer", l.customer_id) : "", l.customer)}</dd></div>
        <div><dt className="inline text-muted">Lane: </dt><dd className="inline">{link(l.lane ? entityHref(slug, "lane", l.lane) : "", l.lane ? `${laneLabel(l.lane)} (${laneNames(l.lane, names)})` : null)}</dd></div>
        <div><dt className="inline text-muted">Truck: </dt><dd className="inline">{link(l.truck_id ? entityHref(slug, "truck", l.truck_id) : "", l.truck)}</dd></div>
        <div><dt className="inline text-muted">Driver: </dt><dd className="inline">{link(l.driver_id ? entityHref(slug, "driver", l.driver_id) : "", l.driver)}</dd></div>
        <div><dt className="inline text-muted">Dispatcher: </dt><dd className="inline">{link(l.dispatcher ? entityHref(slug, "dispatcher", l.dispatcher) : "", l.dispatcher)}</dd></div>
        <div><dt className="inline text-muted">Equipment: </dt><dd className="inline">{(l.equipment_type ?? "—").replace("_", " ")}</dd></div>
        <div><dt className="inline text-muted">Source: </dt><dd className="inline">{l.source.replace(/^file:/, "file: ")}</dd></div>
      </dl>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader title="Margin waterfall" description={`${fmtNum(l.loaded_miles)} loaded + ${fmtNum(l.empty_miles)} empty = ${fmtNum(tm)} miles; ${fmtNum1(td)} truck-days`} />
          <CardBody>
            <Waterfall miles={tm} steps={marginSteps(v, { hideDriverPay: hidePay, roundTrip: true, estimated: { fuel: !l.fuel_is_actual, driver: !l.driver_pay_is_actual, maintenance: !l.maintenance_is_actual } })} />
            <p className="mt-3 text-sm">
              Margin per mile <span className={cn("num font-medium", v.net_margin < 0 && "text-bad")}>{tm ? signedPerMile(v.net_margin / tm) : "—"}</span>
              {" "}· margin per truck-day <span className={cn("num font-medium", v.net_margin < 0 && "text-bad")}>{td ? signedMoney(v.net_margin / td) : "—"}</span>
            </p>
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Where the numbers come from" />
          <CardBody>
            <ul className="space-y-2 text-sm">
              <Source ok={!l.miles_estimated} yes="Miles as recorded on the load." no="Miles were missing and are estimated from the markets (straight line × 1.17)." />
              <Source ok={l.fuel_is_actual} yes={`Fuel: ${fmtNum1(l.fuel_gallons)} gallons at the truck's own fuel economy and the price it paid that month.`} no={`Fuel: ${fmtNum1(l.fuel_gallons)} gallons using the cost model's fuel economy or diesel price.`} />
              {!hidePay && <Source ok={l.driver_pay_is_actual} yes="Driver pay as recorded on the load, plus benefits." no="Driver pay from the cost model's rate per mile, plus benefits." />}
              <Source ok={l.maintenance_is_actual} yes="Maintenance from the truck's repair records that month, by miles." no="Maintenance and tires from the cost model's rate per mile." />
              <Source ok={false} no={`Fixed cost: ${fmtNum1(td)} truck-days × the cost model's daily fixed cost.`} />
            </ul>
            <h3 className="mt-4 text-xs font-medium uppercase tracking-wide text-muted">Revenue</h3>
            <dl className="num mt-1 grid grid-cols-2 gap-y-0.5 text-sm">
              <dt className="text-muted">Linehaul</dt><dd className="text-right">{fmtMoney(l.linehaul_cents)}</dd>
              <dt className="text-muted">Fuel surcharge</dt><dd className="text-right">{fmtMoney(l.fsc_cents)}</dd>
              <dt className="text-muted">Accessorials</dt><dd className="text-right">{fmtMoney(l.accessorial_cents)}</dd>
              {charges.filter((c) => c.charge_type !== "linehaul" && c.charge_type !== "fsc").map((c, i) => (
                <Fragment key={i}><dt className="pl-3 text-muted capitalize">{c.description ?? c.charge_type}</dt><dd className="text-right text-muted">{fmtMoney(c.amount_cents)}</dd></Fragment>
              ))}
              <dt className="text-muted">Revenue per loaded mile</dt><dd className="text-right">{fmtPerMile(n(l.loaded_miles) ? v.revenue / n(l.loaded_miles) : null)}</dd>
            </dl>
          </CardBody>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="The truck before and after" description="Empty miles and waiting before pickup are charged to this load; what happened after delivery is charged in its round-trip margin" />
        <CardBody className="grid gap-4 text-sm md:grid-cols-2">
          <div>
            <p className="text-xs text-muted">Before pickup</p>
            <p>{fmtNum(l.empty_miles)} empty miles and {fmtNum1(Math.max(0, td - rd))} days {l.prev_load_id ? <>after load {link(`/${slug}/profitability/loads/${l.prev_load_id}`, l.prev_reference)}</> : "(first load of this truck in the data)"}, costing {fmtMoney(v.reposition_in)}.</p>
          </div>
          <div>
            <p className="text-xs text-muted">After delivery</p>
            {l.next_is_estimated ? (
              <p>No next load yet. Trucks delivering in this market usually run {fmtNum(l.next_empty_miles)} empty miles over {fmtNum1(l.next_days)} days before their next load, about {fmtMoney(v.reposition_out)}.</p>
            ) : (
              <p>{fmtNum(l.next_empty_miles)} empty miles and {fmtNum1(l.next_days)} days before load {link(`/${slug}/profitability/loads/${l.next_load_id}`, l.next_reference)}, costing {fmtMoney(v.reposition_out)}.</p>
            )}
          </div>
        </CardBody>
      </Card>

      <Card className="mt-4 overflow-x-auto">
        <CardHeader title="Stops" />
        <table className="num w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2 font-medium">#</th><th className="px-2 py-2 font-medium">Type</th><th className="px-2 py-2 font-medium">Facility</th><th className="px-2 py-2 font-medium">Appointment</th><th className="px-2 py-2 font-medium">Arrived</th><th className="px-2 py-2 font-medium">Departed</th><th className="px-4 py-2 text-right font-medium">Time on site</th></tr></thead>
          <tbody>
            {stops.length === 0 && <tr><td colSpan={7} className="px-4 py-4 text-muted">No stop times in the data for this load.</td></tr>}
            {stops.map((s) => {
              const h = dwell(s);
              const late = s.appt_end && s.arrived_at && Date.parse(s.arrived_at) > Date.parse(s.appt_end);
              return (
                <tr key={s.seq} className="border-t border-border">
                  <td className="px-4 py-1.5">{s.seq}</td>
                  <td className="px-2 py-1.5 capitalize">{s.stop_type}</td>
                  <td className="px-2 py-1.5">{s.facility ?? "—"}{s.city && <span className="block text-xs text-muted">{s.city}, {s.state}</span>}</td>
                  <td className="px-2 py-1.5">{s.appt_start ? `${fmtDateTime(s.appt_start)}${s.appt_end ? ` – ${new Date(s.appt_end).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : ""}` : "—"}</td>
                  <td className="px-2 py-1.5">{fmtDateTime(s.arrived_at)}{late && <Badge tone="warn" className="ml-1 py-0">late</Badge>}</td>
                  <td className="px-2 py-1.5">{fmtDateTime(s.departed_at)}</td>
                  <td className={cn("px-4 py-1.5 text-right", h != null && h > 4 && "text-warn")}>{h == null ? "—" : `${fmtNum1(h)} h`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function Source({ ok, yes, no }: { ok: boolean; yes?: string; no: string }) {
  return (
    <li className="flex items-start gap-2">
      <Badge tone={ok ? "good" : "warn"} className="mt-0.5 shrink-0 py-0">{ok ? "actual" : "estimated"}</Badge>
      <span>{ok ? yes : no}</span>
    </li>
  );
}

const signedMoney = (c: number) => (c < 0 ? `−${fmtMoney(-c)}` : fmtMoney(c));
const signedPerMile = (c: number) => (c < 0 ? `−${fmtPerMile(-c)}` : fmtPerMile(c));
