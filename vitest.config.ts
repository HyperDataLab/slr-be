import { defineConfig } from 'vitest/config';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      vitest: path.resolve(__dirname, 'tests/vitest-shim.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.codex/**', '**/dist/**', 'tests/vitest-shim.ts'],
    globals: true,
    maxWorkers: 1,
    minWorkers: 1,
  },
});
