/**
 * Every route the API serves, read from the source (src/app.ts mounts + each module's
 * `xRouter.get('/path'` lines), so a new endpoint shows up here without anyone listing it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string; // full path, e.g. /api/v1/admin/products/:id
  file: string;
  line: number;
  params: number;
  re: RegExp;
}

const SRC = join(import.meta.dirname, '../../src');

function mounts(): Record<string, string> {
  const app = readFileSync(join(SRC, 'app.ts'), 'utf8');
  const m: Record<string, string> = { storeRouter: '/api/v1', seoRouter: '' };
  for (const [, at, name] of app.matchAll(/admin\.use\('([^']+)', (\w+Router)\)/g)) m[name!] = `/api/v1/admin${at === '/' ? '' : at}`;
  // other public routers mounted on the store router (the unsubscribe link)
  for (const [, name] of app.matchAll(/store\.use\((\w+Router)\)/g)) m[name!] = '/api/v1';
  return m;
}

let cached: Route[] | undefined;
export function allRoutes(): Route[] {
  if (cached) return cached;
  const base = mounts();
  const out: Route[] = [];
  for (const file of readdirSync(join(SRC, 'modules'))) {
    const lines = readFileSync(join(SRC, 'modules', file), 'utf8').split('\n');
    lines.forEach((text, i) => {
      const m = /^(\w+Router)\.(get|post|patch|put|delete)\(\s*'([^']*)'/.exec(text);
      if (!m) return;
      const prefix = base[m[1]!];
      if (prefix === undefined) throw new Error(`${file}:${i + 1}: ${m[1]} is not mounted in app.ts`);
      const path = (prefix + (m[3] === '/' ? '' : m[3]!)) || '/';
      const re = new RegExp(`^${path.replace(/[.]/g, '\.').replace(/:\w+/g, '[^/]+')}$`);
      out.push({ method: m[2]!.toUpperCase() as Route['method'], path, file, line: i + 1, params: (path.match(/:\w+/g) ?? []).length, re });
    });
  }
  cached = out;
  return out;
}

/** The route a request was served by; literal paths win over parameters (/orders/count before /orders/:id). */
export function routeFor(method: string, url: string): Route | undefined {
  const path = url.split('?')[0]!.replace(/\/$/, '') || '/';
  return allRoutes()
    .filter((r) => r.method === method && r.re.test(path))
    .sort((a, b) => a.params - b.params)[0];
}
