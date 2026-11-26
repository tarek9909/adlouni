/**
 * Fresh database for the browser tests: drop, create, migrate, roles, sample catalogue.
 * Runs only against test:all's in-memory database (port 33064), never the dev or live one.
 *   npx tsx --env-file=../../tests/e2e.env scripts/e2e-reset.ts
 */
import mysql from 'mysql2/promise';
import { applyRoles, migrate } from '../src/db/migrate.ts';

const url = process.env.DATABASE_ADMIN_URL ?? '';
if (!/:33064\/adlouni$/.test(url)) throw new Error(`e2e reset refuses to run against ${url.replace(/\/\/[^@]*@/, '//***@')}: only the test:all database on port 33064`);

const server = url.replace(/\/adlouni$/, '/');
let conn: mysql.Connection | undefined;
for (let i = 0; i < 60 && !conn; i++) {
  try {
    conn = await mysql.createConnection({ uri: server, multipleStatements: true });
  } catch {
    await new Promise((r) => setTimeout(r, 2000));
  }
}
if (!conn) throw new Error('test:all MySQL is not reachable on 33064: run `npm run db:up` first');
await conn.query('DROP DATABASE IF EXISTS adlouni; CREATE DATABASE adlouni;');
await conn.end();
const roles = () => applyRoles(url, { api: process.env.DB_API_PASSWORD!, ro: process.env.DB_RO_PASSWORD!, migrator: process.env.DB_MIGRATOR_PASSWORD!, backup: process.env.DB_BACKUP_PASSWORD! });
// a cached copy (tests/reset.mjs) restores in seconds instead of rebuilding the photos
const restore = process.argv[2];
if (restore) {
  const { readFile } = await import('node:fs/promises');
  const c = await mysql.createConnection({ uri: url, multipleStatements: true });
  await c.query(await readFile(restore, 'utf8'));
  await c.end();
  await roles();
  console.log('e2e database restored');
  process.exit(0);
}
await migrate(url, () => {});
await roles();
const { seed } = await import('../src/db/seed.ts');
await seed({ ownerEmail: process.env.OWNER_EMAIL!, ownerPassword: process.env.OWNER_PASSWORD!, sampleData: true });
const { db, closeDb } = await import('../src/db/index.ts');
const { sql } = await import('kysely');
await sql`ANALYZE TABLE products, stock, colours, product_sizes, photos`.execute(db);
await closeDb();
console.log('e2e database ready');
process.exit(0); // the pools' idle timers would keep the process alive
