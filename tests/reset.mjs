// Rebuilds the e2e database from scratch: schema, roles, sample catalogue and demo photos.
// The photos take minutes to draw, so the finished database and photos are cached in
// tests/.e2e-cache, keyed on everything that shapes them; later resets restore that copy in seconds.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const api = at('apps/api');
const media = at('tests/.e2e-media');
const inputs = [
  ...readdirSync(at('db/migrations')).sort().map((f) => `db/migrations/${f}`),
  'db/roles.sql',
  'apps/api/src/db/seed.ts',
  'apps/api/src/lib/images.ts',
  'apps/api/scripts/e2e-reset.ts',
  'apps/api/scripts/seed-demo-media.ts',
  'apps/api/src/db/seed-home-media.ts',
];
const h = createHash('sha256');
for (const f of inputs) h.update(f).update(readFileSync(at(f)));
const cache = at(`tests/.e2e-cache/${h.digest('hex').slice(0, 16)}`);

const t = Date.now();
const run = (s) => execSync(`npx tsx --env-file=../../tests/e2e.env ${s}`, { cwd: api, stdio: 'inherit' });
rmSync(media, { recursive: true, force: true });
if (existsSync(`${cache}/dump.sql`) && !process.argv.includes('--rebuild')) {
  run(`scripts/e2e-reset.ts "${cache}/dump.sql"`);
  if (existsSync(`${cache}/media`)) cpSync(`${cache}/media`, media, { recursive: true });
} else {
  run('scripts/e2e-reset.ts');
  run('scripts/seed-demo-media.ts');
  // the home page's banner video, still image and story photos (docs/home-dynamic-plan.md §7)
  run('src/db/seed-home-media.ts');
  rmSync(at('tests/.e2e-cache'), { recursive: true, force: true });
  mkdirSync(cache, { recursive: true });
  const dump = execSync('docker exec adlouni-mysql-testall mysqldump -uroot -pe2eroot --default-character-set=utf8mb4 --single-transaction --skip-comments --no-tablespaces adlouni', { maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
  writeFileSync(`${cache}/dump.sql`, `SET NAMES utf8mb4;\n${dump}`);
  if (existsSync(media)) cpSync(media, `${cache}/media`, { recursive: true });
}
// the cached copy keeps the dates it was made with: put the demo sale back to "started an hour
// ago, ends in 5 days" so the store looks the same whatever day the tests run
execSync(
  `docker exec adlouni-mysql-testall mysql -uroot -pe2eroot adlouni -e "UPDATE promotions SET starts_at = UTC_TIMESTAMP(3) - INTERVAL 1 HOUR, ends_at = UTC_TIMESTAMP(3) + INTERVAL 5 DAY, is_paused = 0 WHERE name = 'Demo: jackets 20%'"`,
  { stdio: ['ignore', 'ignore', 'ignore'] },
);
console.log(`e2e data ready in ${((Date.now() - t) / 1000).toFixed(1)} s`);
