/**
 * Run after every test file (global teardown): fails the run when an endpoint was never
 * answered successfully by a test, or when a response shape broke the contract in
 * test/contract/shapes.json. UPDATE_CONTRACT=1 accepts the current shapes as the new contract.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CALLS_FILE } from './calls.ts';
import { allRoutes, routeFor } from './routes.ts';
import { added, breaking, merge, type Shape } from './shape.ts';

/** Endpoints with no success-path test, and why that is acceptable. Keep this list short. */
export const NOT_COVERED: Record<string, string> = {
  // answers 301 (only answers under 300 count above); test/storefront-changes.test.ts checks the redirect
  'GET /shop': 'redirect to the home page',
  // answers 301 to /about; test/restyle.test.ts checks the redirect
  'GET /pages/about-us': 'redirect to the About us page',
};

const CONTRACT = join(import.meta.dirname, '../contract/shapes.json');

export function checkCoverage(): string[] {
  if (!existsSync(CALLS_FILE)) return ['no requests were recorded'];
  const ok = new Set<string>();
  const shapes: Record<string, Shape> = {};
  for (const line of readFileSync(CALLS_FILE, 'utf8').split('\n')) {
    if (!line) continue;
    const c = JSON.parse(line) as { m: string; url: string; s: number; shape: Shape | null };
    const r = routeFor(c.m, c.url);
    if (!r || c.s >= 300) continue;
    const key = `${r.method} ${r.path}`;
    ok.add(key);
    if (c.shape) shapes[key] = shapes[key] ? merge(shapes[key], c.shape) : c.shape;
  }
  const problems: string[] = [];
  const total = allRoutes().length;
  const missing = allRoutes().filter((r) => !ok.has(`${r.method} ${r.path}`) && !NOT_COVERED[`${r.method} ${r.path}`]);
  for (const r of missing) problems.push(`no passing test calls ${r.method} ${r.path}  (src/modules/${r.file}:${r.line})`);
  console.log(`\nroute coverage: ${total - missing.length}/${total} endpoints answered successfully by a test`);

  const sorted = Object.fromEntries(Object.entries(shapes).sort(([a], [b]) => a.localeCompare(b)));
  if (process.env.UPDATE_CONTRACT === '1' || !existsSync(CONTRACT)) {
    writeFileSync(CONTRACT, `${JSON.stringify(sorted, null, 1)}\n`);
    console.log(`response contract written for ${Object.keys(sorted).length} endpoints`);
  } else {
    const base = JSON.parse(readFileSync(CONTRACT, 'utf8')) as Record<string, Shape>;
    const notes: string[] = [];
    for (const [k, s] of Object.entries(sorted)) {
      if (!base[k]) {
        notes.push(`${k}: new endpoint in the contract`);
        continue;
      }
      for (const b of breaking(base[k], s)) problems.push(`contract: ${k} ${b}`);
      for (const a of added(base[k], s)) notes.push(`${k} added ${a}`);
    }
    console.log(`response contract: ${Object.keys(sorted).length} endpoints checked against test/contract/shapes.json`);
    if (notes.length) console.log(`  not breaking (run with UPDATE_CONTRACT=1 to record):\n  ${notes.join('\n  ')}`);
  }
  return problems;
}
