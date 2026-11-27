// One command for every automated check: npm run test:all
//   --only=typecheck,unit,...   run some layers (names below)
//   --once                      browser suites once instead of twice
//   --servers-only              rebuild the e2e data, start the API, dashboard and store on the e2e ports, and keep them up
// Writes tests/report/index.html (and summary.json) with every layer's result and timing.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ADMIN_URL, API_URL, ENV, STORE_URL } from './lib/env.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const repeat = args.includes('--once') ? 1 : 2;
const reportDir = at('tests/report');
mkdirSync(reportDir, { recursive: true });

const pw = (suite, cwd, extra = '') => ({
  cmd: `npx playwright test --repeat-each=${repeat} --retries=0 --reporter=list,html ${extra}`,
  cwd,
  env: { PLAYWRIGHT_HTML_OUTPUT_DIR: `${reportDir}/${suite}`, PLAYWRIGHT_HTML_OPEN: 'never' },
  needsServers: true,
});

/** Every layer, in the order it runs. Browser suites run twice with no retries, so a flaky test fails. */
const LAYERS = [
  { name: 'typecheck', title: 'Type check (all workspaces)', cmd: 'npm run typecheck', cwd: root },
  // the API suite uses test:all's own database server, 33064 (rebuilt for the browser suites right
  // after), so it never drops a database another session's tests are using on 33062 or 33063
  { name: 'unit', title: 'Unit and API integration tests (Vitest), route coverage and response contract', cmd: 'npm test', cwd: root, env: { TEST_DB_PORT: '33064' } },
  { name: 'bundle', title: 'Production builds and bundle budgets', cmd: 'npm run build -w @adlouni/admin && npm run build -w @adlouni/store', cwd: root },
  { name: 'speed', title: 'Request speed (store and dashboard under 100 ms)', cmd: `node scripts/time-store.mjs ${API_URL} && node scripts/time-admin.mjs ${API_URL}`, cwd: at('apps/api'), needsServers: true },
  { name: 'admin', title: 'Dashboard browser tests (desktop, tablet, phone)', ...pw('admin', at('apps/admin')) },
  { name: 'store', title: 'Store browser tests (desktop, tablet, phone, iPhone Safari)', ...pw('store', at('apps/store')) },
  { name: 'journeys', title: 'Whole-business journeys across dashboard and store', ...pw('journeys', at('tests')) },
  { name: 'load', title: 'Load test (50 shoppers at once, no errors, nothing oversold)', cmd: `npx tsx --env-file=../../tests/e2e.env scripts/e2e-load.ts`, cwd: at('apps/api'), needsServers: true },
  { name: 'ssr', title: 'Store pages drawn by the server (readable without JavaScript, taken over with no mismatch)', cmd: 'npm run build -w @adlouni/store && node tests/ssr-check.mjs', cwd: root, needsServers: true },
  { name: 'lighthouse', title: 'Phone speed of the store build (Lighthouse: main content shown, no layout jumping)', cmd: 'node lighthouse.mjs', cwd: at('tests'), env: { LH_NO_BUILD: '1' }, needsServers: true },
];

