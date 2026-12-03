/**
 * Creates the row-level-security app role on a managed Postgres where only one user exists (e.g. Render).
 * The managed database user acts as the owner (DATABASE_URL_OWNER); deepcluster_app is created here.
 * Idempotent. Skipped when APP_DB_PASSWORD is not set (local docker-compose creates the roles itself).
 */
import postgres from "postgres";

const password = process.env.APP_DB_PASSWORD;
if (!password) { console.log("APP_DB_PASSWORD not set; skipping app role bootstrap."); process.exit(0); }
const url = process.env.DATABASE_URL_OWNER;
if (!url) { console.error("DATABASE_URL_OWNER is not set"); process.exit(1); }

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const pw = `'${password.replace(/'/g, "''")}'`;
  const rows = await sql<{ exists: boolean }[]>`select exists(select 1 from pg_roles where rolname = 'deepcluster_app') as exists`;
  const exists = rows[0]?.exists ?? false;
  // NOBYPASSRLS is the default; only a role that has BYPASSRLS may mention it in ALTER ROLE, so set it on create only.
  await sql.unsafe(exists
    ? `alter role deepcluster_app login password ${pw}`
    : `create role deepcluster_app login nobypassrls password ${pw}`);
  await sql.unsafe(`grant connect on database "${new URL(url).pathname.slice(1)}" to deepcluster_app`);
  console.log("deepcluster_app role ready.");
} finally {
  await sql.end();
}
