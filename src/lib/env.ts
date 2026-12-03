import "server-only";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}. Copy .env.example to .env and fill it in.`);
  return v;
}

export const env = {
  get databaseUrl() { return required("DATABASE_URL"); },
  get databaseUrlOwner() { return required("DATABASE_URL_OWNER"); },
  get authSecret() { return required("BETTER_AUTH_SECRET"); },
  get appUrl() { return process.env.BETTER_AUTH_URL ?? "http://localhost:3000"; },
  get anthropicKey() { return process.env.ANTHROPIC_API_KEY || undefined; },
  get aiModelMain() { return process.env.AI_MODEL_MAIN || "claude-sonnet-5-5"; },
  get aiModelFast() { return process.env.AI_MODEL_FAST || "claude-haiku-5-5"; },
};
