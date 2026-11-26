/**
 * Optimistic concurrency for admin edits (frontend plan section 8):
 * responses carry ETag: W/"<updated_at in ms>"; a PATCH with If-Match that no
 * longer matches gets 412 stale_record instead of silently overwriting.
 */
import type { Request, Response } from 'express';
import { preconditionFailed } from './errors.ts';

export const etagOf = (updatedAt: Date): string => `W/"${updatedAt.getTime()}"`;

export function setEtag(res: Response, updatedAt: Date): void {
  res.setHeader('ETag', etagOf(updatedAt));
}

/** Throws 412 when the client sent If-Match and the record has changed since. */
export function checkIfMatch(req: Request, currentUpdatedAt: Date): void {
  const header = req.get('If-Match');
  if (!header || header === '*') return;
  const wanted = header.split(',').map((s) => s.trim());
  if (!wanted.includes(etagOf(currentUpdatedAt))) throw preconditionFailed();
}

/** Same check for a value passed in the body (expectedUpdatedAt) */
export function checkExpectedVersion(expected: string | undefined, currentUpdatedAt: Date): void {
  if (expected && new Date(expected).getTime() !== currentUpdatedAt.getTime()) throw preconditionFailed();
}
