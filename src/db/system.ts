/**
 * Unscoped database client using the owner role. It bypasses row-level security.
 * Use ONLY for: auth, organisation bootstrap, migrations, job scheduling across organisations,
 * reference data, and the operator console. Tenant data must go through withOrg() in ./client.
 * ESLint blocks importing this module from pages, components, metrics, insights and AI code.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { systemSql?: postgres.Sql };

function url() {
  const u = process.env.DATABASE_URL_OWNER;
  if (!u) throw new Error("DATABASE_URL_OWNER is not set");
  return u;
}

export const systemSql = globalForDb.systemSql ?? postgres(url(), { max: 5, onnotice: () => {} });
if (process.env.NODE_ENV !== "production") globalForDb.systemSql = systemSql;

export const systemDb = drizzle(systemSql, { schema });
export type SystemDb = typeof systemDb;
