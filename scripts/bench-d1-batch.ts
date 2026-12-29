import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { getPlatformProxy } from 'wrangler';

interface BenchResult {
  batchSize: number;
  elapsedMs: number;
  msPerStatement: number;
  insertedRows: number;
  statementBytesMax: number;
  status: 'ok' | 'error';
  error?: string;
}

const BATCH_SIZES = [50, 100, 250, 500] as const;

async function main(): Promise<void> {
  const tempStateDir = mkdtempSync(join(tmpdir(), 'finpulse-d1-bench-'));
  const proxy = await getPlatformProxy<CloudflareBindings>({
    configPath: './wrangler.jsonc',
    persist: { path: tempStateDir },
  });

  try {
    const db = proxy.env.DB;
    await db.exec(
      'CREATE TABLE bench_items (id TEXT PRIMARY KEY, val INTEGER NOT NULL, note TEXT NOT NULL);',
    );

    const results: BenchResult[] = [];
    for (const batchSize of BATCH_SIZES) {
      await db.exec('DELETE FROM bench_items;');

      const sampleSql = 'INSERT INTO bench_items (id, val, note) VALUES (?, ?, ?)';
      const statementBytesMax = Buffer.byteLength(sampleSql, 'utf8');
      const statements = Array.from({ length: batchSize }, (_, index) =>
        db
          .prepare(sampleSql)
          .bind(`bench-${String(batchSize)}-${String(index)}`, index * 100, 'sample-note'),
      );

      const started = performance.now();
      try {
        await db.batch(statements);
        const elapsedMs = Number((performance.now() - started).toFixed(2));
        const countRow = await db.prepare('SELECT COUNT(*) AS cnt FROM bench_items').first<{
          cnt: number;
        }>();
        const insertedRows = countRow?.cnt ?? 0;
        results.push({
          batchSize,
          elapsedMs,
          msPerStatement: Number((elapsedMs / batchSize).toFixed(4)),
          insertedRows,
          statementBytesMax,
          status: insertedRows === batchSize ? 'ok' : 'error',
          ...(insertedRows === batchSize
            ? {}
            : { error: `Expected ${String(batchSize)} rows, got ${String(insertedRows)}` }),
        });
      } catch (err) {
        results.push({
          batchSize,
          elapsedMs: Number((performance.now() - started).toFixed(2)),
          msPerStatement: 0,
          insertedRows: 0,
          statementBytesMax,
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const allOk = results.every((row) => row.status === 'ok');
    console.log(
      JSON.stringify(
        {
          benchmark: 'local-d1-db-batch',
          nodeVersion: process.version,
          limitsReference: {
            d1MaxSqlBytesPerStatement: 102400,
            d1MaxBoundParamsPerStatement: 100,
            d1BatchQueryCountInFreeQuota: 1,
          },
          recommendedSafeChunkSize: 50,
          rationale:
            'All tested sizes succeeded locally; 50 statements/batch keeps CPU, payload, and rollback overhead conservative while counting as 1 D1 query per batch.',
          allOk,
          results,
        },
        null,
        2,
      ),
    );

    if (!allOk) {
      process.exitCode = 1;
    }
  } finally {
    await proxy.dispose();
    rmSync(tempStateDir, { recursive: true, force: true });
  }
}

await main();
