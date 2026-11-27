import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// TEST_DB_PORT lets one run use another throwaway server (33063 is a spare; npm run test:all uses its own, 33064),
// so two runs at once never drop each other's database
const PORT = process.env.TEST_DB_PORT ?? '33062';
const ROOT_PW = PORT === '33062' ? 'testroot' : 'e2eroot';
// A shared server (npm run test:ampps) gives its own database and user/role names, so the dev
// database and the dev users on that server are never touched. The defaults are the Docker setup.
const HOST = process.env.TEST_DB_HOST ?? `127.0.0.1:${PORT}`;
const ADMIN = process.env.TEST_DB_ADMIN ?? `root:${ROOT_PW}`;
const DB_NAME = process.env.TEST_DB_NAME ?? 'adlouni';
const USER_PREFIX = process.env.TEST_DB_USER_PREFIX ?? 'adlouni';
const TEST_DB = `mysql://%USER%@${HOST}/${DB_NAME}`;

const testEnv: Record<string, string> = {
  NODE_ENV: 'test',
  TEST_DB_NAME: DB_NAME,
  TEST_DB_USER_PREFIX: USER_PREFIX,
  TEST_DB_ROLE_PREFIX: process.env.TEST_DB_ROLE_PREFIX ?? '',
  DATABASE_URL: TEST_DB.replace('%USER%', `${USER_PREFIX}_api:test_api_pw`),
  DATABASE_RO_URL: TEST_DB.replace('%USER%', `${USER_PREFIX}_ai_ro:test_ro_pw`),
  DATABASE_ADMIN_URL: TEST_DB.replace('%USER%', ADMIN),
  DB_API_PASSWORD: 'test_api_pw',
  DB_RO_PASSWORD: 'test_ro_pw',
  DB_MIGRATOR_PASSWORD: 'test_migrator_pw',
  DB_BACKUP_PASSWORD: 'test_backup_pw',
  DB_POOL_SIZE: '20',
  MEDIA_DRIVER: 'local',
  MEDIA_DIR: join(tmpdir(), 'adlouni-test-media'),
  SMTP_URL: 'json',
  JOBS_ENABLED: 'false',
  CHECKOUT_RATE_PER_MIN: '100000',
  ADMIN_ORIGIN: 'http://admin.test',
  STORE_ORIGIN: 'http://store.test',
  PUBLIC_STORE_URL: 'http://store.test',
  // MCP endpoint: a throwaway token that acts as the seeded owner (test/helpers.ts OWNER)
  MCP_DEV_TOKEN: 'test-only-mcp-token-0123456789abcdefghijklmnop',
  MCP_DEV_STAFF_EMAIL: 'owner@adlouni.test',
};
// globalSetup runs in this process, so it needs the same settings
Object.assign(process.env, testEnv);

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
    env: testEnv,
  },
});
