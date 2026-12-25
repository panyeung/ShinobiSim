import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: true,
    // 图像与声音用到时才下载，不嵌进脚本。
    assetsInlineLimit: (file) => (/\.(webp|mp3)$/.test(file) ? false : undefined),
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
