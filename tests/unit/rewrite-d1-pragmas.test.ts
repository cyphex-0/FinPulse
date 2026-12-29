import { describe, expect, it } from 'vitest';
import { rewriteD1Pragmas } from '../../scripts/lib/rewrite-d1-pragmas.ts';

describe('rewriteD1Pragmas', () => {
  it('rewrites Drizzle SQLite table-rebuild PRAGMA foreign_keys=OFF to defer_foreign_keys', () => {
    const fixture = [
      'PRAGMA foreign_keys=OFF;',
      '--> statement-breakpoint',
      'CREATE TABLE `__new_sample_items` (',
      '  `id` text PRIMARY KEY NOT NULL,',
      '  `parent_id` text REFERENCES `sample_parents`(`id`)',
      ');',
      '--> statement-breakpoint',
      'INSERT INTO `__new_sample_items`(`id`, `parent_id`) SELECT `id`, `parent_id` FROM `sample_items`;',
      '--> statement-breakpoint',
      'DROP TABLE `sample_items`;',
      '--> statement-breakpoint',
      'ALTER TABLE `__new_sample_items` RENAME TO `sample_items`;',
      '--> statement-breakpoint',
      'PRAGMA foreign_keys=ON;',
    ].join('\n');

    const result = rewriteD1Pragmas(fixture);

    expect(result.replacements).toBe(1);
    expect(result.hasOnDeleteCascade).toBe(false);
    expect(result.sql).toContain('PRAGMA defer_foreign_keys = ON;');
    expect(result.sql).not.toContain('PRAGMA foreign_keys=OFF;');
    expect(result.sql).toContain('PRAGMA foreign_keys=ON;');

    // Re-running on already rewritten SQL must be idempotent.
    const secondPass = rewriteD1Pragmas(result.sql);
    expect(secondPass.replacements).toBe(0);
    expect(secondPass.sql).toBe(result.sql);
  });

  it('handles case, spacing, numeric 0, and boolean false variants', () => {
    const fixture = [
      '  pragma  foreign_keys = 0;',
      'PRAGMA FOREIGN_KEYS = false',
      '-- PRAGMA foreign_keys = OFF; (comment should be ignored)',
    ].join('\n');

    const result = rewriteD1Pragmas(fixture);

    expect(result.replacements).toBe(2);
    expect(result.sql).toContain('  PRAGMA defer_foreign_keys = ON;');
    expect(result.sql).toContain('\nPRAGMA defer_foreign_keys = ON;');
    expect(result.sql).toContain('-- PRAGMA foreign_keys = OFF; (comment should be ignored)');
  });

  it('flags ON DELETE CASCADE outside comments as a warning condition', () => {
    const sqlWithCascade =
      'CREATE TABLE child (parent_id TEXT REFERENCES parent(id) ON DELETE CASCADE);';
    const sqlCommentOnly = '-- avoid ON DELETE CASCADE in D1 migrations';

    expect(rewriteD1Pragmas(sqlWithCascade).hasOnDeleteCascade).toBe(true);
    expect(rewriteD1Pragmas(sqlCommentOnly).hasOnDeleteCascade).toBe(false);
  });
});
