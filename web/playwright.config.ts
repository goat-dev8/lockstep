import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:5180',
  },
  webServer: {
    command: 'npm run preview -- --strictPort',
    url: 'http://127.0.0.1:5180/',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
