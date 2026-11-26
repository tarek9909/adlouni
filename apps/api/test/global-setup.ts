/** Fresh test database for every run: drop, create, migrate, roles. Afterwards: route coverage and contract. */
import { rmSync } from 'node:fs';
import mysql from 'mysql2/promise';
import { applyRoles, migrate } from '../src/db/migrate.ts';
import { CALLS_FILE } from './lib/calls.ts';
import { checkCoverage } from './lib/coverage.ts';

export default async function setup() {
  rmSync(CALLS_FILE, { force: true });
  const url = process.env.DATABASE_ADMIN_URL!;
  const server = url.replace(/\/adlouni$/, '/');
  let conn: mysql.Connection | undefined;
  for (let i = 0; i < 60 && !conn; i++) {
    try {
      conn = await mysql.createConnection({ uri: server, multipleStatements: true });
    } catch {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (!conn) throw new Error(`test MySQL is not reachable (${process.env.DATABASE_ADMIN_URL?.split('@')[1]}): run npm run db:up first`);
  await conn.query('DROP DATABASE IF EXISTS adlouni; CREATE DATABASE adlouni;');
  await conn.end();
  await migrate(url, () => {});
  await applyRoles(url, {
    api: process.env.DB_API_PASSWORD!,
    ro: process.env.DB_RO_PASSWORD!,
    migrator: process.env.DB_MIGRATOR_PASSWORD!,
    backup: process.env.DB_BACKUP_PASSWORD!,
  });
  // only a full run says anything about coverage; a single file or -t filter does not
  const full = !process.argv.slice(2).some((a) => a.endsWith('.ts') || a === '-t' || a.startsWith('--testNamePattern'));
  return () => {
    if (!full) return;
    const problems = checkCoverage();
    if (problems.length) throw new Error(`\n${problems.join('\n')}\n`);
  };
}
