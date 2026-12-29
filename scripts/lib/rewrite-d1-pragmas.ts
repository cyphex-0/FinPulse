export interface PragmaRewriteResult {
  sql: string;
  replacements: number;
  hasOnDeleteCascade: boolean;
}

const FOREIGN_KEYS_OFF_RE = /^\s*PRAGMA\s+foreign_keys\s*=\s*(?:OFF|0|false)\s*;?/gim;
const ON_DELETE_CASCADE_RE = /\bON\s+DELETE\s+CASCADE\b/i;

/**
 * Rewrites Drizzle-generated `PRAGMA foreign_keys = OFF;` statements into
 * `PRAGMA defer_foreign_keys = ON;` for Cloudflare D1 implicit transactions.
 *
 * Leaves SQL comments and `PRAGMA foreign_keys = ON;` untouched so the check
 * is safe and idempotent across repeated runs.
 */
export function rewriteD1Pragmas(sql: string): PragmaRewriteResult {
  let replacements = 0;

  const rewritten = sql.replace(FOREIGN_KEYS_OFF_RE, (match) => {
    const leadingWhitespace = match.match(/^\s*/)?.[0] ?? '';
    replacements += 1;
    return `${leadingWhitespace}PRAGMA defer_foreign_keys = ON;`;
  });

  // Ignore pure single-line SQL comments when detecting ON DELETE CASCADE.
  const withoutLineComments = rewritten.replace(/--.*$/gm, '');
  const hasOnDeleteCascade = ON_DELETE_CASCADE_RE.test(withoutLineComments);

  return {
    sql: rewritten,
    replacements,
    hasOnDeleteCascade,
  };
}
