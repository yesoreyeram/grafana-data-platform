import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  retries: 0,
  use: {
    baseURL: process.env.GRAFANA_URL ?? 'http://127.0.0.1:3000',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH },
    trace: 'retain-on-failure',
  },
});
