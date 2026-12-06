/**
 * Short-lived upload links. A chat cannot hand a file to the store, so a tool gives the
 * person a link instead; the files then travel from their browser straight to the store.
 * The link is a signed statement of what it may do (add photos to one product, or set the
 * picture of one home slide, for one staff member, until a time), so nothing is stored for it.
 *
 * The signing key is derived from a secret the server already has (UPLOAD_LINK_SECRET, else
 * SETTINGS_SECRET, else MCP_DEV_TOKEN), so links keep working across restarts and deploys.
 * Only with none of them set (a bare dev setup) is it random, and links end with the process.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.ts';

export const UPLOAD_LINK_MINUTES = 15;

const secret = config.UPLOAD_LINK_SECRET ?? config.SETTINGS_SECRET ?? config.MCP_DEV_TOKEN;
// a separate key for this one purpose, so the secret itself is never used to sign anything here
const KEY = secret ? createHmac('sha256', secret).update('adlouni upload links v1').digest() : randomBytes(32);
export const uploadLinksSurviveRestart = Boolean(secret);

/** The fields of a new home slide, carried inside its link (the slide is made when the picture arrives). */
export interface NewSlide {
  placement?: 'carousel' | 'banner';
  title: string;
  text?: string | null;
  buttonText?: string | null;
  linkUrl?: string | null;
  promotionId?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
}

export type UploadTarget =
  | { kind: 'product'; productId: number; colourId: number | null }
  /** slideId set: replace that slide's picture; slideId null: create the slide in `slide` */
  | { kind: 'slide'; slideId: number | null; slide?: NewSlide };

export type UploadLink = UploadTarget & {
  staffId: number;
  /** epoch ms */
  exp: number;
};

const sign = (payload: string) => createHmac('sha256', KEY).update(payload).digest('base64url');

export function createUploadLink(target: UploadTarget, staffId: number): { token: string; expiresAt: Date } {
  const link: UploadLink = { ...target, staffId, exp: Date.now() + UPLOAD_LINK_MINUTES * 60_000 };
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
    if (link.kind !== 'product' && link.kind !== 'slide') return null;
    return link.exp > Date.now() ? link : null;
  } catch {
    return null;
  }
}

/*
 * A new-slide link creates one slide: once used it is spent, so sending the form twice (a
 * refresh, a double tap) does not make two slides. Kept in memory until the link would have
 * expired anyway; after a restart a spent link could be used once more within its 15 minutes.
 */
const spent = new Map<string, number>();
const tokenId = (token: string) => createHash('sha256').update(token).digest('base64url');

export function isSpent(token: string): boolean {
  const now = Date.now();
  for (const [k, exp] of spent) if (exp < now) spent.delete(k);
  return spent.has(tokenId(token));
}

export function markSpent(token: string, exp: number): void {
  spent.set(tokenId(token), exp);
}

/** The slide could not be made (for example an unreadable picture): the link may be used again. */
export function unmarkSpent(token: string): void {
  spent.delete(tokenId(token));
}
