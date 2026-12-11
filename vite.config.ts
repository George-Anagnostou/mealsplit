import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { ocrAssets } from './build/ocrAssets.ts';
import { pwa } from './build/pwa.ts';

// Optional, for trying the build on a phone: `PREVIEW_CERT=cert.pem PREVIEW_KEY=key.pem npm run preview -- --host`
// serves https with a certificate you made yourself (see docs/TRY_ON_IPHONE.md). Paths only: nothing is
// stored in the repo and no secret is needed. Without both variables, preview is plain http as before.
const { PREVIEW_CERT, PREVIEW_KEY } = process.env;
const https =
  PREVIEW_CERT && PREVIEW_KEY
    ? { cert: readFileSync(PREVIEW_CERT), key: readFileSync(PREVIEW_KEY) }
    : undefined;

export default defineConfig({
  // Relative asset paths so the build works from any subdomain or sub-path.
  base: './',
  plugins: [react(), ocrAssets(), pwa()],
  preview: { https },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      // The pure logic: core, reducer/selectors, and the storage layer (React and DOM code is covered by e2e).
      include: ['src/core/**/*.ts', 'src/state/**/*.ts', 'src/storage/**/*.ts', 'src/ocr/plan.ts'],
      exclude: [
        '**/*.test.ts',
        '**/__fixtures__/**',
        'src/state/testing.ts',
        'src/storage/index.ts',
      ],
      reporter: ['text', 'json-summary'],
      // A floor, set just under today's numbers so coverage can only go up.
      thresholds: {
        statements: 95,
        branches: 90,
        functions: 95,
        lines: 95,
        'src/core/parser.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/core/links.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/core/split.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/core/receiptJson.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/core/receiptText.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/core/receiptReconcile.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/core/benchScore.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/state/reducer.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/state/flow.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/state/history.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/ocr/plan.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/storage/migrate.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
        'src/storage/storage.ts': { branches: 85, statements: 95, functions: 95, lines: 95 },
        'src/storage/transfer.ts': { branches: 90, statements: 95, functions: 95, lines: 95 },
      },
    },
  },
});
