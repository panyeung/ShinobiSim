import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const entry = (file: string): string => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  base: './',
  // Vite 8 translates esbuild options into Oxc transforms. Vitest injects its own
  // `oxc` options during test runs, which would shadow the required esbuild JSX
  // config below; keeping `oxc: false` here preserves the esbuild compatibility
  // path (converted internally to Oxc) for both `vite build` and Vitest.
  oxc: false,
  esbuild: {
    jsx: 'automatic',
    jsxImportSource: 'preact',
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      input: {
        main: entry('index.html'),
        legacy: entry('legacy.html'),
      },
    },
  },
  worker: {
    format: 'es',
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    restoreMocks: true,
    testTimeout: 120_000,
  },
});
