import { defineConfig, devices } from '@playwright/test';
import { STORE_URL, servers } from '../../tests/lib/servers.ts';

/**
 * Store end-to-end tests against the real API and the throwaway e2e database (tests/e2e.env, port 33064).
 * Uses the installed Microsoft Edge, so no browser download is needed.
 * Run `npm run e2e:reset` once for fresh data; the API and this app's dev server are started here (or reused).
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: STORE_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1440, height: 900 } }, grepInvert: /@phoneonly/ },
    { name: 'phone', use: { ...devices['Pixel 7'], channel: 'msedge' }, grep: /@phone/ },
    { name: 'tablet', use: { viewport: { width: 820, height: 1180 }, hasTouch: true, channel: 'msedge' }, grep: /@tablet/ },
    // iPhone with Safari's engine (WebKit): most shoppers buy on an iPhone
    { name: 'iphone', use: { ...devices['iPhone 14'] }, grep: /@phone/ },
  ],
  // generous waits: the dev servers compile on first visit and the machine may be busy
  expect: { timeout: 15_000, toHaveScreenshot: { animations: 'disabled' } },
  webServer: [servers.api, servers.store],
});
