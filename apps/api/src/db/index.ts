import { Kysely, MysqlDialect, type Transaction } from 'kysely';
import { createPool, type Pool } from 'mysql2';
import { config } from '../config.ts';
import { PERF_ON, perfQueryLog, timedPool } from '../lib/perf.ts';
import type { DB } from './schema.ts';

export type { DB };
export type Tx = Transaction<DB>;
export type Db = Kysely<DB>;

function makeDb(url: string, connectionLimit: number): { db: Db; pool: Pool } {
  const pool = createPool({
    uri: url,
    connectionLimit,
    timezone: 'Z', // DATETIME values are UTC
    dateStrings: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    decimalNumbers: true,
    enableKeepAlive: true,
    // release idle connections well before MySQL's wait_timeout (600 s) closes them
    maxIdle: Math.max(2, Math.ceil(connectionLimit / 2)),
    idleTimeout: 60_000,
  });
  // NOW() and CURRENT_TIMESTAMP must be UTC like the stored values, whatever the server's own time zone
  pool.on('connection', (conn) => conn.query("SET time_zone = '+00:00'"));
  return { db: new Kysely<DB>({ dialect: new MysqlDialect({ pool: timedPool(pool) }), ...(PERF_ON ? { log: perfQueryLog } : {}) }), pool };
}

const rw = makeDb(config.DATABASE_URL, config.DB_POOL_SIZE);
const ro = makeDb(config.DATABASE_RO_URL, config.DB_RO_POOL_SIZE);

/** Application user: role_app_rw */
export const db: Db = rw.db;
/** Read-only user: role_app_ro (reports; future assistant read tools) */
export const dbRo: Db = ro.db;

export async function closeDb(): Promise<void> {
  await Promise.all([rw.db.destroy(), ro.db.destroy()]);
}

const RETRYABLE = new Set([1213 /* deadlock */, 1205 /* lock wait timeout */]);

export function mysqlErrno(e: unknown): number | undefined {
  const n = (e as { errno?: unknown })?.errno;
  return typeof n === 'number' ? n : undefined;
}

export function isDuplicateKey(e: unknown, keyName?: string): boolean {
  if (mysqlErrno(e) !== 1062) return false;
  return keyName ? String((e as Error).message).includes(keyName) : true;
}

/**
 * Runs fn in a transaction and retries it once when MySQL picks it as a deadlock
 * victim (TRD section 19: "the API retries a deadlocked transaction once").
 */
export async function withTx<T>(fn: (trx: Tx) => Promise<T>, retries = 1): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.transaction().execute(fn);
    } catch (e) {
      const errno = mysqlErrno(e);
      if (errno !== undefined && RETRYABLE.has(errno) && attempt < retries) continue;
      throw e;
    }
  }
}
