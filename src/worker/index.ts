import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import type { HealthResponse } from '../shared/health';
import { createRequireAuthMiddleware, type AppEnv } from './auth/middleware';
import { createAuthRoutes } from './auth/routes';
import type { DriveFetchFn } from './drive/google-client';
import { createDriveRoutes } from './drive/routes';
import { applyAssetSecurityHeaders } from './security-headers';
import { createSyncRoutes } from './sync/routes';

export interface CreateAppOptions {
  googleJwks?: JWTVerifyGetKey;
  driveFetch?: DriveFetchFn;
  now?: () => Date;
}

export function createApp(options?: CreateAppOptions) {
  const base = new Hono<AppEnv>();

  base.use(
    '/api/*',
    createRequireAuthMiddleware(options?.now !== undefined ? { now: options.now } : undefined),
  );

  const app = base
    .get('/api/health', (c) => {
      const payload: HealthResponse = {
        status: 'ok',
        service: 'finpulse',
        timestamp: new Date().toISOString(),
      };
      c.header('Cache-Control', 'no-store');
      return c.json(payload);
    })
    .route('/api/auth', createAuthRoutes(options))
    .route('/api/sync', createSyncRoutes(options))
    .route('/api/drive', createDriveRoutes(options));

  app.onError((error, c) => {
    console.error(
      JSON.stringify({
        level: 'error',
        message: 'unhandled_worker_error',
        path: c.req.path,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return c.json({ error: 'Internal server error' }, 500);
  });

  app.notFound(async (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'Not Found' }, 404);
    }
    const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
    return applyAssetSecurityHeaders(assetResponse);
  });

  return app;
}

const app = createApp();

export type AppType = typeof app;
export default app;
