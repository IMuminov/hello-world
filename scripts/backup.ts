/**
 * Back up the database now (the worker also does this daily when BACKUP_DIR is set):
 *   npm run backup                      # pg_dump into BACKUP_DIR, with a manifest; runs BACKUP_UPLOAD_COMMAND if set
 *   npm run backup -- --verify          # then restore it into a scratch database and check it
 * See src/ops/backup.ts and docs/RUNBOOK.md.
 */
import "dotenv/config";
import { systemSql } from "../src/db/system";
import { runBackup, runRestoreCheck } from "../src/ops/backup";

try {
  const b = await runBackup();
  const rows = Object.values(b.manifest.tables).reduce((a, n) => a + n, 0);
  console.log(`Backup written: ${b.file} (${(b.manifest.bytes / 1e6).toFixed(1)} MB, ${rows.toLocaleString()} rows in ${Object.keys(b.manifest.tables).length} tables, ${b.ms} ms)${b.uploaded ? ", uploaded" : ""}${b.removed.length ? `; removed ${b.removed.length} old backup(s)` : ""}.`);
  if (process.argv.includes("--verify")) {
    const r = await runRestoreCheck({ file: b.file });
    console.log(r.ok ? `Restore check passed: ${r.tables} tables, ${r.rows.toLocaleString()} rows, RLS on ${r.rlsTables} tenant tables (${r.ms} ms).` : `Restore check FAILED: ${r.error}`);
    if (!r.ok) process.exitCode = 1;
  }
} catch (e) {
  console.error(`Backup FAILED: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  await systemSql.end();
}
