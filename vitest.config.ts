import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.codex/**', '**/dist/**'],
    globals: true,
    // Firebase Admin and the Express route graph are process-wide resources.
    // A single worker prevents concurrent module initialization from timing out.
    maxWorkers: 1,
    minWorkers: 1,
  },
});
