# Deep Cluster

Analytics and AI for trucking carriers: one place where load revenue, miles, hours, fuel and costs are joined, with findings in dollars and recommended actions.

**[PLAN.md](./PLAN.md) is the source of truth** for the product, data model, architecture and roadmap. The build status of each milestone is tracked in [docs/STATUS.md](./docs/STATUS.md).

## Stack

TypeScript · Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · PostgreSQL 16 with row-level security · Drizzle ORM · Better Auth · pg-boss · Claude API · Vitest · Playwright

## Run it locally

Requirements: Node.js 22+, Docker (or a local PostgreSQL 16).

```bash
cp .env.example .env              # then set BETTER_AUTH_SECRET and CREDENTIALS_ENCRYPTION_KEY (openssl rand -base64 32)
docker compose up -d              # PostgreSQL; creates the deepcluster roles and database on first start
npm install
npm run db:migrate                # schema, row-level security policies, reference data
npm run demo:seed                 # optional: the synthetic 150-truck demo fleet (~1 min; add -- --trucks 20 --months 3 for a quick one)
npm run dev                       # http://localhost:3000
npm run worker                    # background jobs (imports, fact rebuilds, insights, briefings)
```

Sign up at `/sign-up`. Every user can explore the demo fleet read-only, and create their own company (free three-month pilot).

