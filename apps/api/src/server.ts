import { buildApp } from './app.ts';
import { config } from './config.ts';
import { closeDb } from './db/index.ts';
import { startJobs } from './jobs/index.ts';
import { logger } from './lib/logger.ts';

const app = buildApp();
const server = app.listen(config.PORT, () => logger.info(`API listening on :${config.PORT}`));
if (config.JOBS_ENABLED) startJobs();

async function shutdown(signal: string) {
  logger.info(`${signal}: shutting down`);
  server.close(async () => {
    await closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
