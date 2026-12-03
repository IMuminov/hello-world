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
npm run demo:seed                 # optional: the synthetic 150-truck demo fleet
npm run dev                       # http://localhost:3000
npm run worker                    # background jobs (imports, fact rebuilds, insights, briefings)
```

Sign up at `/sign-up`. Every user can explore the demo fleet read-only, and create their own company (free three-month pilot).

To make yourself a Deep Cluster operator (for done-for-you set-up in customers' accounts once they grant access):

```bash
npm run operator -- you@example.com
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
