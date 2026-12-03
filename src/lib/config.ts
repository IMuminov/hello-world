/**
 * Optional settings read by code that also runs outside Next.js (the job worker, scripts and tests), so this module
 * does not import "server-only". Required settings and secrets used only by the web app stay in env.ts.
 */
export const config = {
  get anthropicKey() { return process.env.ANTHROPIC_API_KEY || undefined; },
  get aiModelMain() { return process.env.AI_MODEL_MAIN || "claude-sonnet-5-5"; },
  get resendKey() { return process.env.RESEND_API_KEY || undefined; },
  get emailFrom() { return process.env.EMAIL_FROM || "Deep Cluster <briefings@example.com>"; },
  get appUrl() { return (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, ""); },
};