const children = [];
function startServer(name, cmd, cwd, env) {
  const c = spawn(cmd, { cwd, env: { ...process.env, ...env }, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  c.stdout.on('data', (d) => (log = (log + d).slice(-4000)));
  c.stderr.on('data', (d) => (log = (log + d).slice(-4000)));
  children.push({ name, c, log: () => log });
  return c;
}
async function waitFor(url, name) {
  for (let i = 0; i < 480; i++) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const ch = children.find((x) => x.name === name);
  throw new Error(`${name} did not start at ${url}\n${ch?.log() ?? ''}`);
}
function stopServers() {
  for (const { c } of children) {
    if (c.exitCode !== null) continue;
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F'], { stdio: 'ignore' });
    else c.kill('SIGTERM');
  }
}
// stop the servers however this script ends (Ctrl+C, a kill, a crash), so no orphan keeps a port
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) {
  process.on(sig, () => {
    stopServers();
    process.exit(130);
  });
}
process.on('exit', stopServers);
process.on('uncaughtException', (e) => {
  console.error(e);
  stopServers();
  process.exit(1);
});

let serversUp = false;
async function servers() {
  if (serversUp) return;
  console.log('\n▶ e2e data: fresh database, sample catalogue and photos');
  const r = spawnSync('node reset.mjs', { cwd: at('tests'), shell: true, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('e2e reset failed');
  const appEnv = (port) => ({ PORT: port, API_URL });
  // every request the browser suites, journeys and the load test make goes to perf/logs/<PERF_RUN>.jsonl (perf/GOAL.md)
  const perfRun = `testall-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  startServer('api', 'npx tsx --env-file=../../tests/e2e.env src/server.ts', at('apps/api'), { PERF_LOG: '1', PERF_RUN: perfRun });
  console.log(`  request log: perf/logs/${perfRun}.jsonl (check it: node perf/check.mjs perf/logs/${perfRun}.jsonl)`);
  startServer('admin', 'npx vite', at('apps/admin'), appEnv(ENV.ADMIN_PORT));
  startServer('store', 'npx vite', at('apps/store'), appEnv(ENV.STORE_PORT));
  await Promise.all([waitFor(`${API_URL}/api/v1/health`, 'api'), waitFor(ADMIN_URL, 'admin'), waitFor(STORE_URL, 'store')]);
  console.log(`  API ${API_URL}  dashboard ${ADMIN_URL}  store ${STORE_URL}`);
  serversUp = true;
}

function run(layer) {
  return new Promise((resolve) => {
    const c = spawn(layer.cmd, { cwd: layer.cwd, env: { ...process.env, ...(layer.env ?? {}) }, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const tee = (d) => {
      process.stdout.write(d);
      out += d;
    };
    c.stdout.on('data', tee);
    c.stderr.on('data', tee);
    c.on('close', (code) => resolve({ code, out }));
  });
}

if (args.includes('--servers-only')) {
  await servers();
  console.log('e2e servers are up; Ctrl+C stops them');
  await new Promise(() => {});
}

const results = [];
const started = Date.now();
for (const layer of LAYERS) {
  if (only && !only.includes(layer.name)) continue;
  console.log(`\n▶ ${layer.title}`);
  const t = Date.now();
  let code;
  let out = '';
  try {
    if (layer.needsServers) await servers();
    ({ code, out } = await run(layer));
  } catch (e) {
    code = 1;
    out = String(e?.stack ?? e);
    console.error(out);
  }
  // the lines that say how it went (counts, coverage, timings, failures); else the last lines
  const lines = out.replace(/\x1b\[[0-9;]*m/g, '').trim().split(/\r?\n/);
  const KEY = /\b(passed|failed|flaky|skipped)\b|Tests {2}|Test Files|route coverage|response contract|endpoints? (under|over) 100 ms|budget|ms median|p95|orders placed|load test passed|phone speed|FAILED|main content|layout shift|error TS|^\s+\d+\) /;
  const key = lines.filter((l) => KEY.test(l) && !/^\s*\[WebServer\]/.test(l));
  const tail = (key.length ? key.slice(0, 60) : lines.slice(-12)).join('\n');
  results.push({ name: layer.name, title: layer.title, ok: code === 0, seconds: Math.round((Date.now() - t) / 100) / 10, tail, html: ['admin', 'store', 'journeys'].includes(layer.name) ? `${layer.name}/index.html` : null });
  console.log(code === 0 ? `✔ ${layer.title}` : `✘ ${layer.title} (exit ${code})`);
}
stopServers();

const total = Math.round((Date.now() - started) / 1000);
const failed = results.filter((r) => !r.ok);
writeFileSync(`${reportDir}/summary.json`, JSON.stringify({ at: new Date().toISOString(), repeat, total, results }, null, 2));
const esc = (s) => s.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
writeFileSync(
  `${reportDir}/index.html`,
  `<!doctype html><meta charset="utf-8"><title>Adlouni test report</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:40px auto;padding:0 20px;color:#1a1a1a}h1{font-size:24px}
.row{border:1px solid #ddd;border-radius:6px;margin:12px 0;padding:12px 16px}.ok{border-left:6px solid #2e7d32}.bad{border-left:6px solid #c62828}
pre{background:#f6f6f4;padding:10px;overflow:auto;font-size:12px;max-height:320px}.meta{color:#666;font-size:13px}</style>
<h1>${failed.length ? `${failed.length} of ${results.length} layers failed` : `All ${results.length} layers passed`}</h1>
<p class="meta">${new Date().toLocaleString()} · ${total} s · browser suites run ${repeat}× with no retries</p>
${results.map((r) => `<div class="row ${r.ok ? 'ok' : 'bad'}"><b>${r.ok ? '✔' : '✘'} ${esc(r.title)}</b> <span class="meta">${r.seconds} s${r.html ? ` · <a href="${r.html}">details, traces and screenshots</a>` : ''}</span><pre>${esc(r.tail)}</pre></div>`).join('\n')}`,
);
console.log(`\n${failed.length ? `✘ ${failed.length} layer(s) failed: ${failed.map((f) => f.name).join(', ')}` : '✔ every layer passed'} in ${total} s`);
console.log(`report: ${reportDir}${process.platform === 'win32' ? '\\' : '/'}index.html`);
process.exit(failed.length ? 1 : 0);
