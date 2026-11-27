import { config } from '../config.ts';
import { unprocessable } from './errors.ts';
import { emailMode, mailErrorText, sendMailOrThrow, unsubscribeToken } from './mailer.ts';
import type { Settings } from './settings.ts';

/**
 * Emails staff send to one customer from the dashboard: the same words as the WhatsApp
 * templates, in the store's email layout. Offers (promo codes) carry an unsubscribe link and
 * are not sent to customers who unsubscribed; order messages are service messages and always go.
 */

export interface CustomerEmail {
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
const paragraphs = (t: string) =>
  t
    .split(/\n{2,}/)
    .map((p) => esc(p).replace(/\n/g, '<br>'))
    .join('</td></tr>\n<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.5">');

export function unsubscribeUrl(customerId: number): string {
  return `${config.PUBLIC_STORE_URL}/api/v1/unsubscribe?c=${customerId}&t=${unsubscribeToken(customerId)}`;
}

/**
 * One customer email.
 *   code:        shown large in a dashed box, with "valid until {expiry}" under it
 *   link:        a button (Shop now, Track your order)
 *   unsubscribe: the customer id, for offers: adds the footer link and List-Unsubscribe headers
 */
export function customerEmail(
  s: Pick<Settings, 'store'>,
  v: { subject: string; body: string; code?: { code: string; expiry: string }; link?: { url: string; label: string }; unsubscribe?: number },
): CustomerEmail {
  const store = s.store.name;
  const unsubscribe = v.unsubscribe ? unsubscribeUrl(v.unsubscribe) : null;
  const text = [
    v.body,
    v.code ? `Code: ${v.code.code}` : null,
    v.link ? `${v.link.label}: ${v.link.url}` : null,
    unsubscribe ? `To stop receiving offers by email: ${unsubscribe}` : null,
  ]
    .filter(Boolean)
    .join('\n\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f6f5f2;font-family:Arial,Helvetica,sans-serif;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:8px">
<tr><td style="padding:28px 28px 8px;font-family:Georgia,serif;font-size:22px;font-weight:bold">${esc(store)}</td></tr>
<tr><td style="padding:8px 28px 0;font-size:15px;line-height:1.5">${paragraphs(v.body)}</td></tr>
${
  v.code
    ? `<tr><td align="center" style="padding:24px 28px 0"><div style="display:inline-block;border:2px dashed #111;border-radius:6px;padding:14px 22px;font-size:24px;font-weight:bold;letter-spacing:2px">${esc(v.code.code)}</div>
<div style="margin-top:8px;font-size:12px;color:#666">Type it at checkout · valid until ${esc(v.code.expiry)}</div></td></tr>\n`
    : ''
}${v.link ? `<tr><td align="center" style="padding:24px 28px 0"><a href="${esc(v.link.url)}" style="display:inline-block;background:#111;color:#fff;text-decoration:none;border-radius:6px;padding:12px 24px;font-size:14px">${esc(v.link.label)}</a></td></tr>\n` : ''}<tr><td style="padding:0 0 28px"></td></tr>
</table>
${unsubscribe ? `<p style="font-size:11px;color:#888;margin-top:16px">You get this because you ordered from ${esc(store)}. <a href="${esc(unsubscribe)}" style="color:#888">Stop offers by email</a></p>\n` : ''}</td></tr></table></body></html>`;
  return { subject: v.subject, text, html, headers: unsubscribe ? { 'List-Unsubscribe': `<${unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined };
}

/** Refuses when the store has no way to send email (development without Gmail or SMTP). */
export async function requireEmail(): Promise<void> {
  if ((await emailMode()) === 'off') throw unprocessable('email_off', 'Email is not connected. The owner connects a Gmail account in Settings → Email.');
}

/** Who a customer message goes to, or why it cannot go by email. */
export function emailTarget(c: { email: string | null; email_opt_out_at?: Date | null } | null | undefined, offer: boolean): string {
  if (!c?.email) throw unprocessable('no_email', 'This customer has no email address. Send it on WhatsApp instead.');
  if (offer && c.email_opt_out_at) throw unprocessable('email_opted_out', 'This customer unsubscribed from offers by email. Send it on WhatsApp instead.');
  return c.email;
}

/** Sends one customer email now; a mail server refusal becomes a 422 with its reason. */
export async function sendCustomerEmail(to: string, m: CustomerEmail): Promise<void> {
  await requireEmail();
  try {
    await sendMailOrThrow(to, m.subject, m.text, m.html, m.headers);
  } catch (e) {
    throw unprocessable('email_failed', mailErrorText(e));
  }
}

/** "10%", "$5.00" or "free delivery", as in the templates' {discount}. */
export const discountText = (kind: string, value: number, money: (c: number) => string) => (kind === 'percent' ? `${value}%` : kind === 'fixed' ? money(value) : 'free delivery');

/** Subject line for a code offer. */
export const offerSubject = (store: string, discount: string) => `${store}: ${discount === 'free delivery' ? 'free delivery' : `${discount} off`} for you`;
