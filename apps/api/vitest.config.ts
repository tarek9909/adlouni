import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// TEST_DB_PORT lets one run use another throwaway server (33063 is a spare; npm run test:all uses its own, 33064),
// so two runs at once never drop each other's database
const PORT = process.env.TEST_DB_PORT ?? '33062';
const ROOT_PW = PORT === '33062' ? 'testroot' : 'e2eroot';
const TEST_DB = `mysql://%USER%@127.0.0.1:${PORT}/adlouni`;

const testEnv: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DB.replace('%USER%', 'adlouni_api:test_api_pw'),
  DATABASE_RO_URL: TEST_DB.replace('%USER%', 'adlouni_ai_ro:test_ro_pw'),
  DATABASE_ADMIN_URL: TEST_DB.replace('%USER%', `root:${ROOT_PW}`),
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
