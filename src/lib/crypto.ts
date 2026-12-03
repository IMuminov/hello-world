/**
 * Encryption of integration credentials at rest (PLAN.md section 12): AES-256-GCM with a key that lives outside the
 * database (CREDENTIALS_ENCRYPTION_KEY, 32 bytes base64). A stolen database dump alone does not reveal API keys.
 * Format: "v1:" + base64(iv[12] | tag[16] | ciphertext).
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key(): Buffer {
  const raw = process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (!raw) throw new Error("CREDENTIALS_ENCRYPTION_KEY is not set: generate one with `openssl rand -base64 32` and add it to .env.");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("CREDENTIALS_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
  return k;
}

export function encryptJson(value: unknown): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

export function decryptJson<T = unknown>(token: string): T {
  if (!token.startsWith("v1:")) throw new Error("Unknown credential format.");
  const buf = Buffer.from(token.slice(3), "base64");
  const d = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8")) as T;
}

/** Last four characters, for showing which key is saved without revealing it. */
export const maskSecret = (s: string) => (s.length <= 4 ? "••••" : "••••" + s.slice(-4));
