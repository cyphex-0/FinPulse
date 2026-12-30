/**
 * Post-deploy HTTP smoke checker (zero browser required).
 * Usage: node scripts/smoke-check.ts <https://your-prod-origin>
 */

const rawBaseUrl = (process.argv[2] ?? process.env.PRODUCTION_URL ?? '').trim();

if (rawBaseUrl.length === 0) {
  console.error(
    JSON.stringify({
      status: 'failed',
      error: 'Usage: node scripts/smoke-check.ts <PRODUCTION_URL>',
    }),
  );
  process.exit(1);
}

let baseUrl: URL;
try {
  baseUrl = new URL(rawBaseUrl);
} catch {
  console.error(JSON.stringify({ status: 'failed', error: `Invalid URL: ${rawBaseUrl}` }));
  process.exit(1);
}

if (
  baseUrl.protocol !== 'https:' &&
  !(baseUrl.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(baseUrl.hostname))
) {
  console.error(
    JSON.stringify({ status: 'failed', error: 'Production smoke check requires https:// origin.' }),
  );
  process.exit(1);
}

const origin = baseUrl.origin;

async function fetchWithRetry(path: string, attempts = 4): Promise<Response> {
  const url = `${origin}${path}`;
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const response = await fetch(url, { redirect: 'manual' });
      if (response.status >= 500 && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Failed fetching ${url}`);
}

const failures: string[] = [];
const checks: Array<{ path: string; status: number; ok: boolean }> = [];

function record(path: string, status: number, ok: boolean, message?: string): void {
  checks.push({ path, status, ok });
  if (!ok && message !== undefined) {
    failures.push(`${path}: ${message}`);
  }
}

try {
  // 1. /api/health
  const healthRes = await fetchWithRetry('/api/health');
  const healthCc = (healthRes.headers.get('cache-control') ?? '').toLowerCase();
  const healthBody = (await healthRes.json().catch(() => null)) as Record<string, unknown> | null;
  const healthOk =
    healthRes.status === 200 &&
    healthBody?.status === 'ok' &&
    healthBody.service === 'finpulse' &&
    healthCc.includes('no-store');
  record(
    '/api/health',
    healthRes.status,
    healthOk,
    `Expected 200 { status:'ok', service:'finpulse' } + Cache-Control: no-store (got status=${String(healthRes.status)}, cc="${healthCc}")`,
  );

  // 2. Fail-closed auth check
  const meRes = await fetchWithRetry('/api/auth/me');
  record(
    '/api/auth/me',
    meRes.status,
    meRes.status === 401,
    `Expected 401 fail-closed on unauthenticated request (got ${String(meRes.status)})`,
  );

  // 3. Service Worker headers
  const swRes = await fetchWithRetry('/sw.js');
  const swCc = (swRes.headers.get('cache-control') ?? '').toLowerCase();
  const swOk =
    swRes.status === 200 &&
    swCc.includes('no-store') &&
    swCc.includes('must-revalidate') &&
    !swCc.includes('immutable');
  record(
    '/sw.js',
    swRes.status,
    swOk,
    `Expected 200 revalidating non-immutable /sw.js (got status=${String(swRes.status)}, cc="${swCc}")`,
  );

  // 4. Manifest headers
  const manifestRes = await fetchWithRetry('/manifest.webmanifest');
  const manifestCc = (manifestRes.headers.get('cache-control') ?? '').toLowerCase();
  const manifestCt = (manifestRes.headers.get('content-type') ?? '').toLowerCase();
  const manifestOk =
    manifestRes.status === 200 &&
    manifestCc.includes('must-revalidate') &&
    !manifestCc.includes('immutable') &&
    manifestCt.includes('application/manifest+json');
  record(
    '/manifest.webmanifest',
    manifestRes.status,
    manifestOk,
    `Expected 200 application/manifest+json must-revalidate (got status=${String(manifestRes.status)}, ct="${manifestCt}", cc="${manifestCc}")`,
  );

  // 5. External theme init script non-immutable
  const themeRes = await fetchWithRetry('/theme-init.js');
  const themeCc = (themeRes.headers.get('cache-control') ?? '').toLowerCase();
  const themeOk =
    themeRes.status === 200 &&
    themeCc.includes('must-revalidate') &&
    !themeCc.includes('immutable');
  record(
    '/theme-init.js',
    themeRes.status,
    themeOk,
    `Expected 200 non-immutable must-revalidate /theme-init.js (got status=${String(themeRes.status)}, cc="${themeCc}")`,
  );

  // 6. HTML security headers + strict CSP + NO COOP: same-origin
  const homeRes = await fetchWithRetry('/');
  const csp = homeRes.headers.get('content-security-policy') ?? '';
  const xcto = (homeRes.headers.get('x-content-type-options') ?? '').toLowerCase();
  const xfo = (homeRes.headers.get('x-frame-options') ?? '').toUpperCase();
  const coop = (homeRes.headers.get('cross-origin-opener-policy') ?? '').toLowerCase();
  const homeOk =
    homeRes.status === 200 &&
    xcto === 'nosniff' &&
    xfo === 'DENY' &&
    csp.includes("script-src 'self' https://accounts.google.com/gsi/client") &&
    csp.includes("frame-ancestors 'none'") &&
    !(coop.includes('same-origin') && !coop.includes('same-origin-allow-popups'));
  record(
    '/',
    homeRes.status,
    homeOk,
    `Expected 200 w/ strict CSP, nosniff, DENY, and no COOP: same-origin (got status=${String(homeRes.status)}, xcto="${xcto}", xfo="${xfo}", coop="${coop}")`,
  );

  console.log(
    JSON.stringify(
      {
        status: failures.length === 0 ? 'ok' : 'failed',
        origin,
        checks,
        failures,
      },
      null,
      2,
    ),
  );

  if (failures.length > 0) {
    process.exit(1);
  }
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'failed',
      origin,
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
}
