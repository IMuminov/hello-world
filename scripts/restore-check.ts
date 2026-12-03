/**
 * Restore the newest backup in BACKUP_DIR (or a given file) into a scratch database and check it table by table:
 *   npm run backup:verify
 *   npm run backup:verify -- /path/to/deepcluster-20261203T090000Z.dump
 * Needs RESTORE_ADMIN_DATABASE_URL (a role that may create databases) unless the owner role has CREATEDB.
 */
import "dotenv/config";
import { systemSql } from "../src/db/system";
import { runRestoreCheck } from "../src/ops/backup";

const file = process.argv.slice(2).find((a) => !a.startsWith("-"));
const r = await runRestoreCheck({ file });
console.log(r.ok ? `Restore check passed for ${r.file}: ${r.tables} tables, ${r.rows.toLocaleString()} rows, RLS on ${r.rlsTables} tenant tables (${r.ms} ms).` : `Restore check FAILED for ${r.file || "(no file)"}: ${r.error}`);
if (!r.ok) process.exitCode = 1;
await systemSql.end();
