// Waits until the machine is quiet enough to trust a timing run (perf/GOAL.md, "Machine load"):
// 200 bare `SELECT 1` round trips to the benchmark database with p50 < 1 ms and p99 < 5 ms, three
// checks in a row a minute apart. Prints each check; exits 0 when quiet.
//   node perf/quiet.mjs [--once]
import mysql from 'mysql2/promise';

const once = process.argv.includes('--once');
let good = 0;
for (;;) {
  const c = await mysql.createConnection('mysql://root:e2eroot@127.0.0.1:33065/adlouni');
  const t = [];
  for (let i = 0; i < 200; i++) {
    const s = performance.now();
    await c.query('SELECT 1');
    t.push(performance.now() - s);
  }
  await c.end();
  t.sort((a, b) => a - b);
  const p50 = t[100];
  const p99 = t[198];
  const ok = p50 < 1 && p99 < 5;
  good = ok ? good + 1 : 0;
  console.log(`${new Date().toISOString()} SELECT 1 p50 ${p50.toFixed(2)} ms p99 ${p99.toFixed(2)} ms max ${t[199].toFixed(2)} ms ${ok ? 'quiet' : 'busy'}`);
  if (once || good >= 3) process.exit(ok ? 0 : 1);
  await new Promise((r) => setTimeout(r, 60_000));
}
