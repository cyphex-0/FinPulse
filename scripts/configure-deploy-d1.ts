import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { patchBuiltWranglerConfig } from './lib/release-checks.ts';

const configPath = resolve(process.cwd(), process.argv[2] ?? 'dist/finpulse/wrangler.json');
const databaseId = (process.env.CLOUDFLARE_D1_DATABASE_ID ?? '').trim();
const databaseName = (process.env.CLOUDFLARE_D1_DATABASE_NAME ?? 'finpulse-prod').trim();

if (!existsSync(configPath)) {
  console.error(
    JSON.stringify({
      status: 'failed',
      error: `Built Wrangler config not found at ${configPath}. Run npm run build first.`,
    }),
  );
  process.exit(1);
}

try {
  const original = readFileSync(configPath, 'utf8');
  const { json, appliedDatabaseName } = patchBuiltWranglerConfig(
    original,
    databaseId,
    databaseName,
  );
  writeFileSync(configPath, json, 'utf8');
  console.log(
    JSON.stringify({
      status: 'ok',
      configPath,
      databaseName: appliedDatabaseName,
      note: 'Patched built Wrangler config artifact in memory/disk; tracked wrangler.jsonc untouched.',
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
}