To make yourself a Deep Cluster operator (for done-for-you set-up in customers' accounts once they grant access):

```bash
npm run operator -- you@example.com
```

## Demo data

`npm run demo:generate` writes the demo carrier's source-shaped files (a TMS load export and a fuel-card export) to `demo/files/`; `npm run demo:seed` loads it into the `demo` organisation and builds its facts. The data is synthetic and contains ten planted problems the product must find (PLAN.md section 14).

## Importing data

Data → Imports takes a CSV or Excel export of loads, fuel purchases, trucks, drivers or expenses: it suggests a column mapping (saved per source, so the next file is one click), previews every row with its problems before anything is written, and commits with idempotent upserts, keeping each original row in `raw_records`. Data → Data Health scores the data 0–100 and lists what to fix. The code is in `src/ingest/`; PLAN.md section 8.2 describes what it handles. Try it with the files from `npm run demo:generate` in a new organisation. Mapping suggestions for unusual headers use the Anthropic API when `ANTHROPIC_API_KEY` is set and work without it.

## Metrics

Every KPI is defined once in `src/metrics/definitions.ts` (SQL over `fact_load`) and read through `queryMetrics()` in `src/metrics/query.ts`. `fact_load` is built by `src/metrics/facts.ts` from the loads, fuel, ELD and maintenance data plus the organisation's cost model; the header of that file says how each cost is derived and when it counts as actual.

## Profitability and lanes

Profitability → Lanes, Customers, Trucks, Drivers and Dispatchers show the same margin model by each dimension, with plain-language flags, CSV export and a detail page per row (`src/metrics/explorer.ts`). Lanes also has Destinations, a Network map and a Load evaluator (`src/metrics/lanes.ts`). Round-trip margin counts what it cost to get the truck to its next load after delivering; `src/metrics/facts.ts` explains how. Settings → Cost model changes the assumed costs and recalculates every margin; `npm run facts:rebuild` rebuilds facts for every organisation from the command line.

## Insights and the Weekly Briefing

The Insight Engine (`src/insights/`) runs a library of detectors over the last 90 days and keeps one insight per problem, with its evidence, an estimated monthly dollar impact and how it was estimated, a recommended action and a confidence level. Insights lists them with statuses (acknowledge, done, dismiss with a reason). The Weekly Briefing (`src/ai/briefing.ts`) is written from a snapshot of last week's KPIs and the top insights, by Claude when `ANTHROPIC_API_KEY` is set and from a template otherwise; every figure in the text is checked against the snapshot, which is stored with the briefing. Emails go through Resend when `RESEND_API_KEY` is set and are written to the log otherwise.

`npm run worker` runs insights nightly from 03:00 and the briefing on Monday from 06:00 in each organisation's time zone. By hand:

```bash
npm run insights:run -- demo          # VERBOSE=1 also lists the insights
npm run briefing -- demo              # add --email to send it
```

## Operations: Utilization, Fuel & Idle, Detention

Operations → Utilization counts each truck's days moving, waiting, without a driver and in the shop, with miles and revenue per truck per week and hours-of-service use, from `fact_truck_day` (built with `fact_load`; `src/metrics/truck-days.ts`). Fuel & Idle shows idle hours and their cost, fuel economy by model and truck, and the price paid for diesel against the fleet's own purchases in the same week and EIA region, by driver and fuel-stop chain, with card anomalies. Detention shows time on site, detention earned under each customer's terms and how much was billed, by facility and customer. The figures come from `src/metrics/operations.ts`; the idle, MPG, fuel-price and unbilled-detention detectors (`src/insights/operations-detectors.ts`) use the same functions. These modules need ELD days, fuel-card transactions and stop times; without them the pages say what to connect.

## Connections

Data → Connections lists every supported system with the ways it can connect today: a direct connection (Samsara and Motive, with an API key, in beta), a scheduled email file drop (the system emails its report to a private address and the saved column mapping is applied), a Google Sheet link, or a file upload. Connections sync nightly from 01:00 local time through the worker (`npm run worker`); each run is listed on the system's page, and failing or stale connections show in the Operator Console. Customers can instead grant Deep Cluster time-limited access and have the team set it up. The worker also refreshes EIA diesel prices and FMCSA carrier records daily. Environment: `CREDENTIALS_ENCRYPTION_KEY` (required to save API keys), `INBOUND_EMAIL_DOMAIN` and `INBOUND_EMAIL_SECRET` (the email provider posts inbound mail to `/api/inbound/email` with the secret as basic-auth password or `x-inbound-secret`), `EIA_API_KEY`, `FMCSA_WEB_KEY`. Code: `src/integrations/` (contract in `types.ts`, connectors in `connectors/`, writer, runner, file drop, public data).

## Ask (Copilot)

Ask answers questions in plain language from the same metrics as the dashboards (`src/ai/copilot/`). Claude calls a small set of tools over the metrics layer (`query_metrics`, `search_entities`, `get_entity`, `list_insights`, `list_metrics`, `report_unanswerable`); the server picks the organisation for every call, builds the tables and charts from the tool results, and stores each answer with the steps behind it. Questions it cannot answer are logged under Settings → Copilot. It needs `ANTHROPIC_API_KEY`; limits are set with `COPILOT_MONTHLY_TOKENS` and `COPILOT_DAILY_QUESTIONS`.

The evaluation set (`src/ai/copilot/eval.ts`) is a fixed list of questions about the demo carrier with known answers:

```bash
npm run copilot:eval                # against the seeded "demo" organisation; fails below 90%
```

## Billing and plans

Plans follow PLAN.md 16.1 (`src/billing/plans.ts`): Starter, Growth and Scale by fleet size, monthly or annual (annual is charged as 10 months), and Enterprise by quote. Every new organisation gets a 90-day pilot with all features. When it ends there are 14 days of grace, then the account becomes read-only: the numbers stay visible, but imports, syncs, insight runs and briefings stop until a plan is chosen. Ask, direct ELD connections and the operations modules come with Growth and above. Owners and admins choose a plan under Settings → Billing, which opens Stripe Checkout; Stripe's webhook (`/api/billing/stripe`) keeps the plan, status and paid-until date on the organisation, and the app role cannot change those columns itself. The billing portal handles cards, invoices and cancellation (save a default portal configuration in the Stripe dashboard first). Operators can extend a pilot or record an invoiced plan from the Operator Console. The worker sends pilot reminders 30, 14, 7 and 1 days before the end, when it ends, and when the account goes read-only. Environment: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (subscribe the endpoint to `checkout.session.completed`, `customer.subscription.*` and `invoice.payment_failed`).

## Getting started, data export and deletion

A new organisation sees a checklist on the Overview (loads, data check, cost model, first briefing, then optional fuel or ELD data and teammates). The first briefing is written and emailed as soon as the first loads arrive, by import, file drop or sync, so a carrier does not wait for Monday. Settings → Organisation → Your data downloads everything as a ZIP of CSV files (stored API keys and drop addresses are left out) and lets the owner delete the organisation: the Stripe subscription is cancelled and a record of the deletion is kept without any of the data. Settings → Activity filters the audit log by person and area and downloads it as CSV.

## Public site, help and legal pages

The public pages live in `src/app/(marketing)/`: the home page (with a live panel computed from the demo fleet through the same metrics and insights as the app), Pricing (built from the plans in `src/billing/plans.ts`), Security, the Help center and the Terms of Service, Privacy Policy and Data Processing Agreement. Their text is in `src/content/` in a small plain-text format (`src/components/site/prose.tsx`); `tests/site.test.ts` checks every internal link. The legal pages are drafts and say so until a lawyer has reviewed them (`LEGAL_REVIEWED` in `src/content/legal.ts`). Set `SUPPORT_EMAIL` and `PRIVACY_EMAIL`.

## Support

The help menu (question mark, top right) opens the Help center or Contact support, which sends the request with the page the person was on. Requests and replies are in the app (`/<org>/support`) and by email; staff answer from the Operator Console, where requests are listed by reply target (one business day, four business hours on Scale and Enterprise). The database stops the app role writing staff replies or giving itself priority (`src/db/sql/rls.sql`). Code: `src/lib/support.ts`.

## Monitoring, alerts and backups

`GET /api/health` reports the database, the worker's heartbeat and critical alerts (503 when anything is wrong); point an uptime monitor at it. The worker runs the monitoring checks every five minutes and sends alerts to `ALERT_EMAIL` and `ALERT_WEBHOOK_URL`; with `BACKUP_DIR` set it backs the database up daily and restores the newest backup into a scratch database weekly to check every table. The Operator Console shows system health. Server errors are recorded by `src/instrumentation.ts`. Everything about running it, including what each alert means and how to restore, is in [docs/RUNBOOK.md](./docs/RUNBOOK.md).

```bash
npm run monitor -- --dry-run   # what is alerting now
npm run backup -- --verify     # back up now and prove the backup restores
```

## Checks

```bash
npm run typecheck
npm run lint
npm test            # needs Postgres; creates a throwaway deepcluster_test database
npm run test:e2e    # needs the dev server and the demo data
```

## Repository layout

See PLAN.md section 11.2. In short: `src/app` (routes), `src/db` (schema, migrations, RLS), `src/ingest` (file import), `src/integrations` (connectors), `src/metrics` (KPI definitions and fact tables), `src/insights` (detectors), `src/ai` (briefing and copilot), `src/jobs` (worker), `demo/` (synthetic data generator), `tests/`.

## Security model in one paragraph

The app connects to Postgres as `deepcluster_app`, which cannot bypass row-level security. Every tenant query runs inside `withOrg()` (src/db/client.ts), which sets the organisation for the transaction; policies on every table with an `org_id` column enforce isolation in the database itself. The owner connection (src/db/system.ts) is reserved for auth, organisation bootstrap, migrations, job scheduling and the operator console, and ESLint blocks importing it from pages, metrics, insights and AI code. `tests/tenancy.test.ts` tries to read, write, update and delete across tenants on every table.
