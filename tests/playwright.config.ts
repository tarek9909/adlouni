import { defineConfig, devices } from '@playwright/test';
import { servers } from './lib/servers.ts';

/**
 * Whole-business journeys: the dashboard and the store side by side against one API and the
 * e2e database (tests/e2e.env). Run `npm run e2e:reset` first for fresh data.
 */
export default defineConfig({
  testDir: './journeys',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  expect: { timeout: 15_000 },
  // the browser is set per project: Edge for the Chromium ones, WebKit for the iPhone
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Edge'], channel: 'msedge', viewport: { width: 1440, height: 900 } } },
    // the shopper on an iPhone (Safari's engine) while staff work on a laptop
    { name: 'iphone', use: { ...devices['iPhone 14'] }, grep: /@iphone/ },
  ],
  webServer: [servers.api, servers.admin, servers.store],
});
