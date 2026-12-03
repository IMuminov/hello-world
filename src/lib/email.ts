/**
 * Outgoing email (PLAN.md 11.1). Sends through Resend when RESEND_API_KEY is set; otherwise writes the message to the
 * log, so development and demo environments never send mail.
 */
import { config } from "./config";

export type Email = { to: string; subject: string; html: string; text: string };
export type SendResult = { ok: boolean; id?: string; logged?: boolean; error?: string };
export type Mailer = (e: Email) => Promise<SendResult>;

export const sendEmail: Mailer = async (e) => {
  const key = config.resendKey;
  if (!key) {
    console.info(`[email not sent: no RESEND_API_KEY] to=${e.to} subject=${JSON.stringify(e.subject)}\n${e.text}`);
    return { ok: true, logged: true };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.emailFrom, to: [e.to], subject: e.subject, html: e.html, text: e.text }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    return res.ok ? { ok: true, id: body.id } : { ok: false, error: `${res.status} ${body.message ?? res.statusText}` };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
};

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
