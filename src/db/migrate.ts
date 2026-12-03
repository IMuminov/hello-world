import "dotenv/config";
import { readFileSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { seedReferenceData } from "./reference";

export async function runMigrations(url = process.env.DATABASE_URL_OWNER) {
  if (!url) throw new Error("DATABASE_URL_OWNER is not set");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql`create extension if not exists pgcrypto`;
    await migrate(drizzle(sql), { migrationsFolder: path.join(process.cwd(), "src/db/migrations") });
    await sql.unsafe(readFileSync(path.join(process.cwd(), "src/db/sql/rls.sql"), "utf8"));
    await seedReferenceData(drizzle(sql));
  } finally {
    await sql.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations().then(() => console.log("Migrations, RLS policies and reference data applied.")).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
