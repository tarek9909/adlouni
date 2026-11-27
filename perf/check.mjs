// Reads raw request logs (perf/logs/*.jsonl, one line per request, written by the API with
// PERF_LOG=1) and checks the goal in perf/GOAL.md: every request under 50 ms, no errors, every
// inventory endpoint present. Prints per endpoint and per screen: count, p50, p95, p99, max,
// requests >= 50 ms, and every one of those slow lines. Exits 1 when the goal is not met.
//   node perf/check.mjs perf/logs/<run>.jsonl [more.jsonl ...] [--html perf/report.html] [--limit 50] [--no-inventory]
import { readFileSync, writeFileSync } from 'node:fs';
import { routeOf, routePatterns } from '../apps/api/src/lib/perf.ts';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args.splice(i, 2)[1];
};
const html = opt('--html');
const LIMIT = Number(opt('--limit') ?? 50);
const noInventory = args.includes('--no-inventory');
const files = args.filter((a) => !a.startsWith('--'));
if (!files.length) {
  console.error('usage: node perf/check.mjs <log.jsonl> [...]');
  process.exit(2);
}

// approved exceptions (perf/GOAL.md): only the time outside the excluded step counts for these routes
const exceptions = JSON.parse(readFileSync(new URL('./exceptions.json', import.meta.url), 'utf8')).filter((e) => e.approved);
const exRoutes = new Map(exceptions.map((e) => [e.route, e]));

const lines = [];
let bad = 0;
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  text.split('\n').forEach((l, i) => {
    if (!l.trim()) return;
    try {
      const x = JSON.parse(l);
      // a client log (perf/bench.mjs) has no route: match it the way the API does
      lines.push({ ...x, route: x.route ?? routeOf(x.m, x.url), file: f, line: i + 1 });
    } catch {
      bad++;
    }
  });
}

