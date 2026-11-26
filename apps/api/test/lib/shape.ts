/**
 * Response shapes: the keys and value types each endpoint returns, merged over every
 * response the tests saw. Compared with test/contract/shapes.json so a renamed, removed or
 * retyped field fails the run before a screen breaks on it.
 */
export type Shape = { t: string[]; keys?: Record<string, Shape>; req?: string[]; items?: Shape };

export function shapeOf(v: unknown): Shape {
  if (v === null) return { t: ['null'] };
  if (Array.isArray(v)) {
    const s: Shape = { t: ['array'] };
    for (const x of v) s.items = s.items ? merge(s.items, shapeOf(x)) : shapeOf(x);
    return s;
  }
  if (typeof v === 'object') {
    const keys: Record<string, Shape> = {};
    for (const [k, x] of Object.entries(v as object)) keys[k] = shapeOf(x);
    return { t: ['object'], keys, req: Object.keys(keys).sort() };
  }
  return { t: [typeof v] };
}

export function merge(a: Shape, b: Shape): Shape {
  const t = [...new Set([...a.t, ...b.t])].sort();
  const out: Shape = { t };
  if (a.keys || b.keys) {
    out.keys = {};
    for (const k of new Set([...Object.keys(a.keys ?? {}), ...Object.keys(b.keys ?? {})])) {
      const x = a.keys?.[k];
      const y = b.keys?.[k];
      out.keys[k] = x && y ? merge(x, y) : (x ?? y)!;
    }
    // a key is required only when every object response had it
    out.req = a.req && b.req ? a.req.filter((k) => b.req!.includes(k)) : (a.req ?? b.req);
  }
  if (a.items || b.items) out.items = a.items && b.items ? merge(a.items, b.items) : (a.items ?? b.items);
  return out;
}

/** Breaking differences only: a field that was always there is gone, or a value has a type the contract never had. */
export function breaking(base: Shape, now: Shape, at = ''): string[] {
  const out: string[] = [];
  // a field only ever seen as null has no known type yet: its first real value is not a break
  if (base.t.length === 1 && base.t[0] === 'null') return out;
  const extra = now.t.filter((x) => !base.t.includes(x));
  if (extra.length) out.push(`${at || '(body)'}: now ${extra.join('|')}, contract says ${base.t.join('|')}`);
  if (base.keys && now.keys) {
    for (const k of base.req ?? []) if (!(now.req ?? []).includes(k) && now.keys[k] === undefined) out.push(`${at}.${k}: missing (always present before)`);
    for (const [k, s] of Object.entries(now.keys)) if (base.keys[k]) out.push(...breaking(base.keys[k], s, `${at}.${k}`));
  }
  if (base.items && now.items) out.push(...breaking(base.items, now.items, `${at}[]`));
  return out;
}

export function added(base: Shape, now: Shape, at = ''): string[] {
  const out: string[] = [];
  for (const [k, s] of Object.entries(now.keys ?? {})) {
    if (!base.keys?.[k]) out.push(`${at}.${k}`);
    else out.push(...added(base.keys[k], s, `${at}.${k}`));
  }
  if (base.items && now.items) out.push(...added(base.items, now.items, `${at}[]`));
  return out;
}
