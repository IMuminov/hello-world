/**
 * Heartbeats: the last run and last success of each recurring system task (PLAN.md section 12, M7). Written through
 * the owner connection by the worker and scripts; read by the monitoring checks, /api/health and the Operator Console.
 */
import { systemSql } from "@/db/system";

export type HeartbeatName = "worker" | "monitor" | "backup" | "restore_check";
export type Heartbeat = { name: string; lastRunAt: Date; lastOkAt: Date | null; ok: boolean; details: Record<string, unknown> };

export async function beat(name: HeartbeatName, ok: boolean, details: Record<string, unknown> = {}) {
  const d = JSON.stringify(details);
  await systemSql`
    insert into system_heartbeats (name, last_run_at, last_ok_at, ok, details)
    values (${name}, now(), ${ok ? systemSql`now()` : null}, ${ok}, ${d}::jsonb)
    on conflict (name) do update set last_run_at = now(), ok = excluded.ok, details = excluded.details,
      last_ok_at = case when excluded.ok then now() else system_heartbeats.last_ok_at end`;
}

export async function heartbeats(): Promise<Record<string, Heartbeat>> {
  const rows = await systemSql<{ name: string; last_run_at: Date; last_ok_at: Date | null; ok: boolean; details: Record<string, unknown> }[]>`select * from system_heartbeats`;
  return Object.fromEntries(rows.map((r) => [r.name, { name: r.name, lastRunAt: new Date(r.last_run_at), lastOkAt: r.last_ok_at ? new Date(r.last_ok_at) : null, ok: r.ok, details: r.details }]));
}