const key = (r) => `${r.m === 'HEAD' ? 'GET' : r.m} ${r.route}`;
const counted = (r) => (exRoutes.has(key(r)) ? r.ms - (r.exMs ?? 0) : r.ms);
const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.ceil((p / 100) * xs.length) - 1)] ?? 0;
function stats(rows) {
  const ms = rows.map(counted).sort((a, b) => a - b);
  const slow = rows.filter((r) => counted(r) >= LIMIT);
  const errors = rows.filter((r) => r.s === 0 || r.s >= 500);
  return { n: rows.length, p50: pct(ms, 50), p95: pct(ms, 95), p99: pct(ms, 99), max: ms.at(-1) ?? 0, slow, errors, q: rows.reduce((m, r) => Math.max(m, r.q ?? 0), 0), dbMs: pct(rows.map((r) => r.dbMs ?? 0).sort((a, b) => a - b), 99) };
}
const group = (by) => {
  const m = new Map();
  for (const r of lines) {
    const k = by(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.entries()].map(([k, rows]) => ({ k, ...stats(rows) })).sort((a, b) => b.max - a.max);
};
const byEndpoint = group(key);
const byScreen = group((r) => r.screen ?? '(no screen header)');
const all = stats(lines);

const inventory = noInventory ? [] : routePatterns().map((p) => `${p.method} ${p.path}`);
const seen = new Set(byEndpoint.map((e) => e.k));
const missing = inventory.filter((k) => !seen.has(k));
const unmatched = byEndpoint.filter((e) => /unmatched /.test(e.k));

const f1 = (x) => x.toFixed(1).padStart(7);
const table = (title, rows) => {
  console.log(`\n${title}\n${'count'.padStart(7)} ${'p50'.padStart(7)} ${'p95'.padStart(7)} ${'p99'.padStart(7)} ${'max'.padStart(7)} ${'>=' + LIMIT}`.padEnd(0) + '  q  name');
  for (const r of rows) console.log(`${String(r.n).padStart(7)} ${f1(r.p50)} ${f1(r.p95)} ${f1(r.p99)} ${f1(r.max)} ${String(r.slow.length).padStart(4)} ${String(r.q).padStart(3)}  ${r.slow.length ? '✘' : '✔'} ${r.k}`);
};
console.log(`${lines.length} requests in ${files.length} file(s)${bad ? `, ${bad} unreadable lines` : ''}; limit ${LIMIT} ms`);
table('per endpoint (slowest first)', byEndpoint);
table('per screen (slowest first)', byScreen);

const slowLines = lines.filter((r) => counted(r) >= LIMIT).sort((a, b) => b.ms - a.ms);
if (slowLines.length) {
  console.log(`\nevery request >= ${LIMIT} ms (${slowLines.length}), slowest first:`);
  for (const r of slowLines) console.log(`  ${r.file}:${r.line}  ${JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'file' && k !== 'line')))}`);
}
const errorLines = lines.filter((r) => r.s === 0 || r.s >= 500);
if (errorLines.length) {
  console.log(`\nerrors (status 0 or 5xx): ${errorLines.length}`);
  for (const r of errorLines.slice(0, 50)) console.log(`  ${r.file}:${r.line}  ${r.m} ${r.url} -> ${r.s}`);
}
if (missing.length) console.log(`\ninventory endpoints missing from the log (${missing.length}):\n  ${missing.join('\n  ')}`);
if (unmatched.length) console.log(`\nrequests to no known route: ${unmatched.map((u) => `${u.k} (${u.n})`).join(', ')}`);
if (exceptions.length) console.log(`\napproved exceptions (only time outside the named step counts): ${exceptions.map((e) => `${e.route} [${e.step}]`).join('; ')}`);

const ok = !slowLines.length && !errorLines.length && !missing.length && lines.length > 0 && !bad;
console.log(`\n${ok ? '✔' : '✘'} ${lines.length} requests, slowest ${all.max.toFixed(1)} ms (${slowLines[0] ? `${slowLines[0].m} ${slowLines[0].url}` : byEndpoint[0]?.k ?? '-'}), ${slowLines.length} >= ${LIMIT} ms, ${errorLines.length} errors, ${missing.length} inventory endpoints missing`);

if (html) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const rowsHtml = (rows) =>
    rows
      .map((r) => `<tr class="${r.slow.length || r.errors.length ? 'bad' : 'ok'}"><td>${r.slow.length || r.errors.length ? '✘' : '✔'}</td><td class="name">${esc(r.k)}</td><td>${r.n}</td><td>${r.p50.toFixed(1)}</td><td>${r.p95.toFixed(1)}</td><td>${r.p99.toFixed(1)}</td><td><b>${r.max.toFixed(1)}</b></td><td>${r.slow.length}</td><td>${r.errors.length}</td><td>${r.q}</td></tr>`)
      .join('\n');
  const head = '<tr><th></th><th>name</th><th>count</th><th>p50 ms</th><th>p95 ms</th><th>p99 ms</th><th>max ms</th><th>≥ 50 ms</th><th>errors</th><th>max queries</th></tr>';
  writeFileSync(
    html,
    `<!doctype html><meta charset="utf-8"><title>Adlouni request speed</title>
<style>:root{color-scheme:light dark}body{font:14px/1.45 system-ui,sans-serif;max-width:1180px;margin:32px auto;padding:0 20px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:28px 0 8px}.meta{color:#777}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:4px 8px;border-bottom:1px solid #8883;text-align:right}
th:nth-child(2),td.name{text-align:left;font-family:ui-monospace,monospace;font-size:12.5px}
tr.ok td:first-child{color:#2e7d32}tr.bad td{background:#c6282818}tr.bad td:first-child{color:#c62828}
.verdict{padding:10px 14px;border-radius:6px;margin:14px 0;border-left:6px solid ${ok ? '#2e7d32' : '#c62828'};background:${ok ? '#2e7d3214' : '#c6282814'}}
pre{font-size:12px;overflow:auto;max-height:420px;background:#8881;padding:10px}</style>
<h1>Request speed: every request under ${LIMIT} ms</h1>
<p class="meta">${esc(files.join(', '))} · made ${new Date().toISOString()}</p>
<div class="verdict"><b>${ok ? 'Goal met' : 'Goal not met'}</b>: ${lines.length} requests, slowest ${all.max.toFixed(1)} ms, ${slowLines.length} at or over ${LIMIT} ms, ${errorLines.length} errors, ${missing.length} inventory endpoints missing.</div>
<h2>Per endpoint</h2><table>${head}${rowsHtml(byEndpoint)}</table>
<h2>Per screen</h2><table>${head}${rowsHtml(byScreen)}</table>
${missing.length ? `<h2>Missing from the log</h2><pre>${esc(missing.join('\n'))}</pre>` : ''}
${slowLines.length ? `<h2>Every request at or over ${LIMIT} ms</h2><pre>${esc(slowLines.slice(0, 2000).map((r) => `${r.file}:${r.line} ${JSON.stringify(r)}`).join('\n'))}</pre>` : ''}`,
  );
  console.log(`report: ${html}`);
}
process.exit(ok ? 0 : 1);
