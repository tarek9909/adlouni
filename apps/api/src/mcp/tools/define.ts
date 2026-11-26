import { z } from 'zod';
import type { StaffContext } from '../../types.ts';
import type { AdminApi } from '../bridge.ts';

/** What every tool gets: the staff member it acts for and a client for the admin routes. */
export interface ToolContext {
  staff: StaffContext;
  api: AdminApi;
  /** Public address of this API as the caller reached it, for links a person opens in a browser */
  publicOrigin: string;
  /** true when the server may read files from its own disk (local testing only) */
  localFiles: boolean;
}

export type ContentBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

/** Returned by a tool that needs more than one JSON block, for example photos Claude should look at. */
export class Blocks {
  constructor(public readonly content: ContentBlock[]) {}
}

export interface ToolDef<S extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: S;
  /** true: only reads. */
  readOnly?: boolean;
  /** true: overwrites or removes something that existed (clients ask before running these). */
  destructive?: boolean;
  /** Only offered when the server may read local files */
  localOnly?: boolean;
  run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<unknown>;
}

export function defineTool<S extends z.ZodRawShape>(def: ToolDef<S>): ToolDef {
  return def as unknown as ToolDef;
}

/* ------------------------------ shared field types ------------------------------ */

export const id = z.number().int().positive();
export const cents = z.number().int();
export const isoDate = z.string().describe('ISO 8601 date-time, for example 2026-12-01T00:00:00+02:00');
export const cursor = z.string().optional().describe('nextCursor from the previous page');
export const limit = (def = 25, max = 100) => z.number().int().min(1).max(max).optional().describe(`Rows per page (default ${def}, max ${max})`);

/** Drops undefined values so "not sent" never overwrites a field; null is kept because it means "clear". */
export function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export const isEmpty = (o: object) => Object.keys(o).length === 0;

/** Runs a read that may be refused for this staff member and reports the refusal in place of the data. */
export async function settle<T>(p: Promise<T>): Promise<T | { unavailable: string }> {
  try {
    return await p;
  } catch (e) {
    return { unavailable: e instanceof Error ? e.message : 'Not available.' };
  }
}
