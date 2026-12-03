/** System status for the Operator Console: heartbeats, open alerts and recent server errors. */
import { systemSql } from "@/db/system";
import { openAlerts } from "./alerts";
import { heartbeats } from "./heartbeat";

export async function systemStatus() {
  const [hb, alerts, errors] = await Promise.all([
    heartbeats(),
    openAlerts(),
    systemSql<{ at: Date; source: string; route: string | null; kind: string | null; message: string }[]>`
      select at, source, route, kind, message from app_errors where at > now() - interval '24 hours' order by at desc limit 8`,
  ]);
  const [n] = await systemSql<{ n: number }[]>`select count(*)::int as n from app_errors where at > now() - interval '24 hours'`;
  return { heartbeats: hb, alerts, errors, errors24h: n?.n ?? 0, backupsConfigured: Boolean(process.env.BACKUP_DIR) };
}
