// Fresh data for the speed benchmark, on its own database server (adlouni-mysql-perf, port 33065).
// A busy demo store: schema, roles, owner, then seed-showcase.ts replays ~4 months of trading
// through the real services at SHOWCASE_SCALE times the demo store's order rate, with plain
// placeholder photos. The result is cached in perf/.cache (keyed on the seed scripts), so
// later resets restore it in seconds (and apply any migration added since).
//   node perf/reset.mjs [--rebuild]
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const SCALE = process.env.SHOWCASE_SCALE ?? '8';
const api = at('apps/api');
const media = at('perf/.media');
// migrations are left out on purpose: a restore applies any migration newer than the dump
const inputs = [
  'apps/api/src/db/seed.ts',
  'apps/api/scripts/seed-showcase.ts',
  'apps/api/scripts/showcase/catalog.ts',
  'apps/api/scripts/showcase/people.ts',
  'perf/lib/reset-db.ts',
];
const h = createHash('sha256').update(SCALE);
for (const f of inputs) h.update(f).update(readFileSync(at(f)));
const cache = at(`perf/.cache/${h.digest('hex').slice(0, 16)}`);

const t = Date.now();
const env = `--env-file=${at('perf/perf.env')}`;
const run = (s, extra = {}) => execSync(`npx tsx ${env} ${s}`, { cwd: api, stdio: 'inherit', env: { ...process.env, ...extra } });
rmSync(media, { recursive: true, force: true });
if (existsSync(`${cache}/dump.sql`) && !process.argv.includes('--rebuild')) {
  run(`../../perf/lib/reset-db.ts "${cache}/dump.sql"`);
  cpSync(`${cache}/media`, media, { recursive: true });
} else {
  run('../../perf/lib/reset-db.ts');
  run(`scripts/seed-showcase.ts --photos "${at('perf/.photos')}"`, { SHOWCASE_SCALE: SCALE });
  rmSync(at('perf/.cache'), { recursive: true, force: true });
  mkdirSync(cache, { recursive: true });
  const dump = execSync('docker exec adlouni-mysql-perf mysqldump -uroot -pe2eroot --default-character-set=utf8mb4 --single-transaction --skip-comments --no-tablespaces adlouni', { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] });
  writeFileSync(`${cache}/dump.sql`, `SET NAMES utf8mb4;\n${dump}`);
  cpSync(media, `${cache}/media`, { recursive: true });
}
console.log(`perf data ready in ${((Date.now() - t) / 1000).toFixed(1)} s`);
