/**
 * Tenant-scoped database access. Every query on tenant data runs inside withOrg(), which opens a
 * transaction on the app role (subject to row-level security) and sets app.org_id / app.user_id.
 */
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { appSql?: postgres.Sql };

/**
 * DATABASE_URL, or, on hosts with a single managed database user (Render), the owner URL with the
 * deepcluster_app role and APP_DB_PASSWORD swapped in (scripts/bootstrap-app-role.ts creates that role).
 * Building it here percent-encodes the password, which a hand-written URL easily gets wrong.
 */
function url() {
  const u = process.env.DATABASE_URL;
  if (u) return u;
  const owner = process.env.DATABASE_URL_OWNER;
  const password = process.env.APP_DB_PASSWORD;
  if (owner && password) {
    const derived = new URL(owner);
    derived.username = "deepcluster_app";
    derived.password = password;
    return derived.toString();
  }
  throw new Error("DATABASE_URL is not set (or set DATABASE_URL_OWNER and APP_DB_PASSWORD to derive it)");
}

export const appSql = globalForDb.appSql ?? postgres(url(), { max: 10, onnotice: () => {} });
if (process.env.NODE_ENV !== "production") globalForDb.appSql = appSql;

const appDb = drizzle(appSql, { schema });

export type Tx = Parameters<Parameters<PostgresJsDatabase<typeof schema>["transaction"]>[0]>[0];
export type TenantContext = { orgId: string; userId?: string | null };

export async function withOrg<T>(ctx: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!ctx.orgId) throw new Error("withOrg requires an orgId");
  return appDb.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', ${ctx.orgId}, true), set_config('app.user_id', ${ctx.userId ?? ""}, true)`);
    return fn(tx);
  });
}

/** Only for listing the signed-in user's own organisations (no org selected yet). */
export async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return appDb.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.org_id', '', true), set_config('app.user_id', ${userId}, true)`);
    return fn(tx);
  });
}
