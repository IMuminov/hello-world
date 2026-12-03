/**
 * Database backups and the restore check (PLAN.md section 12: "daily backups with a tested restore"; M7).
 *
 * Backup: pg_dump (custom format) of the whole database into BACKUP_DIR, with a manifest holding the file's SHA-256
 * and the row count of every table. The counts are taken inside the same snapshot pg_dump uses (pg_export_snapshot),
 * so they describe exactly what is in the file. An optional BACKUP_UPLOAD_COMMAND copies the dump and manifest
 * off the server (for example to object storage); local copies older than BACKUP_RETENTION_DAYS are removed.
 *
 * Restore check: restores the newest dump into a scratch database, then checks that the file matches its checksum,
 * that every table has the row count in the manifest, that row-level security came back on every tenant table, and
 * that the app role sees no tenant rows without an organisation set. The scratch database is then dropped.
 *
 * Both record a heartbeat (system_heartbeats), which the monitoring checks watch. Managed database providers usually
 * keep their own backups as well; this is the portable copy we control and test.
 */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import postgres from "postgres";
import { BACKUP_RETENTION_DAYS } from "@/content/legal";
import { beat } from "@/monitoring/heartbeat";

const PREFIX = "deepcluster-";
export type Manifest = { file: string; createdAt: string; database: string; bytes: number; sha256: string; tables: Record<string, number>; serverVersion: string };
export type BackupResult = { file: string; manifest: Manifest; uploaded: boolean; removed: string[]; ms: number };
export type RestoreResult = { ok: boolean; file: string; tables: number; rows: number; mismatches: string[]; rlsTables: number; ms: number; error?: string };

function run(cmd: string, args: string[], opts: { env?: Record<string, string>; shell?: boolean } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env: { ...process.env, ...opts.env }, shell: opts.shell ?? false });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => reject(new Error(`${cmd}: ${e.message}`)));
    p.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(`${cmd} exited with ${code}: ${err.trim().split("\n").slice(-3).join(" ")}`))));
  });
}

/** Connection settings for pg_dump/pg_restore from a URL, passed as environment so the password is not in argv. */
function pgEnv(url: string): Record<string, string> {
  const u = new URL(url);
  return {
    PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)), ...(u.searchParams.get("sslmode") ? { PGSSLMODE: u.searchParams.get("sslmode")! } : {}),
  };
}

const withDb = (url: string, db: string) => { const u = new URL(url); u.pathname = `/${db}`; return u.toString(); };

async function sha256(file: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}

/** Row counts of every table in the public and pgboss schemas, read in the given transaction. */
async function countRows(sql: postgres.TransactionSql | postgres.Sql) {
  const tables = await sql<{ t: string }[]>`
    select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname in ('public', 'pgboss') order by 1`;
  const counts: Record<string, number> = {};
  for (const { t } of tables) {
    const [r] = await sql.unsafe(`select count(*)::bigint as n from ${t}`);
    counts[t] = Number(r!.n);
  }
  return counts;
}

/** 20261203T092300123Z: sortable, and unique to the millisecond so two runs never share a file. */
const stamp = (d: Date) => d.toISOString().replace(/[-:.]/g, "");

export async function runBackup(opts: { url?: string; dir?: string; retentionDays?: number; uploadCommand?: string; now?: Date } = {}): Promise<BackupResult> {
  const started = Date.now();
  const url = opts.url ?? process.env.BACKUP_DATABASE_URL ?? process.env.DATABASE_URL_OWNER;
  const dir = opts.dir ?? process.env.BACKUP_DIR;
  if (!url) throw new Error("No database URL (BACKUP_DATABASE_URL or DATABASE_URL_OWNER).");
  if (!dir) throw new Error("BACKUP_DIR is not set.");
  await mkdir(dir, { recursive: true });
  const now = opts.now ?? new Date();
  const file = path.join(dir, `${PREFIX}${stamp(now)}.dump`);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const { tables, serverVersion, database } = await sql.begin("isolation level repeatable read read only", async (tx) => {
      const rows = await tx<{ snap: string; v: string; db: string }[]>`select pg_export_snapshot() as snap, current_setting('server_version') as v, current_database() as db`;
      const { snap, v, db } = rows[0]!;
      // pg_dump reads the same snapshot while this transaction stays open, so the counts match the file exactly.
      const dump = run("pg_dump", ["--format=custom", "--compress=6", `--snapshot=${snap}`, `--file=${file}`], { env: pgEnv(url) });
      const counts = await countRows(tx);
      await dump;
      return { tables: counts, serverVersion: v, database: db };
    });
    const manifest: Manifest = { file: path.basename(file), createdAt: now.toISOString(), database, bytes: (await stat(file)).size, sha256: await sha256(file), tables, serverVersion };
    await writeFile(`${file}.json`, JSON.stringify(manifest, null, 2));
    let uploaded = false;
    const upload = opts.uploadCommand ?? process.env.BACKUP_UPLOAD_COMMAND;
    if (upload) {
      // The command is the operator's own configuration (for example "aws s3 cp {file} s3://bucket/ && aws s3 cp {manifest} s3://bucket/").
      await run(upload.replaceAll("{file}", JSON.stringify(file)).replaceAll("{manifest}", JSON.stringify(`${file}.json`)), [], { shell: true });
      uploaded = true;
    }
    const removed = await prune(dir, opts.retentionDays ?? BACKUP_RETENTION_DAYS, now);
    const result = { file, manifest, uploaded, removed, ms: Date.now() - started };
    await beat("backup", true, { file: manifest.file, bytes: manifest.bytes, sha256: manifest.sha256, rows: Object.values(tables).reduce((a, b) => a + b, 0), uploaded, ms: result.ms });
    return result;
  } catch (e) {
    await rm(file, { force: true });
    await beat("backup", false, { error: (e as Error).message }).catch(() => {});
    throw e;
  } finally {
    await sql.end();
  }
}

