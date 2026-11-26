/**
 * SQL-first migrations: files in db/migrations run in name order, once each.
 * Applied files are recorded with a checksum; editing an applied file is an error.
 * Run with an administrator or the adlouni_migrator user (DATABASE_ADMIN_URL).
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import mysql from 'mysql2/promise';

export const DB_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../db');

export async function adminConnection(url: string) {
  return mysql.createConnection({ uri: url, multipleStatements: true, timezone: 'Z' });
}

export async function migrate(url: string, log: (m: string) => void = console.log): Promise<string[]> {
  const conn = await adminConnection(url);
  try {
    await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(190) NOT NULL PRIMARY KEY,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    const [rows] = await conn.query('SELECT name, checksum FROM schema_migrations');
    const applied = new Map((rows as Array<{ name: string; checksum: string }>).map((r) => [r.name, r.checksum]));
    const dir = join(DB_DIR, 'migrations');
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const ran: string[] = [];
    for (const file of files) {
      const sql = await readFile(join(dir, file), 'utf8');
      const sum = createHash('sha256').update(sql).digest('hex');
      const prev = applied.get(file);
      if (prev) {
        if (prev !== sum) throw new Error(`Migration ${file} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      log(`applying ${file}`);
      await conn.query(sql);
      await conn.query('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)', [file, sum]);
      ran.push(file);
    }
    return ran;
  } finally {
    await conn.end();
  }
}

export interface RolePasswords {
  api: string;
  ro: string;
  migrator: string;
  backup: string;
}

/** Creates roles, users and grants (db/roles.sql) with real passwords. Needs an administrator. */
export async function applyRoles(url: string, pw: RolePasswords): Promise<void> {
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  let sql = await readFile(join(DB_DIR, 'roles.sql'), 'utf8');
  sql = sql
    .replace(/CHANGE_ME_api/g, esc(pw.api))
    .replace(/CHANGE_ME_ai_ro/g, esc(pw.ro))
    .replace(/CHANGE_ME_migrator/g, esc(pw.migrator))
    .replace(/CHANGE_ME_backup/g, esc(pw.backup));
  const conn = await adminConnection(url);
  try {
    await conn.query(sql);
    // CREATE USER IF NOT EXISTS keeps an old password; make the environment's password current
    await conn.query(
      `ALTER USER 'adlouni_api'@'%' IDENTIFIED BY '${esc(pw.api)}';
       ALTER USER 'adlouni_ai_ro'@'%' IDENTIFIED BY '${esc(pw.ro)}';
       ALTER USER 'adlouni_migrator'@'%' IDENTIFIED BY '${esc(pw.migrator)}';
       ALTER USER 'adlouni_backup'@'%' IDENTIFIED BY '${esc(pw.backup)}';`,
    );
  } finally {
    await conn.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error('DATABASE_ADMIN_URL is required');
  migrate(url)
    .then((ran) => console.log(ran.length ? `applied ${ran.length} migration(s)` : 'database is up to date'))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
