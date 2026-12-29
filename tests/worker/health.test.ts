import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import app from '../../src/worker/index';
import { signSessionJwt } from '../../src/worker/auth/session';
import { SESSION_COOKIE_NAME } from '../../src/shared/auth';
import { healthResponseSchema } from '../../src/shared/health';

const TEST_SECRET = 'test-session-secret-minimum-32-bytes-long-abc';
const TEST_AUTH_ENV: CloudflareBindings = {
  ...env,
  ALLOWED_EMAIL: 'owner@example.invalid',
  GOOGLE_CLIENT_ID: 'test-client-id.apps.example.invalid',
  SESSION_JWT_SECRET: TEST_SECRET,
};

describe('Worker baseline (/api/health, default-deny & D1 binding)', () => {
  it('responds 200 with minimal non-sensitive JSON payload on GET /api/health', async () => {
    const res = await app.request('/api/health', {}, TEST_AUTH_ENV);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const body: unknown = await res.json();
    const parsed = healthResponseSchema.parse(body);
    expect(parsed.status).toBe('ok');
    expect(parsed.service).toBe('finpulse');
    expect(Number.isNaN(Date.parse(parsed.timestamp))).toBe(false);
    expect(Object.keys(parsed).sort()).toEqual(['service', 'status', 'timestamp']);
  });

  it('fails closed with JSON 401 for unauthenticated unknown /api/* routes', async () => {
    const res = await app.request('/api/does-not-exist', {}, TEST_AUTH_ENV);
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ error: 'Unauthorized' });
  });

  it('returns JSON 404 for authenticated unknown /api/* routes instead of SPA HTML', async () => {
    const token = await signSessionJwt(
      {
        sub: 'google-sub-123',
        email: 'owner@example.invalid',
        displayName: 'Owner',
        pictureUrl: null,
      },
      new TextEncoder().encode(TEST_SECRET),
    );
    const res = await app.request(
      '/api/does-not-exist',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${token}` } },
      TEST_AUTH_ENV,
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(await res.json()).toEqual({ error: 'Not Found' });
  });

  it('exposes a working local D1 binding inside workerd', async () => {
    const row = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    expect(row).toEqual({ ok: 1 });
  });
});
