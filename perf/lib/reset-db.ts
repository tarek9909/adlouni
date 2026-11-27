/**
 * Benchmark database only (port 33065): drop, create, then either restore a cached dump or
 * migrate + roles + owner and draw the placeholder photos seed-showcase.ts needs.
 * Run from apps/api by perf/reset.mjs:  npx tsx --env-file=../../perf/perf.env ../../perf/lib/reset-db.ts [dump.sql]
 */
import { existsSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import { applyRoles, migrate } from '../../apps/api/src/db/migrate.ts';

const url = process.env.DATABASE_ADMIN_URL ?? '';
if (!/:3306[56]\/adlouni$/.test(url)) throw new Error(`perf reset refuses to run against ${url.replace(/\/\/[^@]*@/, '//***@')}: only the benchmark databases on ports 33065 and 33066`);

let conn: mysql.Connection | undefined;
for (let i = 0; i < 60 && !conn; i++) {
  try {
    conn = await mysql.createConnection({ uri: url.replace(/\/adlouni$/, '/'), multipleStatements: true });
  } catch {
    await new Promise((r) => setTimeout(r, 2000));
  }
}
if (!conn) throw new Error('benchmark MySQL is not reachable on 33065: run `docker compose up -d mysql-perf` first');
await conn.query('DROP DATABASE IF EXISTS adlouni; CREATE DATABASE adlouni;');
await conn.end();
const roles = () => applyRoles(url, { api: process.env.DB_API_PASSWORD!, ro: process.env.DB_RO_PASSWORD!, migrator: process.env.DB_MIGRATOR_PASSWORD!, backup: process.env.DB_BACKUP_PASSWORD! });

const restore = process.argv[2];
if (restore) {
  const c = await mysql.createConnection({ uri: url, multipleStatements: true });
  await c.query(await readFile(restore, 'utf8'));
  await c.end();
  // a migration added after the dump was made, then the grants (roles.sql names its tables)
  await migrate(url, (m) => console.log(m));
  await roles();
  console.log('perf database restored');
  process.exit(0);
}

await migrate(url, () => {});
await roles();
const { seed } = await import('../../apps/api/src/db/seed.ts');
await seed({ ownerEmail: process.env.OWNER_EMAIL!, ownerPassword: process.env.OWNER_PASSWORD!, sampleData: false });

// plain placeholder photos, one colour per id, under the names seed-showcase.ts asks for
const dir = fileURLToPath(new URL('../.photos', import.meta.url));
mkdirSync(dir, { recursive: true });
const sharp = (await import('sharp')).default;
const { allPhotoIds } = await import('../../apps/api/scripts/showcase/catalog.ts');
for (const id of allPhotoIds()) {
  const file = `${dir}/${id}.jpg`;
  if (existsSync(file)) continue;
  let n = 0;
  for (const ch of id) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  await sharp({ create: { width: 1280, height: 1600, channels: 3, background: { r: n & 255, g: (n >> 8) & 255, b: (n >> 16) & 255 } } })
    .jpeg({ quality: 80 })
    .toFile(file);
}
const { closeDb } = await import('../../apps/api/src/db/index.ts');
await closeDb();
console.log('perf database ready for the showcase seed');
process.exit(0);
