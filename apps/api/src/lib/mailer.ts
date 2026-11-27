import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.ts';
import { db } from '../db/index.ts';
import { unprocessable } from './errors.ts';

/**
 * Outgoing email. The owner connects a Gmail account in Settings (address + app password);
 * without one, the server's SMTP_URL is used ("json" in development and tests keeps messages
 * in memory instead of sending them).
 *
 * The Gmail settings live in their own settings row ("email_smtp"), outside SettingsSchema,
 * so the general Settings API never returns or overwrites the password. The app password is
 * stored encrypted (AES-256-GCM) with a key derived from SETTINGS_SECRET.
 */

const ROW = 'email_smtp';

export interface EmailSettings {
  gmailAddress: string;
  fromName: string;
  /** address customers see in From; "" means the Gmail address. Must be a confirmed "Send mail as" alias in that Gmail account, or Gmail shows the Gmail address instead. */
  senderAddress?: string;
  /** encrypted app password, "" when none */
  appPasswordEnc: string;
  updatedAt: string;
}

function key(): Buffer {
  const secret = config.SETTINGS_SECRET ?? (config.NODE_ENV === 'production' ? null : 'adlouni-development-settings-secret');
  if (!secret) throw unprocessable('no_settings_secret', 'The server has no SETTINGS_SECRET, so it cannot store the email password safely. Ask the developer to set it.');
  return createHash('sha256').update(`settings:${secret}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join(':');
}

export function decryptSecret(enc: string): string {
  const [v, iv, tag, body] = enc.split(':');
  if (v !== 'v1' || !iv || !tag || !body) throw new Error('unreadable secret');
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8');
}

let cached: { at: number; value: EmailSettings | null } | null = null;

export async function getEmailSettings(): Promise<EmailSettings | null> {
  if (cached && Date.now() - cached.at < 30_000) return cached.value;
  const row = await db.selectFrom('settings').select('value_json').where('key', '=', ROW).executeTakeFirst();
  const v = (row?.value_json ?? null) as EmailSettings | null;
  const value = v && v.gmailAddress ? v : null;
  cached = { at: Date.now(), value };
  return value;
}

export async function saveEmailSettings(v: EmailSettings | null, staffId: number): Promise<void> {
  const json = JSON.stringify(v ?? { gmailAddress: '', fromName: '', senderAddress: '', appPasswordEnc: '', updatedAt: new Date().toISOString() });
  await db
    .insertInto('settings')
    .values({ key: ROW, value_json: json, updated_by_staff_id: staffId })
    .onDuplicateKeyUpdate({ value_json: json, updated_by_staff_id: staffId })
    .execute();
  cached = null;
  transport = null;
}

/** How email goes out right now. */
export async function emailMode(): Promise<'gmail' | 'server' | 'test' | 'off'> {
  const s = await getEmailSettings();
  if (s?.appPasswordEnc) return 'gmail';
  if (config.SMTP_URL !== 'json') return 'server';
  return config.NODE_ENV === 'test' ? 'test' : 'off';
}

/** Whether campaigns can email customers (in development without Gmail, they go to WhatsApp instead). */
export async function canEmailCustomers(): Promise<boolean> {
  return (await emailMode()) !== 'off';
}

/** The From line for Gmail sending: the sender name, and the sender address when one is set. */
export function gmailFrom(s: Pick<EmailSettings, 'fromName' | 'gmailAddress' | 'senderAddress'>): string {
  return `"${(s.fromName || 'Store').replace(/"/g, '')}" <${s.senderAddress || s.gmailAddress}>`;
}

let transport: { stamp: string; t: Transporter; from: string } | null = null;

async function getTransport(): Promise<{ t: Transporter; from: string }> {
  const s = await getEmailSettings();
  const stamp = s?.appPasswordEnc ? `gmail:${s.updatedAt}` : `env:${config.SMTP_URL}`;
  if (transport?.stamp === stamp) return transport;
  let t: Transporter;
  let from = config.MAIL_FROM;
  if (s?.appPasswordEnc) {
    // pooled: a campaign reuses a few connections instead of opening one per email
    t = nodemailer.createTransport({ service: 'gmail', pool: true, maxConnections: 2, auth: { user: s.gmailAddress, pass: decryptSecret(s.appPasswordEnc) } });
    from = gmailFrom(s);
  } else {
    t = config.SMTP_URL === 'json' ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport(config.SMTP_URL);
  }
  transport?.t.close();
  transport = { stamp, t, from };
  return transport;
}

/** Messages kept in memory when SMTP_URL=json (development and tests). */
export const sentMail: Array<{ to: string; subject: string; text: string; html?: string }> = [];

/** Sends one email; throws with the mail server's reason when it fails. */
export async function sendMailOrThrow(to: string, subject: string, text: string, html?: string, headers?: Record<string, string>): Promise<void> {
  const { t, from } = await getTransport();
  await t.sendMail({ from, to, subject, text, html, headers });
  if (config.SMTP_URL === 'json' && !(await getEmailSettings())?.appPasswordEnc) {
    sentMail.push({ to, subject, text, html });
    if (sentMail.length > 2000) sentMail.shift();
  }
}

/** A short, readable reason from a mail error (Gmail's answers are long). */
export function mailErrorText(e: unknown): string {
  const err = e as { responseCode?: number; code?: string; message?: string };
  if (err.code === 'EAUTH' || err.responseCode === 535) return 'Gmail refused the address or app password.';
  if (err.responseCode === 550 || err.responseCode === 553) return 'The address was refused by the mail server.';
  if (err.responseCode === 421 || err.responseCode === 454) return 'Gmail is limiting sending right now (daily limit or too many at once).';
  if (err.code === 'ECONNECTION' || err.code === 'ETIMEDOUT' || err.code === 'ESOCKET') return 'Could not reach the mail server.';
  return (err.message ?? 'Sending failed').slice(0, 250);
}

/** Signed unsubscribe token for a customer (no database lookup needed to check it). */
export function unsubscribeToken(customerId: number): string {
  return createHmac('sha256', key()).update(`unsubscribe:${customerId}`).digest('base64url').slice(0, 22);
}

export function checkUnsubscribeToken(customerId: number, token: string): boolean {
  const want = Buffer.from(unsubscribeToken(customerId));
  const got = Buffer.from(token);
  return want.length === got.length && timingSafeEqual(want, got);
}
