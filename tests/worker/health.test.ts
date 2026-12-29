import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import app from '../../src/worker/index';
import { healthResponseSchema } from '../../src/shared/health';

describe('Worker baseline (/api/health & D1 binding)', () => {
  it('responds 200 with minimal non-sensitive JSON payload on GET /api/health', async () => {
    const res = await app.request('/api/health', {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body: unknown = await res.json();
    const parsed = healthResponseSchema.parse(body);
    expect(parsed.status).toBe('ok');
    expect(parsed.service).toBe('finpulse');
    expect(Number.isNaN(Date.parse(parsed.timestamp))).toBe(false);
    expect(Object.keys(parsed).sort()).toEqual(['service', 'status', 'timestamp']);
  });

  it('returns JSON 404 for unknown /api/* routes instead of SPA HTML', async () => {
    const res = await app.request('/api/does-not-exist', {}, env);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ error: 'Not Found' });
  });

  it('exposes a working local D1 binding inside workerd', async () => {
    const row = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    expect(row).toEqual({ ok: 1 });
  });
});
