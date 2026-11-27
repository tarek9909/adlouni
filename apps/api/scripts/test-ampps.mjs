#!/usr/bin/env node
/**
 * Runs the API tests on the AMPPS MySQL server (the one apps/api/.env points at) without touching
 * the dev database: the tests get their own database (adlouni_test) and their own users and roles
 * (adlouni_t_api, adlt_role_app_rw, ...), because users and roles belong to the whole server.
 *
 *   npm run test:ampps                      every test file
 *   npm run test:ampps -- test/orders.test.ts
 *
 * Only one run at a time on this server: a run drops and recreates adlouni_test.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = readFileSync(join(root, '.env'), 'utf8');
const raw = /^DATABASE_ADMIN_URL=(.*)$/m.exec(env)?.[1]?.trim().replace(/^["']|["']$/g, '');
if (!raw) {
  console.error('apps/api/.env has no DATABASE_ADMIN_URL (the AMPPS administrator login).');
  process.exit(1);
}
const u = new URL(raw);
const admin = u.password ? `${u.username}:${u.password}` : u.username;

const r = spawnSync('npx', ['vitest', 'run', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    TEST_DB_HOST: `${u.hostname}:${u.port || '3306'}`,
    TEST_DB_ADMIN: admin,
    TEST_DB_NAME: 'adlouni_test',
    TEST_DB_USER_PREFIX: 'adlouni_t',
    TEST_DB_ROLE_PREFIX: 'adlt_',
  },
});
process.exit(r.status ?? 1);
