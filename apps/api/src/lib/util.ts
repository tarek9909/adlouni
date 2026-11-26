import { createHash, randomBytes, randomInt } from 'node:crypto';

/** URL-safe random token */
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

export const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest();

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export function randomString(length: number, alphabet = ALNUM): string {
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[randomInt(alphabet.length)];
  return out;
}

/** Codes avoid look-alike characters (0/O, 1/I/L) so customers can type them from WhatsApp. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const promoCodeSuffix = (len = 6) => randomString(len, CODE_ALPHABET);

/** Sortable 26-character request ID (Crockford base32 time + randomness, ULID-style). */
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function requestId(): string {
  let t = Date.now();
  let time = '';
  for (let i = 0; i < 10; i++) {
    time = B32[t % 32] + time;
    t = Math.floor(t / 32);
  }
  return time + randomString(16, B32);
}

/** Phone numbers are stored in E.164 (+96170123456). Local numbers get the store's country code. */
export function normalizePhone(input: string, defaultCountryCode = '961'): string | null {
  let s = input.trim().replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (!s.startsWith('+')) {
    s = s.replace(/^0+/, '');
    s = `+${defaultCountryCode}${s}`;
  }
  return /^\+[1-9][0-9]{6,14}$/.test(s) ? s : null;
}

export function slugify(text: string): string {
  return (
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9؀-ۿ]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 200) || 'item'
  );
}

export const formatMoney = (cents: number, currency = 'USD') =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);

/** Keyset cursor: opaque to clients, base64url JSON */
export const encodeCursor = (v: unknown): string => Buffer.from(JSON.stringify(v)).toString('base64url');
export function decodeCursor<T>(c: string | undefined): T | null {
  if (!c) return null;
  try {
    return JSON.parse(Buffer.from(c, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export const toInt = (v: unknown): number => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0));
