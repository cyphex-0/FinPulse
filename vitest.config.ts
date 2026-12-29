import path from 'node:path';
import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrationsPath = path.join(import.meta.dirname, 'drizzle');
  const migrations = await readD1Migrations(migrationsPath);

  return {
    test: {
      clearMocks: true,
      projects: [
        {
          test: {
            name: 'unit',
            environment: 'node',
            include: ['tests/unit/**/*.test.ts', 'tests/ui/**/*.test.tsx'],
          },
        },
        {
          plugins: [
            cloudflareTest({
              wrangler: {
                configPath: './wrangler.jsonc',
              },
              miniflare: {
                bindings: {
                  TEST_MIGRATIONS: migrations,
                },
              },
            }),
          ],
          test: {
            name: 'worker',
            include: ['tests/worker/**/*.test.ts'],
          },
        },
      ],
    },
  };
});
