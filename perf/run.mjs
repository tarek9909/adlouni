// One measured run: fresh benchmark data, the API with PERF_LOG=1 on port 4410, the benchmark, then
// perf/check.mjs on the raw log (and on the client-side log). Exits with check.mjs's result.
//   node perf/run.mjs <run-name> [--n 1000] [--api-dir C:/path/to/apps/api]   (--api-dir: another checkout, e.g. the baseline worktree)
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const run = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--n' && args[args.indexOf(a) - 1] !== '--api-dir');
if (!run) throw new Error('usage: node perf/run.mjs <run-name> [--n 1000] [--api-dir dir]');
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const n = opt('--n', '1000');
const apiDir = opt('--api-dir', at('apps/api'));
const sh = (cmd, cwd = at('')) => spawnSync(cmd, { cwd, shell: true, stdio: 'inherit' }).status;

if (sh('node perf/reset.mjs') !== 0) process.exit(2);
const api = spawn(`npx tsx --env-file=${at('perf/perf.env')} src/server.ts`, {
  cwd: apiDir,
  shell: true,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, PERF_LOG: '1', PERF_RUN: run, PERF_DIR: at('perf/logs'), MEDIA_DIR: at('perf/.media') },
});
const stop = () => {
  if (api.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(api.pid), '/T', '/F'], { stdio: 'ignore' });
  else api.kill();
};
process.on('exit', stop);
for (let i = 0; ; i++) {
  try {
    if ((await fetch('http://127.0.0.1:4410/api/v1/health')).ok) break;
  } catch {
    /* not up yet */
  }
  if (i > 240) throw new Error('the API did not start on 4410');
  await new Promise((r) => setTimeout(r, 1000));
}
const bench = sh(`node perf/bench.mjs --n ${n} --run ${run}-client`);
stop();
await new Promise((r) => setTimeout(r, 1500)); // let the log stream flush
const server = sh(`node perf/check.mjs perf/logs/${run}.jsonl --html perf/report.html`);
const client = sh(`node perf/check.mjs perf/logs/${run}-client.client.jsonl --no-inventory`);
console.log(`\nbenchmark ${bench === 0 ? 'ok' : `exit ${bench}`}; server log ${server === 0 ? 'passes' : 'fails'}; client log ${client === 0 ? 'passes' : 'fails'}`);
process.exit(server || client || bench ? 1 : 0);
