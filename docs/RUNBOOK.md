# Operations runbook

How Deep Cluster is kept running: what to set up when deploying, what each alert means and what to do about it, how
to restore the database, and how support requests are handled. PLAN.md section 12 sets the requirements; the code is
in `src/monitoring/`, `src/ops/backup.ts`, `src/lib/support.ts` and `src/jobs/worker.ts`.

## 1. Deployment checklist

The same image runs the web app (`next start`) and the worker (`npm run worker`). Run exactly one worker.

| Setting | Why |
|---|---|
| `DATABASE_URL_OWNER`, `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `CREDENTIALS_ENCRYPTION_KEY` | Required (see `.env.example`). |
| `SUPPORT_EMAIL`, `PRIVACY_EMAIL` | Shown on the site, the legal pages and in the app; support requests are emailed to `SUPPORT_EMAIL`. |
| `RESEND_API_KEY`, `EMAIL_FROM` | Without them no email leaves the server (briefings, reminders, support, alerts are only logged). |
| `ALERT_EMAIL` and/or `ALERT_WEBHOOK_URL` | Where alerts go. Without either they are only written to the worker log. |
| `BACKUP_DIR` (+ `BACKUP_UPLOAD_COMMAND`, `RESTORE_ADMIN_DATABASE_URL`) | Turns on the worker's daily backup and weekly restore check (section 4). |
| Uptime monitor on `GET /api/health` | Required: the only check that notices the worker or the whole site being down (section 2). |
| `STRIPE_*`, `ANTHROPIC_API_KEY`, `EIA_API_KEY`, `FMCSA_WEB_KEY`, `INBOUND_EMAIL_*` | Billing, AI, public data and file drops; see README. |

Before the first paid customer: have a lawyer review `src/content/legal.ts` and set `LEGAL_REVIEWED = true`; name the
hosting provider in its sub-processor list.

## 2. Monitoring

Three layers:

1. **`/api/health`** answers 200 with `{"status":"ok"}` when the database answers, the worker's heartbeat is less
   than 20 minutes old and no critical alert is open, and 503 otherwise (`/api/health?live` checks only the web
   process, for container liveness probes). Point an external uptime monitor (Better Stack, UptimeRobot, the hosting
   platform's health checks) at it every 1–5 minutes and have it page the team on two failures in a row. This is
   what catches a dead worker or a dead site, because the other checks run inside the worker.
2. **Monitoring checks** run in the worker every five minutes (`src/monitoring/checks.ts`) and open, repeat and
   resolve alerts (`src/monitoring/alerts.ts`): a new problem notifies at once; a critical alert repeats every 6
   hours and a warning every 24 until it clears; clearing sends a "resolved" notice. `npm run monitor -- --dry-run`
   prints what is alerting now.
3. **Server errors** from pages, route handlers and server actions (`src/instrumentation.ts`) and from worker jobs are
   logged as JSON and kept in `app_errors` for 30 days. The Operator Console's System health card shows the latest.

## 3. Alerts and what to do

| Alert | Severity | Check | What to do |
|---|---|---|---|
| `worker.stale` — the background worker has stopped | critical | No worker heartbeat for 20 minutes | Restart the worker. Check its log for the crash. Nothing is lost: missed syncs, insight runs and briefings are picked up by the next hourly tick. |
| `backup.failed` | critical | The last backup threw | Read the error in the alert or the Operator Console. Usual causes: disk full in `BACKUP_DIR`, `pg_dump` missing or a different major version from the server, the upload command failing. Then run `npm run backup` by hand. |
| `backup.stale` | critical | No successful backup for 26 hours | Is the worker running? Is `BACKUP_DIR` set on it? Run `npm run backup`. |
| `restore_check.failed` | critical | The weekly restore did not match the backup | Do not ignore: it means a restore might not work. Read the mismatch list (`npm run backup:verify` prints it), take a fresh backup and check again. A checksum mismatch means the file changed after it was written (disk or storage problem). |
| `restore_check.stale` | warning | No successful restore check for 8 days | Run `npm run backup:verify`; check `RESTORE_ADMIN_DATABASE_URL`. |
| `jobs.failed` | warning | A pg-boss job failed in the last hour | The worker log and `app_errors` have the error. Jobs retry on their own; a persistent failure for one organisation usually points at its data or a connection. |
| `errors.rate` | warning at 10, critical at 50 per 15 minutes | Server errors | Look at the latest errors (Operator Console or `app_errors`); roll back the last deploy if it started with it. |
| `integrations.failing` | warning | A customer connection is in an error state | Operator Console → Integration health. Often an expired or revoked API key: ask the customer to update it, or fix it under an access grant. |
| `support.overdue` | warning | An open support request is past its reply target | Answer it in the Operator Console. |

## 4. Backups and restore

**What runs.** With `BACKUP_DIR` set, the worker runs `pg_dump --format=custom` daily at 09:23 UTC and restores the
newest backup into a scratch database every Sunday at 10:41 UTC. Each backup has a manifest (`*.dump.json`) with its
SHA-256 and the row count of every table, taken in the same snapshot as the dump. The restore check verifies the
checksum, the row count of every table, that row-level security and its policies came back on every tenant table,
and that the app role sees no tenant rows without an organisation set. Local copies are kept for 35 days (the
retention stated in the Privacy Policy and DPA; at least the newest three are always kept). Set
`BACKUP_UPLOAD_COMMAND` to copy each dump and manifest off the server, and give the destination a matching 35-day
expiry rule. Managed Postgres providers' own backups and point-in-time recovery are worth keeping on as well; this
is the copy we control and test.

**Requirements.** `pg_dump`/`pg_restore` of the server's major version (16; the Docker image installs them). The
restore check creates and drops the database `deepcluster_restore_check`, so it needs `RESTORE_ADMIN_DATABASE_URL`
for a role with `CREATEDB` (or `ALTER ROLE deepcluster_owner CREATEDB`).

**By hand.**

```bash
npm run backup                 # take a backup now
npm run backup -- --verify     # take one and restore-check it
npm run backup:verify          # restore-check the newest backup in BACKUP_DIR (or pass a file)
```

**Restoring production** (after data loss or corruption):

1. Stop the web app and the worker, so nothing writes while you restore.
2. Pick the backup (newest unless the problem is older), and check it: `npm run backup:verify -- <file>`.
3. On a new or emptied server, create the roles once as a superuser: `psql -f src/db/sql/00_roles.sql` (change the
   passwords), then `CREATE DATABASE deepcluster OWNER deepcluster_owner;`.
4. Restore as the owner role:
   `PGPASSWORD=... pg_restore --exit-on-error --no-owner --single-transaction -h HOST -U deepcluster_owner -d deepcluster <file>`
5. Run `npm run db:migrate` (re-applies grants and policies; a no-op when they came back with the dump) and
   `npm run monitor -- --dry-run`.
6. Start the web app and the worker. Check `/api/health`, sign in, open the demo and one customer.
7. Data written after the backup is lost: tell affected customers, and re-run their connections' syncs from the
   Connections page (syncs overlap the previous days, so recent ELD and fuel data comes back on its own).

## 5. Support

Customers open requests from the help menu (question mark, top right) → Contact support; the page they came from is
attached. Each request is emailed to `SUPPORT_EMAIL` and listed in the Operator Console under Support requests,
waiting-on-us first with priority (Scale and Enterprise) on top and the reply target shown. Targets, in business
hours (Monday–Friday, 7 am–6 pm Central): one business day, or four hours with priority support. Answer from the
request's page in the Operator Console; the reply is shown in the customer's Support page and emailed to the person
who asked. Reading and answering a request does not need an access grant; looking at the customer's data does, so
ask them to grant access (Settings → Deep Cluster access) when you need it.

## 6. Account closure

When the owner deletes an organisation, its data leaves the live database at once and the backups within 35 days.
An account that ends without being deleted (a customer leaves without deleting) is kept for 30 days so it can be
exported, then deleted by an operator: this step is manual for now (`deleteOrganization` in
`src/lib/org-deletion.ts`; there is no console button yet).
