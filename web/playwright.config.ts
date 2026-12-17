import { defineConfig, devices } from '@playwright/test';
// Needs the API (+ Postgres/Redis) running: set E2E_BASE_URL to the web app. In CI the workflow starts everything.
export default defineConfig({
  testDir: './e2e', timeout: 45_000, retries: process.env.CI ? 1 : 0, workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {} },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
