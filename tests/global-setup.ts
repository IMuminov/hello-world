/**
 * Creates a fresh test database, applies migrations, RLS and reference data.
 * Needs a superuser connection (TEST_ADMIN_DATABASE_URL), defaulting to the local docker-compose Postgres.
 */
import "dotenv/config";
import postgres from "postgres";
import { runMigrations } from "../src/db/migrate";

export const TEST_DB = "deepcluster_test";

export default async function setup() {
  const adminUrl = process.env.TEST_ADMIN_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
  const admin = postgres(adminUrl, { max: 1, onnotice: () => {} });
  const roles = await admin`select rolname from pg_roles where rolname in ('deepcluster_owner','deepcluster_app')`;
  if (roles.length < 2) {
    await admin.unsafe(`CREATE ROLE deepcluster_owner LOGIN PASSWORD 'owner_password'`).catch(() => {});
    await admin.unsafe(`CREATE ROLE deepcluster_app LOGIN PASSWORD 'app_password' NOBYPASSRLS`).catch(() => {});
  }
  if (!process.env.TEST_KEEP_DB) {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${TEST_DB} OWNER deepcluster_owner`);
  }
  await admin.end();
  await runMigrations(testUrl("owner"));
}

export function testUrl(role: "owner" | "app") {
  const host = process.env.TEST_DB_HOST ?? "localhost:5432";
  return role === "owner"
    ? `postgres://deepcluster_owner:owner_password@${host}/${TEST_DB}`
    : `postgres://deepcluster_app:app_password@${host}/${TEST_DB}`;
}
