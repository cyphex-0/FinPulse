/**
 * Shared HTTP security header definitions for Worker `/api/*` responses and
 * Worker-forwarded SPA static-asset fallbacks (`app.notFound`).
 * Keep `APP_CSP` strictly in sync with `public/_headers`.
 *
 * `Cross-Origin-Opener-Policy: same-origin` is intentionally omitted so Google
 * Identity Services popup `postMessage` keeps working inside standalone PWAs.
 */

export const APP_CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: blob: https://*.googleusercontent.com; font-src 'self' data:; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'";

export const API_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";

export const COMMON_SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['X-Content-Type-Options', 'nosniff'],
  ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ['Permissions-Policy', 'camera=(), microphone=(), geolocation=()'],
  ['X-Frame-Options', 'DENY'],
];

/**
 * Builds strict JSON API security headers (`Cache-Control: no-store` + API CSP + common headers).
 */
export function applyApiSecurityHeadersToHeaders(headers: Headers): void {
  headers.set('Cache-Control', 'no-store');
  headers.set('Content-Security-Policy', API_CONTENT_SECURITY_POLICY);
  for (const [name, value] of COMMON_SECURITY_HEADERS) {
    headers.set(name, value);
  }
}

/**
 * Wraps an `env.ASSETS.fetch()` response so HTML SPA fallback responses served
 * through the Worker carry the exact same CSP and security headers as static assets.
 */
export function applyAssetSecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of COMMON_SECURITY_HEADERS) {
    headers.set(name, value);
  }
  headers.set('Content-Security-Policy', APP_CONTENT_SECURITY_POLICY);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
