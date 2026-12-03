"use client";
/**
 * Weekly revenue per mile against cost per mile. One y-axis ($/mile) for both series; legend plus direct labels at
 * the line ends so identity never depends on colour; crosshair tooltip on hover. Colours are the validated
 * chart-1 / chart-2 tokens (light and dark are stepped separately in globals.css).
 */
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from "recharts";
import type { NameType, ValueType } from "recharts/types/component/DefaultTooltipContent";

export type TrendPoint = { week: string; label: string; revenue: number | null; cost: number | null };

const SERIES = [
  { key: "revenue", name: "Revenue per mile", color: "var(--color-chart-1)" },
  { key: "cost", name: "Cost per mile", color: "var(--color-chart-2)" },
] as const;

const money = (v: number | null | undefined) => (v == null ? "—" : `$${v.toFixed(2)}`);

const tipContent = (prefix: string) => function TipContent({ active, payload, label }: TooltipContentProps<ValueType, NameType>) {
  if (!active || !payload?.length) return null;
  const p = payload[0]!.payload as TrendPoint;
  const margin = p.revenue != null && p.cost != null ? p.revenue - p.cost : null;
  return (
    <div className="rounded-md border border-border bg-surface px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium">{prefix}{label}</p>
      {SERIES.map((s) => (
        <p key={s.key} className="flex items-center gap-2">
          <span className="inline-block h-0.5 w-3" style={{ background: s.color }} aria-hidden />
          <span className="text-muted">{s.name}</span>
          <span className="ml-auto num font-medium">{money(p[s.key])}</span>
        </p>
      ))}
      <p className="mt-1 border-t border-border pt-1 text-muted">
        Margin per mile <span className="num font-medium text-text">{margin == null ? "—" : `${margin < 0 ? "−" : ""}$${Math.abs(margin).toFixed(2)}`}</span>
      </p>
    </div>
  );
};

/** Label the last point of each series with its name and value. */
function EndLabel({ x, y, index, value, count, name, dy }: { x?: number; y?: number; index?: number; value?: number; count: number; name: string; dy: number }) {
  if (index !== count - 1 || x == null || y == null || value == null) return null;
  return (
    <text x={x + 8} y={y + dy} fontSize={11} fill="var(--color-text)" dominantBaseline="middle">
      {name} {money(value)}
    </text>
  );
}

/** `tooltipPrefix` reads before each point's label in the tooltip ("Week of ", or "" for months). */
export function TrendChart({ data, tooltipPrefix = "Week of " }: { data: TrendPoint[]; tooltipPrefix?: string }) {
  const last = data.at(-1);
  // Keep the two end labels apart: the higher line's label goes up, the lower one's down.
  const revUp = (last?.revenue ?? 0) >= (last?.cost ?? 0);
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 12, right: 150, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--color-border)" strokeDasharray="0" />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "var(--color-border)" }} tick={{ fontSize: 11, fill: "var(--color-muted)" }} interval="preserveStartEnd" minTickGap={24} />
          <YAxis tickLine={false} axisLine={false} width={48} tick={{ fontSize: 11, fill: "var(--color-muted)" }} tickFormatter={(v: number) => `$${v.toFixed(2)}`} domain={["auto", "auto"]} />
          <Tooltip content={tipContent(tooltipPrefix)} cursor={{ stroke: "var(--color-muted)", strokeWidth: 1 }} />
          <Legend verticalAlign="top" align="left" height={28} iconType="plainline" wrapperStyle={{ fontSize: 12, color: "var(--color-text)" }} />
          {SERIES.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.color}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4, stroke: "var(--color-surface)", strokeWidth: 2 }}
              connectNulls
              isAnimationActive={false}
              label={(p: { x?: unknown; y?: unknown; index?: unknown; value?: unknown }) => (
                <EndLabel
                  key={`${s.key}-${String(p.index)}`}
                  x={Number(p.x)} y={Number(p.y)} index={Number(p.index)} value={p.value == null ? undefined : Number(p.value)}
                  count={data.length} name={s.key === "revenue" ? "Revenue" : "Cost"} dy={(s.key === "revenue") === revUp ? -8 : 8}
                />
              )}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
