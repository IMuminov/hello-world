/**
 * Loads: the drill-through behind every Overview number. Totals at the top come from queryMetrics with the same
 * filters as the list, so they always equal the tile that linked here. Each load opens its detail page with the
 * margin waterfall.
 */
import Link from "next/link";
import { sql } from "drizzle-orm";
import { X } from "lucide-react";
import { withOrg } from "@/db/client";
import { hrefWith, PeriodPicker } from "@/components/app/period-picker";
import { Badge } from "@/components/ui/badge";
import { Card, EmptyState, PageHeader } from "@/components/ui/card";
import { fmtDate, fmtMoney, fmtNum, fmtPerMile } from "@/lib/format";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { laneLabel } from "@/metrics/definitions";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { dataCoverage, filterSql, queryMetrics, type Filters } from "@/metrics/query";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const FILTER_DIMS = [
  { key: "lane", label: "Lane" }, { key: "customer", label: "Customer" }, { key: "truck", label: "Truck" }, { key: "driver", label: "Driver" },
  { key: "dispatcher", label: "Dispatcher" }, { key: "equipment_type", label: "Equipment" }, { key: "origin_market", label: "Origin" }, { key: "dest_market", label: "Destination" },
] as const;

const SORTS: Record<string, { label: string; sql: string }> = {
  date: { label: "Delivered", sql: "f.delivery_date" },
  revenue: { label: "Revenue", sql: "f.revenue_cents" },
  miles: { label: "Miles", sql: "f.total_miles" },
  empty_miles: { label: "Empty miles", sql: "f.empty_miles" },
  cost_per_mile: { label: "Cost / mi", sql: "(f.variable_cost_cents + f.fixed_cost_cents) / nullif(f.total_miles, 0)" },
  margin: { label: "Net margin", sql: "f.net_margin_cents" },
  margin_per_mile: { label: "Margin / mi", sql: "f.net_margin_cents / nullif(f.total_miles, 0)" },
  margin_per_day: { label: "Margin / day", sql: "f.net_margin_cents / nullif(f.truck_days, 0)" },
};
const PAGE = 50;

type LoadRow = {
  load_id: string; reference: string; delivery_date: string; customer: string | null; lane: string | null; truck: string | null; driver: string | null;
  loaded_miles: number; empty_miles: number; total_miles: number; miles_estimated: boolean; truck_days: number;
  revenue_cents: number; total_cost_cents: number; net_margin_cents: number; costs_estimated: boolean;
};

