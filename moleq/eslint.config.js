import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

/** Package boundaries (docs/architecture.md) enforced as lint errors. */
const noDeepImports = { group: ['@moleq/*/src/*', '../../packages/*'], message: 'Import packages through their public entry point.' };

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'services/**', '.claude/**', '**/test-results/**', '**/playwright-report/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-imports': ['error', { patterns: [noDeepImports] }],
    },
  },
  {
    files: ['packages/kernel/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [noDeepImports, { group: ['@moleq/*', 'react', 'react-*', 'three', 'three/*', '@react-three/*', 'zustand', 'node:*', 'fs', 'path'], message: 'The kernel is pure TypeScript: no internal packages, UI, graphics, storage or platform imports.' }],
      }],
      'no-restricted-globals': ['error', 'window', 'document', 'fetch', 'localStorage', 'XMLHttpRequest'],
    },
  },
  {
    files: ['packages/lattice/src/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [noDeepImports, { group: ['@moleq/*', '!@moleq/kernel', 'react', 'react-*', 'three', 'three/*', '@react-three/*', 'zustand', 'node:*', 'fs', 'path'], message: 'The lattice generators are pure TypeScript on top of the kernel: no other internal packages, UI, graphics, storage or platform imports.' }],
      }],
    },
  },
  {
    files: ['packages/{kernel,chemistry-data,io,compute-spec,lattice}/src/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', 'window', 'document', 'fetch', 'localStorage'],
    },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
);
