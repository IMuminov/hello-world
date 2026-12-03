"use client";
/**
 * Chart for a copilot result block: a line chart for a trend over time, or horizontal bars to compare groups.
 * Every series in one chart has the same unit (the server picks them). Colours are the validated chart tokens;
 * a legend names each series and the table under the chart gives exact values, so colour is never the only cue.
 */
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ResultBlock } from "@/ai/copilot/blocks";
import type { MetricUnit } from "@/metrics/definitions";

const COLORS = ["var(--color-chart-1)", "var(--color-chart-2)", "var(--color-chart-3)", "var(--color-chart-4)", "var(--color-chart-5)", "var(--color-chart-6)"];

/** Plot in display units: dollars, percent, miles. */
function toDisplay(unit: MetricUnit | undefined, v: number | null | undefined) {
  if (v == null || !Number.isFinite(v)) return null;
  if (unit === "cents" || unit === "cents_per_mile" || unit === "cents_per_day") return v / 100;
  if (unit === "ratio") return v * 100;
  return v;
}

function axisFormat(unit: MetricUnit | undefined) {
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
  return (v: number) => {
    if (unit === "cents" || unit === "cents_per_day") return `$${compact.format(v)}`;
    if (unit === "cents_per_mile") return `$${v.toFixed(2)}`;
    if (unit === "ratio") return `${v.toFixed(0)}%`;
    return compact.format(v);
  };
}

export function BlockChart({ block }: { block: ResultBlock }) {
  const x = block.x!;
  const series = block.series ?? [];
  const unit = block.columns.find((c) => c.key === series[0])?.unit;
  const label = (k: string) => block.columns.find((c) => c.key === k)?.label ?? k;
  const data = block.rows.map((r) => {
    const o: Record<string, string | number | null> = { name: r[x]?.text ?? "" };
    for (const s of series) { o[s] = toDisplay(unit, r[s]?.value); o[`${s}__text`] = r[s]?.text ?? "—"; }
    return o;
  });
  const fmt = axisFormat(unit);
  const tooltip = (_v: unknown, name: unknown, item: { payload?: Record<string, unknown>; dataKey?: unknown }) =>
    [String(item.payload?.[`${String(item.dataKey)}__text`] ?? ""), String(name)] as [string, string];

  if (block.type === "line_chart") {
    return (
      <div className="h-64 w-full" role="img" aria-label={`${block.title}, line chart. Exact values are in the table below.`}>
        <ResponsiveContainer>
          <LineChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis dataKey="name" tickLine={false} axisLine={{ stroke: "var(--color-border)" }} tick={{ fontSize: 11, fill: "var(--color-muted)" }} minTickGap={16} />
            <YAxis tickLine={false} axisLine={false} width={56} tick={{ fontSize: 11, fill: "var(--color-muted)" }} tickFormatter={fmt} domain={["auto", "auto"]} />
            <Tooltip formatter={tooltip} contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", fontSize: 12 }} />
            {series.length > 1 && <Legend verticalAlign="top" align="left" height={24} iconType="plainline" wrapperStyle={{ fontSize: 12 }} />}
            {series.map((s, i) => (
              <Line key={s} type="monotone" dataKey={s} name={label(s)} stroke={COLORS[i % COLORS.length]} strokeWidth={2} strokeDasharray={i % 2 ? "5 3" : undefined} dot={data.length <= 24} connectNulls isAnimationActive={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }
  const height = Math.max(160, Math.min(520, data.length * (28 + 8 * series.length) + 40));
  return (
    <div className="w-full" style={{ height }} role="img" aria-label={`${block.title}, bar chart. Exact values are in the table below.`}>
      <ResponsiveContainer>
        <BarChart data={data} layout="vertical" margin={{ top: 8, right: 24, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal={false} stroke="var(--color-border)" />
          <XAxis type="number" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--color-muted)" }} tickFormatter={fmt} />
          <YAxis type="category" dataKey="name" width={170} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: "var(--color-text)" }} />
          <Tooltip formatter={tooltip} cursor={{ fill: "var(--color-surface-2)" }} contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", fontSize: 12 }} />
          {series.length > 1 && <Legend verticalAlign="top" align="left" height={24} wrapperStyle={{ fontSize: 12 }} />}
          {series.map((s, i) => <Bar key={s} dataKey={s} name={label(s)} fill={COLORS[i % COLORS.length]} isAnimationActive={false} radius={[0, 3, 3, 0]} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