export default async function LoadsPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org: slug } = await params;
  const sp = await searchParams;
  const ctx = await requireOrg(slug);

  const filters: Filters = {};
  for (const d of FILTER_DIMS) { const v = one(sp[d.key]); if (v) filters[d.key] = v; }
  const sortKey = SORTS[one(sp.sort) ?? ""] ? one(sp.sort)! : "date";
  const dir = one(sp.dir) === "asc" ? "asc" : one(sp.dir) === "desc" ? "desc" : sortKey === "date" ? "desc" : sortKey.startsWith("margin") ? "asc" : "desc";
  const page = Math.max(1, Number(one(sp.page)) || 1);

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    const period = resolvePeriod({ period: one(sp.period), from: one(sp.from), to: one(sp.to), end: one(sp.end) }, cov.last);
    const totals = await queryMetrics(tx, {
      metrics: ["loads", "revenue", "total_miles", "deadhead_pct", "revenue_per_mile", "cost_per_mile", "net_margin", "margin_per_mile", "margin_per_day"],
      dateRange: period.range, filters,
    });
    // Readable names for the active filters.
    const labels: Record<string, string> = {};
    for (const key of ["customer", "truck", "driver", "origin_market", "dest_market"] as const) {
      if (!filters[key]) continue;
      const r = await queryMetrics(tx, { metrics: ["loads"], dimensions: [key], dateRange: { from: "1900-01-01", to: "2999-12-31" }, filters: { [key]: filters[key] } });
      labels[key] = r.rows[0]?.labels[key] ?? String(filters[key]);
    }
    const where = [
      sql`f.org_id = nullif(current_setting('app.org_id', true), '')::uuid`,
      sql`f.delivery_date between ${period.range.from}::date and ${period.range.to}::date`,
      ...filterSql(filters),
    ];
    const rows = (await tx.execute(sql`
      select f.load_id, l.reference, f.delivery_date::text as delivery_date, c.name as customer, f.lane, t.unit_number as truck, d.name as driver,
        f.loaded_miles, f.empty_miles, f.total_miles, f.miles_estimated, f.truck_days, f.revenue_cents::float8 as revenue_cents,
        (f.variable_cost_cents + f.fixed_cost_cents)::float8 as total_cost_cents, f.net_margin_cents::float8 as net_margin_cents,
        not (f.driver_pay_is_actual and f.fuel_is_actual) as costs_estimated
      from fact_load f
      join loads l on l.id = f.load_id
      left join customers c on c.id = f.customer_id
      left join trucks t on t.id = f.truck_id
      left join drivers d on d.id = f.driver_id
      where ${sql.join(where, sql` and `)}
      order by ${sql.raw(SORTS[sortKey]!.sql)} ${sql.raw(dir)} nulls last, l.reference
      limit ${PAGE} offset ${(page - 1) * PAGE}`)) as unknown as LoadRow[];
    return { cov, period, totals: totals.rows[0]!.values, labels, rows };
  });

  const base = `/${slug}/profitability/loads`;
  if (!data) {
    return (
      <>
        <PageHeader title="Loads" />
        <EmptyState title="No loads yet">Loads appear here once a load export is imported.</EmptyState>
      </>
    );
  }
  const { cov, period, totals, labels, rows } = data;
  const state: Record<string, string | undefined> = { ...periodParams(period.kind, period.range), ...Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, String(v)])), sort: sortKey, dir };
  const keepForPicker = { ...Object.fromEntries(Object.entries(filters).map(([k, v]) => [k, String(v)])), sort: sortKey, dir };
  const total = totals.loads ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const sortHref = (k: string) => hrefWith(base, { ...state, sort: k, dir: sortKey === k ? (dir === "asc" ? "desc" : "asc") : undefined, page: undefined });

  return (
    <>
      <PageHeader
        title="Loads"
        description={<>Delivered {period.kind === "month" || period.kind === "quarter" ? "in " : ""}{period.label}. Loads through {fmtDate(cov.last)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={cov.last!} keep={keepForPicker} />}
      />

      {Object.keys(filters).length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Filtered to</span>
          {FILTER_DIMS.filter((d) => filters[d.key]).map((d) => (
            <Link key={d.key} href={hrefWith(base, { ...state, [d.key]: undefined, page: undefined })} className="inline-flex items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-0.5 hover:border-brand/50">
              <span className="text-muted">{d.label}:</span>
              <span className="font-medium">{d.key === "lane" ? laneLabel(String(filters.lane)) : (labels[d.key] ?? String(filters[d.key]))}</span>
              <X className="h-3.5 w-3.5 text-muted" aria-label={`Remove ${d.label} filter`} />
            </Link>
          ))}
        </div>
      )}

      <dl className="mb-3 grid grid-cols-2 gap-x-6 gap-y-1 rounded-lg border border-border bg-surface px-4 py-3 text-sm sm:grid-cols-4 lg:grid-cols-8">
        {[
          ["Loads", fmtNum(totals.loads)], ["Revenue", fmtMoney(totals.revenue)], ["Miles", fmtNum(totals.total_miles)],
          ["Empty miles", totals.deadhead_pct == null ? "—" : `${(totals.deadhead_pct * 100).toFixed(1)}%`],
          ["Revenue / mi", fmtPerMile(totals.revenue_per_mile)], ["Cost / mi", fmtPerMile(totals.cost_per_mile)],
          ["Net margin", fmtMoney(totals.net_margin)], ["Margin / day", fmtMoney(totals.margin_per_day)],
        ].map(([k, v]) => (
          <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="num font-semibold">{v}</dd></div>
        ))}
      </dl>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[1200px] text-sm">
          <thead className="whitespace-nowrap border-b border-border text-left text-xs text-muted">
            <tr>
              <Th k="date" sortKey={sortKey} dir={dir} href={sortHref("date")}>Delivered</Th>
              <th className="px-2 py-2 font-medium">Load #</th>
              <th className="px-2 py-2 font-medium">Customer</th>
              <th className="px-2 py-2 font-medium">Lane</th>
              <th className="px-2 py-2 font-medium">Truck</th>
              <th className="px-2 py-2 font-medium">Driver</th>
              <Th k="miles" sortKey={sortKey} dir={dir} href={sortHref("miles")} right>Miles</Th>
              <Th k="empty_miles" sortKey={sortKey} dir={dir} href={sortHref("empty_miles")} right>Empty</Th>
              <Th k="revenue" sortKey={sortKey} dir={dir} href={sortHref("revenue")} right>Revenue</Th>
              <th className="px-2 py-2 text-right font-medium">Rev / mi</th>
              <Th k="cost_per_mile" sortKey={sortKey} dir={dir} href={sortHref("cost_per_mile")} right>Cost / mi</Th>
              <Th k="margin" sortKey={sortKey} dir={dir} href={sortHref("margin")} right>Net margin</Th>
              <Th k="margin_per_mile" sortKey={sortKey} dir={dir} href={sortHref("margin_per_mile")} right>Margin / mi</Th>
              <Th k="margin_per_day" sortKey={sortKey} dir={dir} href={sortHref("margin_per_day")} right>Margin / day</Th>
            </tr>
          </thead>
          <tbody className="num whitespace-nowrap">
            {rows.length === 0 && <tr><td colSpan={14} className="px-3 py-8 text-center text-muted">No loads match these filters in this period.</td></tr>}
            {rows.map((r) => {
              const tm = Number(r.total_miles);
              const neg = r.net_margin_cents < 0;
              return (
                <tr key={r.load_id} className="border-b border-border last:border-0 hover:bg-surface-2">
                  <td className="whitespace-nowrap px-2 py-1.5">{fmtDate(r.delivery_date)}</td>
                  <td className="px-2 py-1.5"><Link href={`/${slug}/profitability/loads/${r.load_id}`} className="hover:text-brand hover:underline">{r.reference}</Link></td>
                  <td className="max-w-48 truncate px-2 py-1.5" title={r.customer ?? ""}>{r.customer ?? "—"}</td>
                  <td className="whitespace-nowrap px-2 py-1.5">{laneLabel(r.lane)}</td>
                  <td className="px-2 py-1.5">{r.truck ?? "—"}</td>
                  <td className="max-w-40 truncate px-2 py-1.5">{r.driver ?? "—"}</td>
                  <td className="px-2 py-1.5 text-right">{fmtNum(tm)}{r.miles_estimated && <Badge tone="warn" className="ml-1 py-0" title="Miles were missing and are estimated">est.</Badge>}</td>
                  <td className="px-2 py-1.5 text-right">{fmtNum(r.empty_miles)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtMoney(r.revenue_cents)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtPerMile(tm ? r.revenue_cents / tm : null)}</td>
                  <td className="px-2 py-1.5 text-right">{fmtPerMile(tm ? r.total_cost_cents / tm : null)}</td>
                  <td className={cn("px-2 py-1.5 text-right font-medium", neg && "text-bad")}>{neg ? "−" : ""}{fmtMoney(Math.abs(r.net_margin_cents))}</td>
                  <td className={cn("px-2 py-1.5 text-right", neg && "text-bad")}>{fmtPerMile(tm ? r.net_margin_cents / tm : null)}</td>
                  <td className={cn("px-2 py-1.5 text-right", neg && "text-bad")}>{fmtMoney(Number(r.truck_days) ? r.net_margin_cents / Number(r.truck_days) : null)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>

      <div className="mt-3 flex items-center justify-between text-sm text-muted">
        <span>
          {total ? `${fmtNum((page - 1) * PAGE + 1)}–${fmtNum(Math.min(total, page * PAGE))} of ${fmtNum(total)} loads` : ""}
          {" "}· Fixed costs are estimated from the cost model.
        </span>
        <span className="flex gap-2">
          {page > 1 && <Link className="rounded-md border border-border bg-surface px-3 py-1 hover:bg-surface-2" href={hrefWith(base, { ...state, page: String(page - 1) })}>Previous</Link>}
          {page < pages && <Link className="rounded-md border border-border bg-surface px-3 py-1 hover:bg-surface-2" href={hrefWith(base, { ...state, page: String(page + 1) })}>Next</Link>}
        </span>
      </div>
    </>
  );
}

function Th({ k, sortKey, dir, href, right, children }: { k: string; sortKey: string; dir: string; href: string; right?: boolean; children: React.ReactNode }) {
  const active = k === sortKey;
  return (
    <th className={cn("px-2 py-2 font-medium", right && "text-right")} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <Link href={href} className={cn("hover:text-text", active && "text-text")}>
        {children}{active ? (dir === "asc" ? " ↑" : " ↓") : ""}
      </Link>
    </th>
  );
}
