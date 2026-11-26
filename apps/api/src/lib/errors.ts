import { z } from 'zod';

/** One error shape for every response: { error: { code, message, details? } } (TRD section 7) */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Please sign in.') => new AppError(401, 'unauthorized', message);
export const forbidden = (message = "You don't have access to this.", code = 'forbidden_area') => new AppError(403, code, message);
export const notFound = (what = 'Record') => new AppError(404, 'not_found', `${what} not found.`);
export const conflict = (message: string, code = 'conflict', details?: unknown) => new AppError(409, code, message, details);
export const preconditionFailed = () =>
  new AppError(412, 'stale_record', 'This was changed by someone else. Reload to see the latest version.');
export const unprocessable = (code: string, message: string, details?: unknown) => new AppError(422, code, message, details);

/**
 * Schema for partial edits: every field optional and NO defaults. (`.partial()` keeps
 * `.default()`s, so an edit that leaves a field out would silently reset it.)
 */
export function patchOf<T extends z.ZodObject>(schema: T): z.ZodType<Partial<z.output<T>>> {
  const shape: Record<string, z.ZodType> = {};
  for (const [k, v] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
    shape[k] = (v instanceof z.ZodDefault ? (v.unwrap() as z.ZodType) : v).optional();
  }
  return z.object(shape) as unknown as z.ZodType<Partial<z.output<T>>>;
}

/** Validates input with a Zod schema; failures become 400 validation_failed with field details. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  throw new AppError(
    400,
    'validation_failed',
    'Some fields are not valid.',
    r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}
