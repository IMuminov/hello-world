/**
 * One Profitability Explorer view (PLAN.md 5.3): a sortable, searchable table of lanes, customers, trucks, drivers
 * or dispatchers for the selected period, with the fleet total on top, flags that point at problems, and a CSV
 * download of exactly what is shown. Server-rendered: sorting and filtering are links and a GET form.
 */
import Link from "next/link";
import { AlertTriangle, Download } from "lucide-react";
import { withOrg } from "@/db/client";
import { hrefWith, PeriodPicker } from "@/components/app/period-picker";
import { LaneTabs } from "@/components/app/lane-tabs";
import { SortHeader } from "@/components/app/sort-header";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, PageHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { fmtCell, isLoss } from "@/lib/explorer-format";
import { fmtDate, fmtNum } from "@/lib/format";
import { one, periodInput, type SP } from "@/lib/search-params";
import { requireOrg } from "@/lib/tenant";
import { cn } from "@/lib/utils";
import { EXPLORER, explore, type ExplorerDim, type Flag } from "@/metrics/explorer";
import { periodParams, resolvePeriod } from "@/metrics/period";
import { dataCoverage } from "@/metrics/query";

export const entityHref = (slug: string, dim: ExplorerDim, id: string) => `/${slug}/profitability/${EXPLORER[dim].path}/${encodeURIComponent(id)}`;

export function FlagList({ flags, className }: { flags: Flag[]; className?: string }) {
  if (!flags.length) return null;
  return (
    <ul className={cn("mt-0.5 space-y-0.5", className)}>
      {flags.map((f) => (
        <li key={f.text} className={cn("flex items-start gap-1 whitespace-normal text-xs", f.tone === "bad" ? "text-bad" : f.tone === "warn" ? "text-warn" : "text-good")}>
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          <span>{f.text}</span>
        </li>
      ))}
    </ul>
  );
}

const MIN_CHOICES = [1, 3, 5, 10, 20, 50];

