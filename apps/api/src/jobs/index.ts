import cron from 'node-cron';
import { sql } from 'kysely';
import { db } from '../db/index.ts';
import { logger } from '../lib/logger.ts';
import { deleteExpiredOauth } from '../mcp/oauth.ts';
import { sendMail } from '../lib/notify.ts';
import { getSettings } from '../lib/settings.ts';
import { addDays, localDay } from '../lib/time.ts';
import { randomString } from '../lib/util.ts';
import { rollUp } from '../services/reports.ts';

const WORKER = `api-${process.pid}-${randomString(6)}`;

/**
 * Runs `fn` only if this instance wins the job's lock row:
 *   UPDATE job_locks SET locked_until = now + lease WHERE name = ? AND locked_until < now
 * One affected row = this worker owns the run; zero = another instance is running it.
 */
export async function runLocked(name: string, leaseMinutes: number, fn: () => Promise<unknown>): Promise<boolean> {
  await db.insertInto('job_locks').values({ name, locked_until: new Date(0), locked_by: '-' }).ignore().execute();
  const r = await db
    .updateTable('job_locks')
    .set({ locked_until: sql`NOW(3) + INTERVAL ${leaseMinutes} MINUTE`, locked_by: WORKER })
    .where('name', '=', name)
    .where('locked_until', '<', sql<Date>`NOW(3)`)
    .executeTakeFirst();
  if (Number(r.numUpdatedRows) !== 1) return false;
  try {
    await fn();
  } catch (e) {
    logger.error({ err: e, job: name }, 'job failed');
  } finally {
    // release early so the next scheduled run is not blocked by the lease
    await db.updateTable('job_locks').set({ locked_until: new Date() }).where('name', '=', name).where('locked_by', '=', WORKER).execute();
  }
  return true;
}

export const jobs = {
  async expireCodes() {
    const r = await db.updateTable('promo_codes').set({ status: 'expired' }).where('status', '=', 'active').where('expires_at', '<=', new Date()).executeTakeFirst();
    return Number(r.numUpdatedRows);
  },
  async cleanup() {
    const now = new Date();
    await db.deleteFrom('sessions').where('expires_at', '<', now).execute();
    await db.deleteFrom('password_resets').where('expires_at', '<', new Date(now.getTime() - 86400_000)).execute();
    // assistant conversations are kept 90 days (TRD section 14); the tables exist for the Complete package
    await db.deleteFrom('assistant_threads').where('updated_at', '<', new Date(now.getTime() - 90 * 86400_000)).execute();
    await deleteExpiredOauth();
  },
  async lowStockSummary() {
    const s = await getSettings();
    if (!s.ownerNotifyEmail) return 0;
    const rows = await db
      .selectFrom('stock as st')
      .innerJoin('products as p', 'p.id', 'st.product_id')
      .leftJoin('colours as c', 'c.id', 'st.colour_id')
      .innerJoin('sizes as z', 'z.id', 'st.size_id')
      .select(['p.title', sql<string>`COALESCE(c.name, 'No colour')`.as('colour'), 'z.label as size', 'st.available'])
      .where('st.available', '<=', s.lowStockThreshold)
      .where('p.status', '=', 'published')
      .orderBy('st.available')
      .limit(200)
      .execute();
    if (rows.length) {
      await sendMail(s.ownerNotifyEmail, `Low stock: ${rows.length} sizes`, rows.map((r) => `${r.title} · ${r.colour} · ${r.size}: ${r.available} left`).join('\n'));
    }
    return rows.length;
  },
  /** Re-computes the last 35 local days so late cancellations and returns are counted. */
  async rollupReports() {
    const tz = (await getSettings()).store.timeZone;
    const today = localDay(new Date(), tz);
    return rollUp(addDays(today, -35), today);
  },
  async analyzeTables() {
    await sql`ANALYZE TABLE products, stock, colours, orders, order_items, customers, promo_codes`.execute(db);
  },
};

/**
 * Runs a scheduled job without letting a failure escape: an unhandled rejection here (for example
 * the database being down) would otherwise stop the whole API. Failures print one short line.
 */
function scheduled(name: string, run: () => Promise<unknown>): () => void {
  return () => {
    run().catch((e: { code?: string; message?: string }) => {
      process.stderr.write(`job ${name} failed: ${e?.code ?? e?.message ?? String(e)}
`);
    });
  };
}

export function startJobs(): void {
  const tz = 'UTC';
  cron.schedule('5 * * * *', scheduled('expire_codes', () => runLocked('expire_codes', 10, jobs.expireCodes)), { timezone: tz });
  cron.schedule('20 3 * * *', scheduled('cleanup', () => runLocked('cleanup', 30, jobs.cleanup)), { timezone: tz });
  cron.schedule('0 6 * * *', scheduled('low_stock_summary', () => runLocked('low_stock_summary', 10, jobs.lowStockSummary)), { timezone: tz });
  cron.schedule('30 0 * * *', scheduled('report_rollup', () => runLocked('report_rollup', 60, jobs.rollupReports)), { timezone: tz });
  cron.schedule('0 4 * * 0', scheduled('analyze_tables', () => runLocked('analyze_tables', 30, jobs.analyzeTables)), { timezone: tz });
  // campaigns run in the background; this picks up any a restart interrupted
  cron.schedule('* * * * *', scheduled('resume_campaigns', () => import('./campaigns.ts').then((m) => m.resumeUnfinishedCampaigns())), { timezone: tz });
  logger.info({ worker: WORKER }, 'scheduled jobs started');
}