/** Remove local dumps older than the retention period, always keeping the newest three. */
async function prune(dir: string, days: number, now: Date) {
  const dumps = (await listBackups(dir)).slice(3);
  const removed: string[] = [];
  for (const d of dumps) {
    if (now.getTime() - d.createdAt.getTime() > days * 86_400_000) {
      await rm(path.join(dir, d.file), { force: true });
      await rm(path.join(dir, `${d.file}.json`), { force: true });
      removed.push(d.file);
    }
  }
  return removed;
}

/** Dumps in a directory, newest first, with the time in their name. */
export async function listBackups(dir: string) {
  const names = (await readdir(dir).catch(() => [] as string[])).filter((f) => f.startsWith(PREFIX) && f.endsWith(".dump"));
  return names
    .map((file) => {
      const m = /(\d{8})T(\d{6})(\d{3})?Z/.exec(file);
      const createdAt = m ? new Date(`${m[1]!.slice(0, 4)}-${m[1]!.slice(4, 6)}-${m[1]!.slice(6)}T${m[2]!.slice(0, 2)}:${m[2]!.slice(2, 4)}:${m[2]!.slice(4)}.${m[3] ?? "000"}Z`) : new Date(0);
      return { file, createdAt };
    })
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/**
 * Restore the newest (or a given) dump into a scratch database and check it.
 * `adminUrl` must be able to CREATE and DROP DATABASE (RESTORE_ADMIN_DATABASE_URL; defaults to the owner URL, which
 * works if the owner role has CREATEDB). The restore itself runs as the database owner role, as a real one would.
 */
export async function runRestoreCheck(opts: { dir?: string; file?: string; url?: string; adminUrl?: string; appUrl?: string; scratchDb?: string } = {}): Promise<RestoreResult> {
  const started = Date.now();
  const dir = opts.dir ?? process.env.BACKUP_DIR;
  const ownerUrl = opts.url ?? process.env.BACKUP_DATABASE_URL ?? process.env.DATABASE_URL_OWNER;
  const adminUrl = opts.adminUrl ?? process.env.RESTORE_ADMIN_DATABASE_URL ?? ownerUrl;
  const appUrl = opts.appUrl ?? process.env.DATABASE_URL;
  const scratch = opts.scratchDb ?? "deepcluster_restore_check";
  let file = opts.file;
  const result: RestoreResult = { ok: false, file: "", tables: 0, rows: 0, mismatches: [], rlsTables: 0, ms: 0 };
  const admin = adminUrl ? postgres(adminUrl, { max: 1, onnotice: () => {} }) : null;
  try {
    if (!dir && !file) throw new Error("BACKUP_DIR is not set.");
    if (!ownerUrl || !admin) throw new Error("No database URL (DATABASE_URL_OWNER).");
    if (!file) {
      const newest = (await listBackups(dir!))[0];
      if (!newest) throw new Error(`No backups in ${dir}.`);
      file = path.join(dir!, newest.file);
    }
    result.file = path.basename(file);
    const manifest = JSON.parse(await readFile(`${file}.json`, "utf8")) as Manifest;
    if ((await sha256(file)) !== manifest.sha256) throw new Error(`Checksum mismatch: ${result.file} is not the file that was backed up.`);

    const owner = new URL(ownerUrl).username;
    await admin.unsafe(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${scratch} OWNER ${owner}`);
    const scratchUrl = withDb(ownerUrl, scratch);
    await run("pg_restore", ["--exit-on-error", "--no-owner", "--single-transaction", `--dbname=${new URL(scratchUrl).pathname.slice(1)}`, file], { env: pgEnv(scratchUrl) });

    const db = postgres(scratchUrl, { max: 1, onnotice: () => {} });
    try {
      const counts = await countRows(db);
      for (const [t, n] of Object.entries(manifest.tables)) {
        if (counts[t] !== n) result.mismatches.push(`${t}: backed up ${n}, restored ${counts[t] ?? "missing"}`);
      }
      result.tables = Object.keys(counts).length;
      result.rows = Object.values(counts).reduce((a, b) => a + b, 0);
      // Row-level security must come back with the data: every table with org_id has RLS on and a policy.
      const rls = await db<{ t: string; on: boolean; policies: number }[]>`
        select c.relname as t, c.relrowsecurity as on, (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = c.relname and k.column_name = 'org_id')`;
      for (const r of rls) if (!r.on || r.policies === 0) result.mismatches.push(`${r.t}: row-level security missing after restore`);
      result.rlsTables = rls.length;
    } finally {
      await db.end();
    }
    // The app role, with no organisation set, must see none of the restored tenant rows.
    if (appUrl && (manifest.tables["public.loads"] ?? 0) > 0) {
      const app = postgres(withDb(appUrl, scratch), { max: 1, onnotice: () => {} });
      try {
        const [r] = await app`select count(*)::int as n from loads`;
        if (r!.n !== 0) result.mismatches.push(`app role sees ${r!.n} loads with no organisation set`);
      } finally {
        await app.end();
      }
    }
    if (result.mismatches.length) throw new Error(`Restore check found ${result.mismatches.length} problem(s): ${result.mismatches.slice(0, 5).join("; ")}`);
    result.ok = true;
  } catch (e) {
    result.error = (e as Error).message;
  } finally {
    if (admin) {
      await admin.unsafe(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`).catch(() => {});
      await admin.end();
    }
    result.ms = Date.now() - started;
  }
  await beat("restore_check", result.ok, { file: result.file, tables: result.tables, rows: result.rows, rlsTables: result.rlsTables, ms: result.ms, ...(result.error ? { error: result.error } : {}) });
  return result;
}
