import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Playwright specs live in tests/ and are run by `npm run test:e2e`, never by vitest.
    exclude: ['tests/**', 'node_modules/**'],
  },
});
