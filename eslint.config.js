import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import { v2Rules } from './eslint.rules.js';

const browserGlobals = {
  Blob: 'readonly',
  console: 'readonly',
  document: 'readonly',
  File: 'readonly',
  HTMLElement: 'readonly',
  HTMLInputElement: 'readonly',
  indexedDB: 'readonly',
  MessageEvent: 'readonly',
  self: 'readonly',
  setTimeout: 'readonly',
  structuredClone: 'readonly',
  TextEncoder: 'readonly',
  URL: 'readonly',
  window: 'readonly',
  Worker: 'readonly',
};

const nodeGlobals = {
  Buffer: 'readonly',
  console: 'readonly',
  fetch: 'readonly',
  process: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  URL: 'readonly',
};

export default tseslint.config(
  {
    ignores: [
      // artifacts/ is evidence only; lint covers src, tests and tools only.
      'artifacts/**',
      'dist/**',
      'coverage/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,mts}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...browserGlobals, ...nodeGlobals },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: nodeGlobals,
    },
  },
  ...v2Rules,
);
