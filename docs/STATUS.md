# Build status

Tracks PLAN.md section 15. Update in the same commit as the work.

| Milestone | Status | Notes |
|---|---|---|
| M0 Foundation | Done, except staging deploy | Staging needs a hosting account (open decision 2 in PLAN.md). Dockerfile and CI are ready. |
| M1 Data model, demo data, metrics, Overview | Done | Demo generator with all 10 planted stories and TMS/fuel-card export files (`npm run demo:generate`, `npm run demo:seed`); `fact_load` build with the cost model; metrics layer (`queryMetrics`) with 30+ KPIs; Overview with period comparison, weekly trend, what changed, and drill-through to a Loads list whose totals match the tiles. Tests: hand-computed fixture (tests/metrics.test.ts), demo reconciliation and story checks (tests/demo.test.ts), periods. Not yet: incremental fact rebuilds after import (full rebuild ~5 s for the demo), effective-dated cost models (latest one applies to all loads). |
| M2 Importer and Data Health | Not started | |
| M3 Profitability Explorer and Lane Intelligence | Not started | |
| M4 Insight Engine and Weekly Briefing | Not started | |
| M5 Copilot | Not started | |
| M6 Live integrations and operations modules | Not started | |
| M7 Ready to sell | Not started | |
