/**
 * Network map (PLAN.md 5.4): markets as nodes, lanes as curved arrows coloured by margin per mile and sized by
 * loads; trap markets ringed. Rendered on the server as SVG with an Albers USA projection and state outlines from
 * us-atlas, so it needs no map tiles, keys or client JavaScript (see docs/decisions/0001-network-map-svg.md).
 * Every lane and market is a link with a tooltip, and the page also lists the lanes as a table.
 */
import { geoAlbersUsa, geoPath } from "d3-geo";
import { feature, mesh } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import states from "us-atlas/states-10m.json";
import type { NetworkLane, NetworkMarket } from "@/metrics/lanes";

const W = 975, H = 610;
const projection = geoAlbersUsa().scale(1300).translate([W / 2, H / 2]);
const path = geoPath(projection);
const topo = states as unknown as Topology<{ states: GeometryCollection; nation: GeometryCollection }>;
const NATION = path(feature(topo, topo.objects.nation)) ?? "";
const BORDERS = path(mesh(topo, topo.objects.states, (a, b) => a !== b)) ?? "";

/** Margin per mile (cents) → tone. Within 5¢ of zero reads as break-even. */
export function marginTone(c: number | null) {
  if (c == null) return "none" as const;
  return c > 5 ? ("good" as const) : c < -5 ? ("bad" as const) : ("even" as const);
}
const STROKE = { good: "var(--color-good)", bad: "var(--color-bad)", even: "var(--color-muted)", none: "var(--color-muted)" };

const money = (c: number | null) => (c == null ? "—" : `${c < 0 ? "−" : ""}$${(Math.abs(c) / 100).toFixed(2)}`);

export function NetworkMap({ markets, lanes, by, laneHref, marketHref }: {
  markets: NetworkMarket[]; lanes: NetworkLane[]; by: "round_trip" | "load";
  laneHref: (lane: string) => string; marketHref: (code: string) => string;
}) {
  const pt = new Map<string, [number, number]>();
  for (const m of markets) { const p = projection([m.lon, m.lat]); if (p) pt.set(m.code, p as [number, number]); }
  const maxLoads = Math.max(1, ...lanes.map((l) => l.loads));
  const maxVol = Math.max(1, ...markets.map((m) => m.inbound + m.outbound));
  const labelled = new Set(markets.slice().sort((a, b) => b.inbound + b.outbound - (a.inbound + a.outbound)).slice(0, 14).map((m) => m.code));
  for (const m of markets) if (m.trap) labelled.add(m.code);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Map of lanes between markets, coloured by margin per mile">
      <defs>
        {(["good", "bad", "even"] as const).map((t) => (
          <marker key={t} id={`arrow-${t}`} viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={STROKE[t]} />
          </marker>
        ))}
      </defs>
      <path d={NATION} fill="var(--color-surface-2)" stroke="var(--color-border)" />
      <path d={BORDERS} fill="none" stroke="var(--color-border)" strokeWidth={0.7} />
      <g fill="none" strokeLinecap="round">
        {lanes.map((l) => {
          const a = pt.get(l.origin), b = pt.get(l.dest);
          if (!a || !b) return null;
          const v = by === "round_trip" ? l.roundTripPerMile : l.marginPerMile;
          const tone = marginTone(v);
          // Curve to the right of the direction of travel, so A→B and B→A do not overlap.
          const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
          const len = Math.hypot(dx, dy) || 1;
          const shrink = Math.min(6, len / 3);
          const [ax, ay] = [a[0] + (dx / len) * shrink, a[1] + (dy / len) * shrink];
          const [bx, by2] = [b[0] - (dx / len) * shrink, b[1] - (dy / len) * shrink];
          const cx = (ax + bx) / 2 - (dy / len) * len * 0.15, cy = (ay + by2) / 2 + (dx / len) * len * 0.15;
          const width = 0.8 + 6 * Math.sqrt(l.loads / maxLoads);
          return (
            <a key={l.lane} href={laneHref(l.lane)}>
              <title>{`${l.label}: ${l.loads} loads; margin ${money(l.marginPerMile)}/mi, round-trip ${money(l.roundTripPerMile)}/mi`}</title>
              <path d={`M${ax},${ay} Q${cx},${cy} ${bx},${by2}`} stroke={STROKE[tone]} strokeWidth={width} strokeOpacity={0.6}
                strokeDasharray={tone === "bad" ? `${Math.max(6, width * 2)} ${Math.max(3, width)}` : undefined} markerEnd={`url(#arrow-${tone === "none" ? "even" : tone})`} />
            </a>
          );
        })}
      </g>
      <g>
        {markets.map((m) => {
          const p = pt.get(m.code);
          if (!p) return null;
          const r = 2 + 9 * Math.sqrt((m.inbound + m.outbound) / maxVol);
          return (
            <a key={m.code} href={marketHref(m.code)}>
              <title>{`${m.name}: ${m.outbound} loads out, ${m.inbound} in${m.trap ? ". Costly to leave: trucks wait or drive far empty after delivering here." : ""}`}</title>
              <circle cx={p[0]} cy={p[1]} r={r} fill="var(--color-surface)" stroke={m.trap ? "var(--color-bad)" : "var(--color-text)"} strokeWidth={m.trap ? 3 : 1.2} />
              {m.trap && <circle cx={p[0]} cy={p[1]} r={r + 5} fill="none" stroke="var(--color-bad)" strokeWidth={1.2} strokeDasharray="3 2" />}
              {labelled.has(m.code) && (
                <text x={p[0] + r + 4} y={p[1] + 4} fontSize={12} fontWeight={m.trap ? 700 : 500} fill={m.trap ? "var(--color-bad)" : "var(--color-text)"}
                  stroke="var(--color-surface)" strokeWidth={3} paintOrder="stroke">
                  {m.code}{m.trap ? " · costly to leave" : ""}
                </text>
              )}
            </a>
          );
        })}
      </g>
    </svg>
  );
}
