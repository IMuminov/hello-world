/**
 * Tenant-scoped database access. Every query on tenant data runs inside withOrg(), which opens a
 * transaction on the app role (subject to row-level security) and sets app.org_id / app.user_id.
 */
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { appSql?: postgres.Sql };

function url() {
  const u = process.env.DATABASE_URL;
  if (!u) throw new Error("DATABASE_URL is not set");
  return u;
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
