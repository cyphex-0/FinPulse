import { Hono } from 'hono';
import type { HealthResponse } from '../shared/health';

type AppEnv = {
  Bindings: CloudflareBindings;
};

const app = new Hono<AppEnv>().get('/api/health', (c) => {
  const payload: HealthResponse = {
    status: 'ok',
    service: 'finpulse',
    timestamp: new Date().toISOString(),
  };
  c.header('Cache-Control', 'no-store');
  return c.json(payload);
});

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

app.notFound((c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not Found' }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export type AppType = typeof app;
export default app;
