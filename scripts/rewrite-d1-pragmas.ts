import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rewriteD1Pragmas } from './lib/rewrite-d1-pragmas.ts';

const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const writeMode = args.has('--write');

if (checkOnly === writeMode) {
  console.error('Usage: node scripts/rewrite-d1-pragmas.ts <--check|--write> [dir]');
  process.exit(1);
}

const positionalDir = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const migrationsDir = resolve(process.cwd(), positionalDir ?? 'drizzle');

if (!existsSync(migrationsDir)) {
  console.log(
    JSON.stringify({
      status: 'ok',
      mode: checkOnly ? 'check' : 'write',
      migrationsDir,
      filesScanned: 0,
      filesAffected: 0,
      note: 'No migrations directory present yet.',
    }),
  );
  process.exit(0);
}

const sqlFiles = readdirSync(migrationsDir)
  .filter((name) => name.endsWith('.sql'))
  .sort();

const affectedFiles: Array<{ file: string; replacements: number }> = [];
const cascadeWarnings: string[] = [];

for (const file of sqlFiles) {
  const fullPath = join(migrationsDir, file);
  const original = readFileSync(fullPath, 'utf8');
  const result = rewriteD1Pragmas(original);

  if (result.hasOnDeleteCascade) {
    cascadeWarnings.push(file);
  }

  if (result.replacements > 0) {
    affectedFiles.push({ file, replacements: result.replacements });
    if (writeMode) {
      writeFileSync(fullPath, result.sql, 'utf8');
    }
  }
}

if (cascadeWarnings.length > 0) {
  console.warn(
    JSON.stringify({
      level: 'warn',
      message: 'on_delete_cascade_detected',
      note: 'PRAGMA defer_foreign_keys = ON does not suppress ON DELETE CASCADE. Prefer soft deletes (deletedAt).',
      files: cascadeWarnings,
    }),
  );
}

console.log(
  JSON.stringify({
    status: checkOnly && affectedFiles.length > 0 ? 'failed' : 'ok',
    mode: checkOnly ? 'check' : 'write',
    filesScanned: sqlFiles.length,
    filesAffected: affectedFiles.length,
    affectedFiles,
  }),
);

if (checkOnly && affectedFiles.length > 0) {
  process.exit(1);
}
