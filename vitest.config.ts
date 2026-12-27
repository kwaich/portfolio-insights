import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: '@wealthfolio/ui/chart',
        replacement: fileURLToPath(new URL('./src/test/mocks/wealthfolio-ui-chart.tsx', import.meta.url)),
      },
      {
        find: '@wealthfolio/ui',
        replacement: fileURLToPath(new URL('./src/test/mocks/wealthfolio-ui.tsx', import.meta.url)),
      },
    ],
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
    setupFiles: ['src/test/setup.ts'],
    clearMocks: true,
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/lib/attribution/types.ts'],
      reporter: ['text', 'lcov', 'json-summary'],
      reportOnFailure: true,
      thresholds: {
        lines: 90,
        branches: 85,
        functions: 90,
        statements: 90,
        'src/lib/attribution/**.ts': {
          lines: 95,
          branches: 90,
          functions: 95,
          statements: 95,
        },
      },
    },
  },
});
