import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const deterministic = {
  'no-restricted-globals': ['error', 'window', 'document', 'indexedDB', 'fetch', 'localStorage', 'performance', 'setTimeout'],
  'no-restricted-properties': ['error',
    { object: 'Math', property: 'random', message: '引擎只能使用 rng.ts 的命名随机流。' },
    { object: 'Date', property: 'now', message: '引擎不能读时钟。' }],
  'no-eval': 'error',
  'no-new-func': 'error',
  'no-restricted-imports': ['error', { patterns: ['**/ui/**', '**/store/**', '**/worker/**'] }],
};

export default tseslint.config(
  { ignores: ['artifacts/**', 'dist/**', 'node_modules/**', 'manual test/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx,js,mjs}'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      'no-undef': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  { files: ['src/engine/**/*.ts', 'src/mods/**/*.ts'], rules: deterministic },
);
