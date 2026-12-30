import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import prettierConfig from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      '.wrangler/**',
      '.agent/**',
      '.agents/**',
      'coverage/**',
      '.vitest/**',
      'playwright-report/**',
      'test-results/**',
      'drizzle/**',
      'worker-configuration.d.ts',
      'public/theme-init.js',
      'scripts/generate-icons.mjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.mjs'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['src/client/**/*.{ts,tsx}'],
    ignores: ['src/client/sw.ts'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      'react-refresh': reactRefresh,
    },
    rules: {
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['cloudflare:*', 'drizzle-orm', 'drizzle-orm/*', 'hono', 'hono/*'],
              message: 'Server/Worker modules must not be imported into client browser code.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/client/sw.ts'],
    languageOptions: {
      globals: globals.serviceworker,
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'cloudflare:*',
                'drizzle-orm',
                'drizzle-orm/*',
                'hono',
                'hono/*',
                'react',
                'react-dom',
                'chart.js',
                'react-chartjs-2',
              ],
              message: 'Keep the Service Worker minimal and isolated from UI/Worker libraries.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/worker/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'dexie',
                'dexie-react-hooks',
                'chart.js',
                'react-chartjs-2',
                'react',
                'react-dom',
                'workbox-*',
                'virtual:pwa-register',
              ],
              message: 'Browser-only libraries must never leak into the Cloudflare Worker bundle.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                'cloudflare:*',
                'drizzle-orm',
                'drizzle-orm/*',
                'hono',
                'hono/*',
                'dexie',
                'dexie-react-hooks',
                'chart.js',
                'react-chartjs-2',
                'react',
                'react-dom',
                'workbox-*',
              ],
              message: 'Shared modules must stay pure and runtime-neutral.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'scripts/**/*.ts',
      'tests/unit/**/*.ts',
      'tests/bench/**/*.ts',
      'playwright.config.ts',
      'vite.config.ts',
      'vitest.config.ts',
      'vitest.bench.config.ts',
      'drizzle.config.ts',
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ['tests/e2e/**/*.ts'],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    files: ['eslint.config.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: globals.node,
    },
  },
  prettierConfig,
);
