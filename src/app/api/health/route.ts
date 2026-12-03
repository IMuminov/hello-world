/**
 * Health check for uptime monitors and load balancers.
 *   GET /api/health        database, worker heartbeat and critical alerts; 200 when all is well, 503 otherwise
 *   GET /api/health?live   the web process only (200 while it can answer), for container liveness probes
 * Answers carry no customer information.
 */
import { health } from "@/monitoring/health";

export async function GET(req: Request) {
  const headers = { "cache-control": "no-store" };
  if (new URL(req.url).searchParams.has("live")) return Response.json({ status: "ok" }, { headers });
  const h = await health();
  return Response.json(h, { status: h.status === "ok" ? 200 : 503, headers });
}
