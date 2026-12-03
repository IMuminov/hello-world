# Build status

Tracks PLAN.md section 15. Update in the same commit as the work.

| Milestone | Status | Notes |
|---|---|---|
| M0 Foundation | Done, except staging deploy | Staging needs a hosting account (open decision 2 in PLAN.md). Dockerfile and CI are ready. |
| M1 Data model, demo data, metrics, Overview | Done | Demo generator with all 10 planted stories and TMS/fuel-card export files (`npm run demo:generate`, `npm run demo:seed`); `fact_load` build with the cost model; metrics layer (`queryMetrics`) with 30+ KPIs; Overview with period comparison, weekly trend, what changed, and drill-through to a Loads list whose totals match the tiles. Tests: hand-computed fixture (tests/metrics.test.ts), demo reconciliation and story checks (tests/demo.test.ts), periods. Not yet: incremental fact rebuilds after import (full rebuild ~5 s for the demo), effective-dated cost models (latest one applies to all loads). |
| M2 Importer and Data Health | Done | Imports page (upload, mapping with saved sources and AI suggestions, preview, commit, problem-row CSV) and Data Health page (score, findings with fixes, linking unknown fuel units). Acceptance test tests/import.test.ts: the generated TMS and fuel-card files import into a fresh organisation; loads, revenue, miles, driver pay and lanes match the generated data exactly, and every headline KPI matches an organisation seeded with the same data within 0.2% (times in files are to the minute, fuel prices to the cent). Costs differ from the full demo organisation only because it also has ELD and maintenance data the two files do not carry. The planted missing miles, duplicates, odd unit numbers and over-tank purchases are reported with exact counts. Fuel MPG and price now count diesel only (reefer fuel and DEF excluded). Not yet: imports run in the request, not the background worker; original files are not kept in object storage (rows are, in raw_records); drivers, trucks and expenses imports have less test coverage than loads and fuel; scheduled file drops belong to M6. |
| M3 Profitability Explorer and Lane Intelligence | Not started | |
| M4 Insight Engine and Weekly Briefing | Not started | |
| M5 Copilot | Not started | |
| M6 Live integrations and operations modules | Not started | |
| M7 Ready to sell | Not started | |
