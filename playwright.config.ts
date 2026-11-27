import { defineConfig, devices } from '@playwright/test';

/**
 * Smoke tests (spec §19): `npm run smoke`.
 *
 * Default: test an app that is ALREADY running (e.g. `docker compose up`) at BASE_URL,
 * falling back to http://localhost:3000.
 *
 * E2E_START_SERVER=1 starts its own dev server on port 3105 with a separate build folder
 * (.next-e) and database folder (data/dev-e), so it never collides with a running app.
 */
const startServer = process.env.E2E_START_SERVER === '1';
const SERVER_PORT = 3105;
const baseURL = process.env.BASE_URL || (startServer ? `http://localhost:${SERVER_PORT}` : 'http://localhost:3000');

export default defineConfig({
  testDir: 'tests/smoke',
  timeout: 180_000, // the first hit on a dev server compiles pages and routes
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1, // tests share one database; the weekly call changes Ramesh's count
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: startServer
    ? {
        command: `npm run dev -- -p ${SERVER_PORT}`,
        url: `http://localhost:${SERVER_PORT}/api/health`,
        env: { NEXT_DIST_DIR: '.next-e', DATA_DIR: 'data/dev-e', PORT: String(SERVER_PORT) },
        reuseExistingServer: true,
        timeout: 180_000,
        stdout: 'pipe',
        stderr: 'pipe',
      }
    : undefined,
});
