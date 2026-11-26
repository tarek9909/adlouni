/**
 * Short-lived photo upload links. A chat cannot hand a file to the store, so a tool
 * gives the person a link instead; the photos then travel from their browser straight
 * to the store. The link is a signed statement of what it may do (add photos to one
 * product, for one staff member, until a time), so nothing has to be stored for it.
 *
 * The signing key lives in memory only: links stop working when the API restarts.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const KEY = randomBytes(32);
export const UPLOAD_LINK_MINUTES = 15;

export interface UploadLink {
  productId: number;
  staffId: number;
  colourId: number | null;
  /** epoch ms */
  exp: number;
}

const sign = (payload: string) => createHmac('sha256', KEY).update(payload).digest('base64url');

export function createUploadLink(productId: number, staffId: number, colourId: number | null = null): { token: string; expiresAt: Date } {
  const link: UploadLink = { productId, staffId, colourId, exp: Date.now() + UPLOAD_LINK_MINUTES * 60_000 };
  const payload = Buffer.from(JSON.stringify(link)).toString('base64url');
  return { token: `${payload}.${sign(payload)}`, expiresAt: new Date(link.exp) };
}

/** The link's contents, or null when it is forged, damaged or expired. */
export function readUploadLink(token: string): UploadLink | null {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const link = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as UploadLink;
    return link.exp > Date.now() ? link : null;
  } catch {
    return null;
  }
}
