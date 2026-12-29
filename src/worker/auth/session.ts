import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { SignJWT, jwtVerify } from 'jose';
import { z } from 'zod';
import { SESSION_COOKIE_NAME, SESSION_TTL_SECONDS, type AuthUser } from '../../shared/auth';
import {
  normalizeEmail,
  resolveCookieSecurity,
  sanitizePictureUrl,
  timingSafeEqualStrings,
  validateAuthConfig,
  type AuthBindings,
} from './security';

const SESSION_ISSUER = 'finpulse';
const SESSION_AUDIENCE = 'finpulse-web';

export interface SessionIdentity extends AuthUser {
  sub: string;
}

const sessionClaimsSchema = z.object({
  sub: z.string().min(1).max(256),
  email: z.string().min(1).max(320),
  name: z.string().min(1).max(200),
  picture: z.string().nullable().optional(),
  exp: z.number(),
});

export async function signSessionJwt(
  identity: SessionIdentity,
  secretBytes: Uint8Array,
  now?: Date,
): Promise<string> {
  const issuedAtSeconds = Math.floor((now?.getTime() ?? Date.now()) / 1000);
  return new SignJWT({
    email: normalizeEmail(identity.email),
    name: identity.displayName,
    picture: sanitizePictureUrl(identity.pictureUrl),
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(SESSION_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setSubject(identity.sub)
    .setJti(crypto.randomUUID())
    .setIssuedAt(issuedAtSeconds)
    .setExpirationTime(issuedAtSeconds + SESSION_TTL_SECONDS)
    .sign(secretBytes);
}

export async function verifySessionJwt(
  token: string,
  env: Partial<AuthBindings>,
  now?: Date,
): Promise<SessionIdentity | null> {
  const configResult = validateAuthConfig(env);
  if (!configResult.ok) {
    return null;
  }

  let payload: unknown;
  try {
    const verified = await jwtVerify(token, configResult.config.sessionSecretBytes, {
      algorithms: ['HS256'],
      issuer: SESSION_ISSUER,
      audience: SESSION_AUDIENCE,
      clockTolerance: 5,
      ...(now !== undefined ? { currentDate: now } : {}),
    });
    payload = verified.payload;
  } catch {
    return null;
  }

  const parsed = sessionClaimsSchema.safeParse(payload);
  if (!parsed.success) {
    return null;
  }

  // Re-verify allowlist on every request so rotating ALLOWED_EMAIL revokes active sessions.
  const emailNormalized = normalizeEmail(parsed.data.email);
  const matchesAllowlist = await timingSafeEqualStrings(
    emailNormalized,
    configResult.config.allowedEmailNormalized,
  );
  if (!matchesAllowlist) {
    return null;
  }

  return {
    sub: parsed.data.sub,
    email: emailNormalized,
    displayName: parsed.data.name,
    pictureUrl: sanitizePictureUrl(parsed.data.picture),
  };
}

export function getSessionCookie(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE_NAME);
}

export function setSessionCookie(c: Context, token: string): void {
  const { secure } = resolveCookieSecurity(c.req.url);
  setCookie(c, SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Context): void {
  const { secure } = resolveCookieSecurity(c.req.url);
  setCookie(c, SESSION_COOKIE_NAME, '', {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    maxAge: 0,
    expires: new Date(0),
  });
}
