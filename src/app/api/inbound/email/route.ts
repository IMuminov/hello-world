/**
 * Inbound email webhook for scheduled file drops (PLAN.md 8.2). The email provider (Postmark-style inbound JSON:
 * To / OriginalRecipient / ToFull and Attachments[] with base64 Content) posts each email sent to
 * drop+<token>@<INBOUND_EMAIL_DOMAIN> here. Authenticated with the shared secret INBOUND_EMAIL_SECRET, as HTTP basic
 * auth (any user name) or the x-inbound-secret header. The token picks the integration; CSV and Excel attachments
 * go through the import pipeline (src/integrations/file-drop.ts). Always answers 200 for a known shape, so the
 * provider does not retry an email that was received but could not be used; the reason is on the integration's runs.
 */
import { timingSafeEqual } from "node:crypto";
import { receiveFiles } from "@/integrations/run";
import { tokenFromAddress } from "@/integrations/file-drop";

const FILE_EXT = /\.(csv|tsv|txt|xlsx|xls)$/i;
const MAX_ATTACHMENTS = 10;

type Inbound = {
  To?: string; OriginalRecipient?: string; ToFull?: { Email?: string }[]; CcFull?: { Email?: string }[]; Subject?: string;
  Attachments?: { Name?: string; Content?: string; ContentType?: string }[];
};

function authorized(req: Request): boolean {
  const secret = process.env.INBOUND_EMAIL_SECRET;
  if (!secret) return false;
  const given = req.headers.get("x-inbound-secret") ?? (() => {
    const h = req.headers.get("authorization") ?? "";
    if (!h.startsWith("Basic ")) return "";
    const decoded = Buffer.from(h.slice(6), "base64").toString("utf8");
    return decoded.slice(decoded.indexOf(":") + 1);
  })();
  const a = Buffer.from(given), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "unauthorized" }, { status: 401 });
  let body: Inbound;
  try { body = (await req.json()) as Inbound; } catch { return Response.json({ error: "invalid JSON" }, { status: 400 }); }
  const addresses = [body.OriginalRecipient, body.To, ...(body.ToFull ?? []).map((x) => x.Email), ...(body.CcFull ?? []).map((x) => x.Email)].filter(Boolean) as string[];
  const token = addresses.map(tokenFromAddress).find(Boolean);
  if (!token) return Response.json({ ok: false, reason: "no inbound address" });
  const files = (body.Attachments ?? [])
    .filter((a) => a.Name && a.Content && FILE_EXT.test(a.Name))
    .slice(0, MAX_ATTACHMENTS)
    .map((a) => ({ name: a.Name!, bytes: new Uint8Array(Buffer.from(a.Content!, "base64")) }));
  const r = await receiveFiles(token, files);
  if (!r) return Response.json({ ok: false, reason: "unknown address" });
  return Response.json({ ok: r.status !== "error", status: r.status });
}
