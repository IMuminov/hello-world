/**
 * Next.js instrumentation (node_modules/next/dist/docs/app/api-reference/file-conventions/instrumentation.md):
 * every server error in a page, route handler or server action is logged as JSON and recorded in app_errors, where
 * the monitoring checks raise an alert when errors spike (src/monitoring/checks.ts).
 */
import type { Instrumentation } from "next";

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { recordError, errorMessage } = await import("./monitoring/errors");
  const digest = typeof err === "object" && err !== null && "digest" in err ? String((err as { digest: unknown }).digest) : null;
  // Record the route pattern, not the path, so organisation slugs and ids are not stored.
  await recordError({ source: "web", route: context.routePath, kind: context.routeType, message: `${request.method} ${errorMessage(err)}`, digest });
};
