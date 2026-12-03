/**
 * Server errors from the web app (src/instrumentation.ts) and the worker, kept for the error-rate check. Recording
 * never throws: monitoring must not turn one error into two.
 */
import { systemSql } from "@/db/system";

export type ErrorReport = { source: "web" | "worker"; route?: string | null; kind?: string | null; message: string; digest?: string | null };

export async function recordError(e: ErrorReport) {
  console.error(JSON.stringify({ level: "error", at: new Date().toISOString(), ...e }));
  try {
    await systemSql`insert into app_errors (source, route, kind, message, digest)
      values (${e.source}, ${e.route ?? null}, ${e.kind ?? null}, ${e.message.slice(0, 2000)}, ${e.digest ?? null})`;
  } catch (err) {
    console.error("could not record error:", (err as Error).message);
  }
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));
