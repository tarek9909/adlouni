import { fileURLToPath } from 'node:url';
import { ADMIN_URL, API_URL, ENV, STORE_URL } from './env.mjs';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const appEnv = (port: string) => ({ PORT: port, API_URL });

/** Playwright webServer entries for the e2e environment; reused when `npm run e2e:servers` is already up. */
export const servers = {
  api: { command: 'npx tsx --env-file=../../tests/e2e.env src/server.ts', cwd: dir('../../apps/api'), url: `${API_URL}/api/v1/health`, reuseExistingServer: true, timeout: 240_000 },
  admin: { command: 'npx vite', cwd: dir('../../apps/admin'), env: appEnv(ENV.ADMIN_PORT!), url: ADMIN_URL, reuseExistingServer: true, timeout: 240_000 },
  store: { command: 'npx vite', cwd: dir('../../apps/store'), env: appEnv(ENV.STORE_PORT!), url: STORE_URL, reuseExistingServer: true, timeout: 240_000 },
};
export { ADMIN_URL, STORE_URL };