export async function ExplorerPage({ slug, dim, searchParams }: { slug: string; dim: ExplorerDim; searchParams: SP }) {
  const ctx = await requireOrg(slug);
  const cfg = EXPLORER[dim];
  const base = `/${slug}/profitability/${cfg.path}`;
  const search = one(searchParams.q) ?? "";
  const minRaw = Number(one(searchParams.min));
  const sort = one(searchParams.sort);
  const dirRaw = one(searchParams.dir);
  const dir = dirRaw === "asc" || dirRaw === "desc" ? dirRaw : undefined;

  const data = await withOrg({ orgId: ctx.org.id, userId: ctx.userId }, async (tx) => {
    const cov = await dataCoverage(tx);
    if (!cov.last) return null;
    const period = resolvePeriod(periodInput(searchParams), cov.last);
    const result = await explore(tx, { dim, range: period.range, minLoads: Number.isFinite(minRaw) && minRaw > 0 ? minRaw : undefined, search, sort, dir });
    return { cov, period, result };
  });

  if (!data) {
    return (
      <>
        <PageHeader title={cfg.title} />
        {dim === "lane" && <LaneTabs slug={slug} active="lanes" />}
        <EmptyState title="No loads yet">{cfg.plural} appear here once a load export is imported under Data → Imports.</EmptyState>
      </>
    );
  }
  const { cov, period, result } = data;
  const pp = periodParams(period.kind, period.range);
  const state: Record<string, string | undefined> = { ...pp, q: search || undefined, min: Number.isFinite(minRaw) && minRaw > 0 ? String(minRaw) : undefined, sort, dir };
  const keep = { q: state.q, min: state.min, sort, dir };
  const activeSort = sort && (sort === "label" || result.columns.some((c) => c.key === sort)) ? sort : cfg.sort;
  const activeDir = dir ?? (sort ? "desc" : cfg.dir);
  const sortHref = (k: string) => hrefWith(base, { ...state, sort: k, dir: activeSort === k ? (activeDir === "asc" ? "desc" : "asc") : k === "label" ? "asc" : "desc" });
  const fleetRow = { values: result.fleet, extras: {} };
  const loadsHref = (id: string) => hrefWith(`/${slug}/profitability/loads`, { ...pp, [dim]: id });

  return (
    <>
      <PageHeader
        title={cfg.title}
        description={<>{cfg.description} Delivered {period.kind === "month" || period.kind === "quarter" ? "in " : ""}{period.label}; loads through {fmtDate(cov.last)}.</>}
        actions={<PeriodPicker path={base} period={period} asOf={cov.last!} keep={keep} />}
      />
      {dim === "lane" && <LaneTabs slug={slug} active="lanes" query={pp} />}

      <form method="get" action={base} className="mb-3 flex flex-wrap items-end gap-2 text-sm">
        {Object.entries({ ...pp, sort, dir }).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <label className="text-xs text-muted">
          <span className="mb-1 block">Search</span>
          <Input name="q" defaultValue={search} placeholder={dim === "lane" ? "Market, e.g. Denver" : `${cfg.noun} name`} className="w-56" />
        </label>
        <label className="text-xs text-muted">
          <span className="mb-1 block">At least</span>
          <Select name="min" defaultValue={String(result.minLoads)}>
            {MIN_CHOICES.map((n) => <option key={n} value={n}>{n} load{n === 1 ? "" : "s"}</option>)}
          </Select>
        </label>
        <Button type="submit" variant="secondary">Apply</Button>
        <span className="ml-auto flex items-center gap-3 text-xs text-muted">
          <span>
            {fmtNum(result.rows.length)} {result.rows.length === 1 ? cfg.noun.toLowerCase() : cfg.plural.toLowerCase()}
            {result.hidden > 0 && <> · {fmtNum(result.hidden)} with fewer than {result.minLoads} loads hidden</>}
          </span>
          <a href={hrefWith(`/${slug}/profitability/export`, { ...state, dimension: dim })} className="inline-flex items-center gap-1 font-medium text-brand hover:underline">
            <Download className="h-3.5 w-3.5" aria-hidden /> CSV
          </a>
        </span>
      </form>

      <Card className="overflow-x-auto">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="border-b border-border text-left text-xs text-muted">
            <tr>
              <SortHeader active={activeSort === "label"} dir={activeDir} href={sortHref("label")} className="min-w-56">{cfg.noun}</SortHeader>
              {result.columns.map((c) => (
                <SortHeader key={c.key} active={activeSort === c.key} dir={activeDir} href={sortHref(c.key)} title={c.help} right>{c.label}</SortHeader>
              ))}
            </tr>
          </thead>
          <tbody className="num">
            <tr className="border-b border-border bg-surface-2/60 font-medium">
              <td className="px-2 py-1.5">All loads<span className="block text-xs font-normal text-muted">Fleet total for the period</span></td>
              {result.columns.map((c) => <td key={c.key} className="whitespace-nowrap px-2 py-1.5 text-right">{c.extra ? "" : fmtCell(c.key, fleetRow)}</td>)}
            </tr>
            {result.rows.length === 0 && (
              <tr><td colSpan={result.columns.length + 1} className="px-3 py-8 text-center text-muted">No {cfg.plural.toLowerCase()} match. Try fewer minimum loads or a longer period.</td></tr>
            )}
            {result.rows.map((r) => (
              <tr key={r.id || "none"} className="border-b border-border align-top last:border-0 hover:bg-surface-2">
                <td className="max-w-80 px-2 py-1.5">
                  {r.id ? <Link href={hrefWith(entityHref(slug, dim, r.id), pp)} className="font-medium hover:text-brand hover:underline">{r.label}</Link> : <span className="font-medium">{r.label}</span>}
                  {r.sublabel && <span className="block truncate text-xs text-muted">{r.sublabel}</span>}
                  <FlagList flags={r.flags} />
                </td>
                {result.columns.map((c) => (
                  <td key={c.key} className={cn("whitespace-nowrap px-2 py-1.5 text-right", isLoss(c.key, r) && "text-bad", c.key === "rate_vs_lanes" && (r.extras.rate_vs_lanes ?? 0) < -0.05 && "text-bad")} title={r.extraNotes[c.key as keyof typeof r.extraNotes]}>
                    {c.key === "loads" && r.id ? <Link href={loadsHref(r.id)} className="hover:text-brand hover:underline">{fmtCell(c.key, r)}</Link> : fmtCell(c.key, r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">
        Margins use your cost model where your data has no actual cost; fixed costs are estimated until accounting is connected.
        Change it in <Link href={`/${slug}/settings/cost-model`} className="text-brand hover:underline">Settings → Cost model</Link>.
        Margin per day divides by the truck-days each load tied a truck up, including waiting and driving empty to it.
      </p>
    </>
  );
}
