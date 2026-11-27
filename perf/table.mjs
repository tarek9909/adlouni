// Markdown table for perf/GOAL.md from raw request logs: one row per inventory endpoint with the
// screens that called it (from the x-screen header) and count, p50, p95, p99, max.
//   node perf/table.mjs perf/logs/<run>.jsonl [...] [--before perf/logs/<baseline>.jsonl ...]
import { readFileSync } from 'node:fs';
import { routeOf, routePatterns } from '../apps/api/src/lib/perf.ts';

const args = process.argv.slice(2);
const bi = args.indexOf('--before');
const after = (bi < 0 ? args : args.slice(0, bi)).filter((a) => !a.startsWith('--'));
const before = bi < 0 ? [] : args.slice(bi + 1);

function load(files) {
  const m = new Map();
  for (const f of files)
    for (const l of readFileSync(f, 'utf8').split('\n')) {
      if (!l.trim()) continue;
      const x = JSON.parse(l);
      const k = `${x.m === 'HEAD' ? 'GET' : x.m} ${x.route ?? routeOf(x.m, x.url)}`;
      if (!m.has(k)) m.set(k, { ms: [], screens: new Map() });
      const e = m.get(k);
      e.ms.push(x.ms);
      if (x.screen && !x.screen.startsWith('bench/')) e.screens.set(x.screen, (e.screens.get(x.screen) ?? 0) + 1);
    }
  for (const e of m.values()) e.ms.sort((a, b) => a - b);
  return m;
}
const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)] ?? 0;
const cell = (e) => (e ? `${e.ms.length} | ${pct(e.ms, 50).toFixed(1)} | ${pct(e.ms, 95).toFixed(1)} | ${pct(e.ms, 99).toFixed(1)} | **${e.ms.at(-1).toFixed(1)}**` : '– | – | – | – | –');
const A = load(after);
const B = before.length ? load(before) : null;
const keys = routePatterns().map((p) => `${p.method} ${p.path}`);
console.log(B ? '| endpoint | screens | before: n | p50 | p95 | p99 | max | after: n | p50 | p95 | p99 | max |' : '| endpoint | screens | n | p50 | p95 | p99 | max |');
console.log(B ? '|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|' : '|---|---|--:|--:|--:|--:|--:|');
for (const k of keys) {
  const a = A.get(k);
  const screens = [...new Set([...(a?.screens.keys() ?? []), ...(B?.get(k)?.screens.keys() ?? [])])].sort().join(', ') || '–';
  console.log(`| \`${k}\` | ${screens} | ${B ? `${cell(B.get(k))} | ` : ''}${cell(a)} |`);
}
