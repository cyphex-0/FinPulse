import { defineMiddleware } from 'hono/handler';
import { API_CONTENT_SECURITY_POLICY, COMMON_SECURITY_HEADERS } from '../security-headers';
import { isAllowedOrigin } from './security';
import type { SessionIdentity } from './session';
import { getSessionCookie, verifySessionJwt } from './session';

export interface AppEnv {
  Bindings: CloudflareBindings;
  Variables: {
    session: SessionIdentity;
  };
}

export const PUBLIC_API_ROUTES: ReadonlyArray<{ method: string; path: string }> = [
  { method: 'GET', path: '/api/health' },
  { method: 'POST', path: '/api/auth/google' },
  { method: 'POST', path: '/api/auth/logout' },
  { method: 'GET', path: '/api/auth/session' },
];

function isPublicApiRoute(method: string, path: string): boolean {
  const normalizedMethod = method.toUpperCase();
  return PUBLIC_API_ROUTES.some(
    (entry) => entry.method === normalizedMethod && entry.path === path,
  );
}

/**
 * Shared exact-origin CSRF guard for state-mutating cookie-authenticated endpoints.
 */
export const requireAllowedOrigin = defineMiddleware<AppEnv>(async (c, next) => {
  if (!isAllowedOrigin(c.req.raw)) {
    return c.json({ error: 'Forbidden origin' }, 403);
  }
  await next();
});

/**
 * Default-deny fail-closed auth middleware across `/api/*`.
 * Only explicit routes in `PUBLIC_API_ROUTES` bypass cookie verification.
 * Also applies strict API security headers & `Cache-Control: no-store`.
 */
export function createRequireAuthMiddleware(options?: { now?: () => Date }) {
  return defineMiddleware<AppEnv>(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    for (const [name, value] of COMMON_SECURITY_HEADERS) {
      c.header(name, value);
    }
    c.header('Content-Security-Policy', API_CONTENT_SECURITY_POLICY);

    if (isPublicApiRoute(c.req.method, c.req.path)) {
      await next();
      return;
    }

    const token = getSessionCookie(c);
    if (!token) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    const session = await verifySessionJwt(token, c.env, options?.now?.());
    if (session === null) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    c.set('session', session);
    await next();
  });
}
