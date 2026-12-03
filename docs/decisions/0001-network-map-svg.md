# 0001 — Network map as server-rendered SVG, not MapLibre

Status: accepted (M3)

## Context

PLAN.md section 11.1 named MapLibre for the network map in Lane Intelligence (section 5.4). The map shows about 30–60 markets as dots and a few dozen lanes as arrows coloured by margin, at US scale. Nobody needs to zoom to street level.

MapLibre needs a tile source (self-hosted or a paid provider with a key), roughly 800 KB of client JavaScript and WebGL. It also needs extra work for print, CSV-style accessibility and server-side tests.

## Decision

Draw the map as SVG in a server component:

- `d3-geo` with the Albers USA projection (Alaska and Hawaii as insets).
- State outlines from `us-atlas` (`states-10m.json`) via `topojson-client`.
- Markets are circles sized by volume, with trap markets outlined.
- Lanes are curved paths with arrowheads, coloured blue (good) to orange (bad) and dashed when losing money, so colour is not the only cue.
- Each market and lane links to its detail page.
- A table under the map lists the same lanes for screen readers and exact values.

## Consequences

- There is no tile provider, API key or client map bundle, and the page works without JavaScript.
- There is no pan or zoom. Dense regions (the Midwest) are handled by a minimum-loads threshold that scales with the period and can be changed on the page.
- If customers need a zoomable map or one outside the US, revisit MapLibre then; the data comes from `networkData()` in `src/metrics/lanes.ts` and does not depend on the renderer.
