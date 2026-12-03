/**
 * Health for /api/health (M7). An external uptime monitor polls it every minute or so (docs/RUNBOOK.md); it answers
 * 503 when the database cannot be reached, the worker's heartbeat is stale or a critical alert is open, so the one
 * external check covers the web app, the database and the worker (which runs every other check).
 */
import { systemSql } from "@/db/system";
import { THRESHOLDS } from "./checks";

export type Health = { status: "ok" | "degraded" | "down"; checks: { database: "ok" | "down"; worker: "ok" | "stale" | "never"; criticalAlerts: number }; time: string };

export async function health(now = new Date()): Promise<Health> {
  const time = now.toISOString();
  try {
    const [r] = await Promise.race([
      systemSql<{ worker: Date | null; critical: number }[]>`
        select (select last_ok_at from system_heartbeats where name = 'worker') as worker,
               (select count(*)::int from system_alerts where resolved_at is null and severity = 'critical') as critical`,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 5000)),
    ]);
    const worker = !r!.worker ? "never" : now.getTime() - new Date(r!.worker).getTime() > THRESHOLDS.workerStale ? "stale" : "ok";
    const status = worker === "ok" && r!.critical === 0 ? "ok" : "degraded";
    return { status, checks: { database: "ok", worker, criticalAlerts: r!.critical }, time };
  } catch {
    return { status: "down", checks: { database: "down", worker: "never", criticalAlerts: 0 }, time };
  }
}
