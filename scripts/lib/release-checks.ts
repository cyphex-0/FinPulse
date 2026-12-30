export const PLACEHOLDER_D1_DATABASE_ID = '00000000-0000-0000-0000-000000000000';
export const WORKER_BUNDLE_LIMIT_BYTES = 64 * 1024 * 1024; // 64 MiB
export const STATIC_ASSET_MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MiB
export const STATIC_ASSET_MAX_FILES = 20_000;

export const WORKER_FORBIDDEN_LIB_PATTERNS = [
  'dexie',
  'fake-indexeddb',
  'chart.js',
  'react-dom',
  'workbox',
] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const D1_NAME_REGEX = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/**
 * Strips `//` line comments, `/* ... *\/` block comments, and trailing commas outside
 * string literals so `wrangler.jsonc` parses cleanly with zero external dependencies.
 */
export function stripJsoncCommentsAndTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let i = 0;

  while (i < input.length) {
    const ch = input[i] ?? '';
    const next = input[i + 1];

    if (inString) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < input.length && input[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  // Remove trailing commas immediately before `}` or `]` outside strings.
  let cleaned = '';
  inString = false;
  for (let j = 0; j < out.length; j += 1) {
    const ch = out[j] ?? '';
    if (inString) {
      cleaned += ch;
      const escaped = out[j + 1];
      if (ch === '\\' && escaped !== undefined) {
        cleaned += escaped;
        j += 1;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let lookahead = j + 1;
      while (lookahead < out.length && /\s/.test(out[lookahead] ?? '')) {
        lookahead += 1;
      }
      const nextToken = out[lookahead];
      if (nextToken === '}' || nextToken === ']') {
        continue;
      }
    }
    cleaned += ch;
  }

  return cleaned;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function auditWranglerObservability(config: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const obs = config.observability;
  if (!isRecord(obs)) {
    return ['wrangler.jsonc: missing observability block'];
  }
  if (obs.enabled !== true) {
    errors.push('wrangler.jsonc: observability.enabled must be true');
  }
  const logs = obs.logs;
  if (!isRecord(logs) || logs.enabled !== true) {
    errors.push('wrangler.jsonc: observability.logs.enabled must be true');
  }
  const traces = obs.traces;
  if (!isRecord(traces) || traces.enabled !== true) {
    errors.push('wrangler.jsonc: observability.traces.enabled must be true');
  }
  return errors;
}

export function auditWranglerPublicPlaceholder(config: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const d1List = config.d1_databases;
  if (!Array.isArray(d1List) || d1List.length === 0 || !isRecord(d1List[0])) {
    return ['wrangler.jsonc: missing d1_databases[0] entry'];
  }
  const dbId = d1List[0].database_id;
  if (dbId !== PLACEHOLDER_D1_DATABASE_ID) {
    errors.push(
      `wrangler.jsonc: d1_databases[0].database_id must remain zeroed placeholder (${PLACEHOLDER_D1_DATABASE_ID}) in tracked git config`,
    );
  }
  const vars = config.vars;
  if (isRecord(vars) && Object.keys(vars).length > 0) {
    const suspicious = Object.keys(vars).filter((key) =>
      /SECRET|TOKEN|KEY|PASSWORD|EMAIL|CLIENT_ID/i.test(key),
    );
    if (suspicious.length > 0) {
      errors.push(`wrangler.jsonc: vars contains sensitive-looking keys: ${suspicious.join(', ')}`);
    }
  }
  return errors;
}

export function auditWranglerAssetsRouting(config: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const assets = config.assets;
  if (!isRecord(assets)) {
    return ['wrangler.jsonc: missing assets block'];
  }
  if (assets.not_found_handling !== 'single-page-application') {
    errors.push('wrangler.jsonc: assets.not_found_handling must be "single-page-application"');
  }
  const runFirst = assets.run_worker_first;
  if (!Array.isArray(runFirst) || !runFirst.includes('/api/*')) {
    errors.push('wrangler.jsonc: assets.run_worker_first must include "/api/*"');
  }
  return errors;
}

export interface HeaderRule {
  pattern: string;
  headers: Array<[string, string]>;
}

/**
 * Parses Cloudflare Static Assets `_headers` syntax into ordered route rules.
 * Skips blank lines and `#` comments.
 */
export function parseHeadersFile(content: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    const isIndented = rawLine.startsWith(' ') || rawLine.startsWith('\t');
    if (!isIndented) {
      current = { pattern: trimmed, headers: [] };
      rules.push(current);
      continue;
    }
    if (current === null) {
      continue;
    }
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    const name = trimmed.slice(0, colonIdx).trim();
    const value = trimmed.slice(colonIdx + 1).trim();
    if (name.length > 0) {
      current.headers.push([name, value]);
    }
  }

  return rules;
}

function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function matchHeadersPattern(pattern: string, pathname: string): boolean {
  if (pattern === pathname) {
    return true;
  }
  const regexBody = pattern.split('*').map(escapeRegexLiteral).join('.*');
  return new RegExp(`^${regexBody}$`).test(pathname);
}

/**
 * Mirrors Cloudflare `_headers` merging for a request pathname (later matching rules
 * append or merge comma-delimited values per standard header semantics; distinct keys
 * combine cleanly). For simplicity in static verification, returns lower-cased name -> values.
 */
export function collectHeadersForPath(
  rules: readonly HeaderRule[],
  pathname: string,
): Map<string, string[]> {
  const merged = new Map<string, string[]>();
  for (const rule of rules) {
    if (!matchHeadersPattern(rule.pattern, pathname)) {
      continue;
    }
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      const existing = merged.get(key);
      if (existing !== undefined) {
        existing.push(value);
      } else {
        merged.set(key, [value]);
      }
    }
  }
  return merged;
}

export function auditHeadersContent(label: string, content: string): string[] {
  const errors: string[] = [];
  const rules = parseHeadersFile(content);

  const checkRoute = (pathname: string, predicate: (headers: Map<string, string[]>) => void) => {
    predicate(collectHeadersForPath(rules, pathname));
  };

  for (const route of ['/sw.js', '/manifest.webmanifest', '/theme-init.js', '/', '/index.html']) {
    checkRoute(route, (headers) => {
      const cc = (headers.get('cache-control') ?? []).join(', ').toLowerCase();
      if (cc.length === 0) {
        errors.push(`${label}: ${route} is missing Cache-Control header`);
      }
      if (cc.includes('immutable')) {
        errors.push(`${label}: ${route} must never set immutable Cache-Control`);
      }
      if (
        (route === '/sw.js' || route === '/manifest.webmanifest' || route === '/theme-init.js') &&
        !cc.includes('must-revalidate')
      ) {
        errors.push(`${label}: ${route} Cache-Control must include must-revalidate`);
      }
      const coop = (headers.get('cross-origin-opener-policy') ?? []).join(', ').toLowerCase();
      if (coop.includes('same-origin') && !coop.includes('same-origin-allow-popups')) {
        errors.push(
          `${label}: ${route} must not set Cross-Origin-Opener-Policy: same-origin (breaks GIS popup OAuth)`,
        );
      }
    });
  }

  checkRoute('/sw.js', (headers) => {
    const cc = (headers.get('cache-control') ?? []).join(', ').toLowerCase();
    if (!cc.includes('no-store')) {
      errors.push(`${label}: /sw.js Cache-Control must include no-store`);
    }
  });

  checkRoute('/', (headers) => {
    const csp = (headers.get('content-security-policy') ?? []).join('; ');
    if (!csp.includes("script-src 'self' https://accounts.google.com/gsi/client")) {
      errors.push(`${label}: CSP missing strict script-src for Google Identity Services`);
    }
    if (csp.includes('script-src') && /script-src[^;]*'unsafe-inline'/i.test(csp)) {
      errors.push(`${label}: CSP script-src must not allow 'unsafe-inline'`);
    }
    if (!csp.includes("frame-ancestors 'none'")) {
      errors.push(`${label}: CSP missing frame-ancestors 'none'`);
    }
    if (!csp.includes("form-action 'self' https://accounts.google.com")) {
      errors.push(`${label}: CSP missing form-action allowing redirect fallback`);
    }
    if (!(headers.get('x-content-type-options') ?? []).some((v) => v.toLowerCase() === 'nosniff')) {
      errors.push(`${label}: missing X-Content-Type-Options: nosniff`);
    }
    if (!(headers.get('x-frame-options') ?? []).some((v) => v.toUpperCase() === 'DENY')) {
      errors.push(`${label}: missing X-Frame-Options: DENY`);
    }
  });

  return errors;
}

export function patchBuiltWranglerConfig(
  rawJson: string,
  databaseId: string,
  databaseName: string,
): { json: string; appliedDatabaseName: string } {
  if (!UUID_REGEX.test(databaseId) || databaseId === PLACEHOLDER_D1_DATABASE_ID) {
    throw new Error(
      'CLOUDFLARE_D1_DATABASE_ID must be a valid non-placeholder Cloudflare D1 UUID.',
    );
  }
  if (!D1_NAME_REGEX.test(databaseName)) {
    throw new Error(
      `CLOUDFLARE_D1_DATABASE_NAME "${databaseName}" is invalid (expected alphanumeric, hyphens, or underscores, max 63 chars).`,
    );
  }

  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed)) {
    throw new Error('Built Wrangler config must be a JSON object.');
  }

  const obsErrors = auditWranglerObservability(parsed);
  if (obsErrors.length > 0) {
    throw new Error(obsErrors.join('; '));
  }

  const d1List = parsed.d1_databases;
  if (!Array.isArray(d1List) || d1List.length === 0 || !isRecord(d1List[0])) {
    throw new Error('Built Wrangler config is missing d1_databases[0].');
  }

  d1List[0].database_id = databaseId;
  d1List[0].database_name = databaseName;

  return {
    json: `${JSON.stringify(parsed, null, 2)}\n`,
    appliedDatabaseName: databaseName,
  };
}
