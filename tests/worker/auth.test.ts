import { beforeAll, describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from 'jose';
import { createApp } from '../../src/worker/index';
import { signSessionJwt } from '../../src/worker/auth/session';
import { SESSION_COOKIE_NAME, SESSION_TTL_SECONDS } from '../../src/shared/auth';

const TEST_ALLOWED_EMAIL = 'owner@example.invalid';
const TEST_CLIENT_ID = 'test-google-client-id.apps.example.invalid';
const TEST_SESSION_SECRET = 'synthetic-test-secret-key-at-least-32-bytes-0001';
const TEST_KID = 'test-rsa-key-1';

const FIXED_NOW = new Date('2026-12-29T12:00:00.000Z');
const FIXED_NOW_SEC = Math.floor(FIXED_NOW.getTime() / 1000);

function makeEnv(overrides?: Partial<CloudflareBindings>): CloudflareBindings {
  return {
    ...env,
    ALLOWED_EMAIL: TEST_ALLOWED_EMAIL,
    GOOGLE_CLIENT_ID: TEST_CLIENT_ID,
    SESSION_JWT_SECRET: TEST_SESSION_SECRET,
    ...overrides,
  };
}

function extractCookiePair(setCookie: string | null): string {
  if (!setCookie) {
    throw new Error('Expected Set-Cookie header.');
  }
  const pair = setCookie.split(';')[0];
  if (!pair) {
    throw new Error('Malformed Set-Cookie header.');
  }
  return pair.trim();
}

describe('Worker authentication, allowlist & fail-closed middleware', () => {
  type TestPrivateKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
  let privateKey: TestPrivateKey;
  let roguePrivateKey: TestPrivateKey;
  let localJwks: JWTVerifyGetKey;
  let testApp: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const [validPair, roguePair] = await Promise.all([
      generateKeyPair('RS256'),
      generateKeyPair('RS256'),
    ]);
    privateKey = validPair.privateKey;
    roguePrivateKey = roguePair.privateKey;

    const publicJwk = await exportJWK(validPair.publicKey);
    localJwks = createLocalJWKSet({
      keys: [{ ...publicJwk, kid: TEST_KID, alg: 'RS256', use: 'sig' }],
    });

    testApp = createApp({
      googleJwks: localJwks,
      now: () => FIXED_NOW,
    });
  });

  async function mintGoogleIdToken(
    claims: Record<string, unknown>,
    options?: {
      iss?: string;
      aud?: string;
      iat?: number;
      exp?: number | null;
      key?: TestPrivateKey;
    },
  ): Promise<string> {
    const jwt = new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: TEST_KID, typ: 'JWT' })
      .setIssuer(options?.iss ?? 'https://accounts.google.com')
      .setAudience(options?.aud ?? TEST_CLIENT_ID)
      .setIssuedAt(options?.iat ?? FIXED_NOW_SEC - 30);

    if (options?.exp !== null) {
      jwt.setExpirationTime(options?.exp ?? FIXED_NOW_SEC + 3600);
    }

    return jwt.sign(options?.key ?? privateKey);
  }

  it('mints an HttpOnly Secure SameSite=Lax cookie for allowlisted verified Google token (case-insensitive) and unlocks /api/auth/me', async () => {
    const idToken = await mintGoogleIdToken({
      sub: 'google-owner-sub',
      email: 'Owner@Example.INVALID',
      email_verified: true,
      name: 'FinPulse Owner',
      picture: 'https://lh3.googleusercontent.com/example.png',
    });

    const signInRes = await testApp.request(
      'https://finpulse.example/api/auth/google',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://finpulse.example',
        },
        body: JSON.stringify({ idToken }),
      },
      makeEnv(),
    );

    expect(signInRes.status).toBe(200);
    expect(signInRes.headers.get('cache-control')).toBe('no-store');
    const setCookie = signInRes.headers.get('set-cookie');
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain(`Max-Age=${String(SESSION_TTL_SECONDS)}`);

    const body = await signInRes.json();
    expect(body).toEqual({
      authenticated: true,
      user: {
        email: TEST_ALLOWED_EMAIL,
        displayName: 'FinPulse Owner',
        pictureUrl: 'https://lh3.googleusercontent.com/example.png',
      },
    });

    const cookieHeader = extractCookiePair(setCookie);

    const meRes = await testApp.request(
      'https://finpulse.example/api/auth/me',
      { headers: { Cookie: cookieHeader } },
      makeEnv(),
    );
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({
      user: {
        email: TEST_ALLOWED_EMAIL,
        displayName: 'FinPulse Owner',
        pictureUrl: 'https://lh3.googleusercontent.com/example.png',
      },
    });

    const sessionRes = await testApp.request(
      'https://finpulse.example/api/auth/session',
      { headers: { Cookie: cookieHeader } },
      makeEnv(),
    );
    expect(sessionRes.status).toBe(200);
    expect(await sessionRes.json()).toEqual({
      authenticated: true,
      user: {
        email: TEST_ALLOWED_EMAIL,
        displayName: 'FinPulse Owner',
        pictureUrl: 'https://lh3.googleusercontent.com/example.png',
      },
    });
  });

  it('rejects non-allowlisted email with 403 and zero leaked info', async () => {
    const idToken = await mintGoogleIdToken({
      sub: 'google-intruder-sub',
      email: 'someone-else@example.invalid',
      email_verified: true,
      name: 'Other User',
    });

    const res = await testApp.request(
      'https://finpulse.example/api/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      makeEnv(),
    );

    expect(res.status).toBe(403);
    expect(res.headers.get('set-cookie')).toBeNull();
    const json = await res.json();
    expect(json).toEqual({ error: 'Access denied' });
    expect(JSON.stringify(json)).not.toContain(TEST_ALLOWED_EMAIL);
  });

  it('rejects unverified, string-"true", and missing email_verified with identical 403', async () => {
    const variants: Array<Record<string, unknown>> = [
      { sub: 's1', email: TEST_ALLOWED_EMAIL, email_verified: false },
      { sub: 's2', email: TEST_ALLOWED_EMAIL, email_verified: 'true' },
      { sub: 's3', email: TEST_ALLOWED_EMAIL },
    ];

    for (const claims of variants) {
      const idToken = await mintGoogleIdToken(claims);
      const res = await testApp.request(
        'https://finpulse.example/api/auth/google',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        },
        makeEnv(),
      );
      expect(res.status).toBe(403);
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await res.json()).toEqual({ error: 'Access denied' });
    }
  });

  it('rejects expired, wrong-audience, wrong-issuer, missing-exp, and tampered-signature ID tokens with 401', async () => {
    const badTokens = [
      // Expired
      await mintGoogleIdToken(
        { sub: 's1', email: TEST_ALLOWED_EMAIL, email_verified: true },
        { iat: FIXED_NOW_SEC - 7200, exp: FIXED_NOW_SEC - 60 },
      ),
      // Wrong audience
      await mintGoogleIdToken(
        { sub: 's2', email: TEST_ALLOWED_EMAIL, email_verified: true },
        { aud: 'wrong-client-id.apps.example.invalid' },
      ),
      // Wrong issuer
      await mintGoogleIdToken(
        { sub: 's3', email: TEST_ALLOWED_EMAIL, email_verified: true },
        { iss: 'https://evil.example.invalid' },
      ),
      // Missing exp
      await mintGoogleIdToken(
        { sub: 's4', email: TEST_ALLOWED_EMAIL, email_verified: true },
        { exp: null },
      ),
      // Wrong signing key
      await mintGoogleIdToken(
        { sub: 's5', email: TEST_ALLOWED_EMAIL, email_verified: true },
        { key: roguePrivateKey },
      ),
      // Malformed string
      'not-a-valid-jwt-token',
    ];

    for (const idToken of badTokens) {
      const res = await testApp.request(
        'https://finpulse.example/api/auth/google',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        },
        makeEnv(),
      );
      expect(res.status).toBe(401);
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await res.json()).toEqual({ error: 'Invalid or expired credential' });
    }
  });

  it('omits Secure only on strict plain HTTP loopback dev origins and keeps Secure on HTTPS', async () => {
    const idToken = await mintGoogleIdToken({
      sub: 'google-owner-sub',
      email: TEST_ALLOWED_EMAIL,
      email_verified: true,
    });

    const loopbackRes = await testApp.request(
      'http://localhost:8787/api/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://localhost:8787' },
        body: JSON.stringify({ idToken }),
      },
      makeEnv(),
    );
    expect(loopbackRes.status).toBe(200);
    const loopbackCookie = loopbackRes.headers.get('set-cookie') ?? '';
    expect(loopbackCookie).toContain('HttpOnly');
    expect(loopbackCookie).toContain('SameSite=Lax');
    expect(loopbackCookie).not.toContain('Secure');

    const ipv4Res = await testApp.request(
      'http://127.0.0.1:8787/api/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      makeEnv(),
    );
    expect(ipv4Res.headers.get('set-cookie') ?? '').not.toContain('Secure');

    const nonLoopbackHttp = await testApp.request(
      'http://finpulse.example/api/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
      makeEnv(),
    );
    expect(nonLoopbackHttp.headers.get('set-cookie') ?? '').toContain('Secure');
  });

  it('blocks cross-origin POST requests to /api/auth/google and /api/auth/logout with 403', async () => {
    const loginRes = await testApp.request(
      'https://finpulse.example/api/auth/google',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://attacker.example.invalid',
        },
        body: JSON.stringify({ idToken: 'placeholder-token-value' }),
      },
      makeEnv(),
    );
    expect(loginRes.status).toBe(403);

    const logoutRes = await testApp.request(
      'https://finpulse.example/api/auth/logout',
      {
        method: 'POST',
        headers: { Origin: 'https://attacker.example.invalid' },
      },
      makeEnv(),
    );
    expect(logoutRes.status).toBe(403);
  });

  it('fails closed with 401 on missing, tampered, wrong-secret, expired, or rotated-allowlist session cookies', async () => {
    const secretBytes = new TextEncoder().encode(TEST_SESSION_SECRET);

    const missingRes = await testApp.request('https://finpulse.example/api/auth/me', {}, makeEnv());
    expect(missingRes.status).toBe(401);

    const tamperedRes = await testApp.request(
      'https://finpulse.example/api/auth/me',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=bad.tampered.cookie` } },
      makeEnv(),
    );
    expect(tamperedRes.status).toBe(401);

    const wrongSecretToken = await signSessionJwt(
      { sub: 's1', email: TEST_ALLOWED_EMAIL, displayName: 'Owner', pictureUrl: null },
      new TextEncoder().encode('different-secret-key-at-least-32-bytes-9999'),
      FIXED_NOW,
    );
    const wrongSecretRes = await testApp.request(
      'https://finpulse.example/api/auth/me',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${wrongSecretToken}` } },
      makeEnv(),
    );
    expect(wrongSecretRes.status).toBe(401);

    // Expired relative to FIXED_NOW
    const expiredDate = new Date(FIXED_NOW.getTime() - (SESSION_TTL_SECONDS + 120) * 1000);
    const expiredToken = await signSessionJwt(
      { sub: 's1', email: TEST_ALLOWED_EMAIL, displayName: 'Owner', pictureUrl: null },
      secretBytes,
      expiredDate,
    );
    const expiredRes = await testApp.request(
      'https://finpulse.example/api/auth/me',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${expiredToken}` } },
      makeEnv(),
    );
    expect(expiredRes.status).toBe(401);

    // Valid token but ALLOWED_EMAIL rotated
    const validToken = await signSessionJwt(
      { sub: 's1', email: TEST_ALLOWED_EMAIL, displayName: 'Owner', pictureUrl: null },
      secretBytes,
      FIXED_NOW,
    );
    const rotatedRes = await testApp.request(
      'https://finpulse.example/api/auth/me',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${validToken}` } },
      makeEnv({ ALLOWED_EMAIL: 'new-owner@example.invalid' }),
    );
    expect(rotatedRes.status).toBe(401);

    // Anonymous /session returns 200 authenticated: false (no noisy 401 on initial load)
    const anonSessionRes = await testApp.request(
      'https://finpulse.example/api/auth/session',
      { headers: { Cookie: `${SESSION_COOKIE_NAME}=${expiredToken}` } },
      makeEnv(),
    );
    expect(anonSessionRes.status).toBe(200);
    expect(await anonSessionRes.json()).toEqual({ authenticated: false, user: null });
  });

  it('clears cookie on logout and fails closed when auth config secrets are missing or too short', async () => {
    const logoutRes = await testApp.request(
      'https://finpulse.example/api/auth/logout',
      {
        method: 'POST',
        headers: { Origin: 'https://finpulse.example' },
      },
      makeEnv(),
    );
    expect(logoutRes.status).toBe(200);
    expect(await logoutRes.json()).toEqual({ authenticated: false, user: null });
    const clearedCookie = logoutRes.headers.get('set-cookie') ?? '';
    expect(clearedCookie).toContain(`${SESSION_COOKIE_NAME}=;`);
    expect(clearedCookie).toContain('Max-Age=0');
    expect(clearedCookie).toContain('HttpOnly');
    expect(clearedCookie).toContain('SameSite=Lax');
    expect(clearedCookie).toContain('Secure');

    const badConfigEnv = makeEnv({ SESSION_JWT_SECRET: 'too-short' });
    const signInBadCfg = await testApp.request(
      'https://finpulse.example/api/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'placeholder-token-value' }),
      },
      badConfigEnv,
    );
    expect(signInBadCfg.status).toBe(500);

    const meBadCfg = await testApp.request(
      'https://finpulse.example/api/auth/me',
      {},
      badConfigEnv,
    );
    expect(meBadCfg.status).toBe(401);
  });

  it('returns 400 for malformed sign-in payloads', async () => {
    const res = await testApp.request(
      'https://finpulse.example/api/auth/google',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: '' }),
      },
      makeEnv(),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid sign-in request' });
  });
});
