import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    environment: 'node',
    // Every test file gets its own in-memory database (vitest isolates files per worker).
    env: { DB_PATH: ':memory:', HAJRI_SKIP_SEED: '0', TZ: 'UTC' },
    testTimeout: 15000,
  },
});
