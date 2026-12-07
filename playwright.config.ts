import { defineConfig, devices } from '@playwright/test';
import { E2E_PORT as PORT, BASE_URL } from './tests/e2e/helpers/env';

// E2E against the whole app + in-memory Postgres + fake Supabase API (scripts/demo-server.mjs).
// The DB is reset on each server start; tests create their own items with unique codes.
// Port: E2E_PORT env var, default 8787 (tests/e2e/helpers/env.ts, shared with the DB helpers).
const ipad = devices['iPad (gen 7)'];
const ipadLandscape = devices['iPad (gen 7) landscape'];

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'ipad-portrait', use: { ...ipad, browserName: 'webkit' } },
    { name: 'ipad-landscape', use: { ...ipadLandscape, browserName: 'webkit' } },
  ],
  webServer: {
    command: `node scripts/demo-server.mjs --build --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
