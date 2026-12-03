/** The public security page (/security), in the prose format. Keep in step with PLAN.md section 12 and the code. */
import { BACKUP_RETENTION_DAYS } from "./legal";
import { SUPPORT_EMAIL } from "./site";

export const SECURITY_PAGE = `
Carriers trust us with revenue, driver pay and customer data. This page describes how we protect it, in plain terms. The [Data Processing Agreement](/dpa) sets out the same commitments contractually.

## Your data is separated in the database itself

Every table that holds customer data is protected by Postgres row-level security: the database refuses to return or change another organisation's rows, even if a bug in the application asked it to. The application connects with a database role that cannot bypass these rules. Automated tests try to read, write, update and delete across organisations on every table, and must fail, before any change is released.

## Read-only access to your systems

We read from your dispatch, ELD, fuel card and accounting systems using read-only access wherever the system offers it. API keys and tokens are encrypted with a key that is kept outside the database, are never shown again after you save them, and are left out of data exports.

## Who can see what

- Inside your account, people have one of four roles (owner, admin, member, viewer), and you decide who is invited.
- Deep Cluster staff can open your account only when you grant access from Settings → Access, for a limited time. You can revoke it at any time. While a grant is used, a banner shows it, and every action is recorded in your activity log.
- The activity log records imports, exports, cost-model and role changes, integration changes and staff access. Everyone in the account can see it, filter it and download it.

## AI that does not make up numbers

The Weekly Briefing and Ask use a language model to choose and explain figures, never to calculate them. Every number comes from the same metrics as the dashboards, and every figure in a briefing is checked against the computed figures before it is shown or emailed. Your data is not used to train models.

## Backups and recovery

The database is backed up every day and backups are kept for ${BACKUP_RETENTION_DAYS} days. Each week a backup is restored into a separate database and checked automatically, table by table, so we know restores work before we need one. Failed backups, failed restore checks, stalled background jobs and errors raise alerts to the team.

## Your data stays yours

- Download everything, one CSV file per table, from Settings → Organisation, at any time.
- The owner can delete the organisation there: its data is removed from the live database at once and leaves the backups within ${BACKUP_RETENTION_DAYS} days.
- We do not sell your data or show it to other customers.

## Everything else

- Encryption in transit (HTTPS) and at rest; data stored in the United States.
- Passwords are stored only as one-way hashes; sign-in with Google or Microsoft is available.
- Uploaded files are checked for type and size, and every row is validated before it is saved.
- Dependencies are kept up to date and checked in continuous integration.
- We are planning for SOC 2 as customers ask for it.

## Reporting a problem

If you believe you have found a security issue, email ${SUPPORT_EMAIL} with "Security" in the subject. We will reply within one business day and keep you informed while we fix it.
`;
