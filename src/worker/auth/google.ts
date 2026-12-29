import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import type { AuthUser } from '../../shared/auth';
import { normalizeEmail, sanitizePictureUrl, timingSafeEqualStrings } from './security';

const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let cachedRemoteJwks: JWTVerifyGetKey | null = null;

function getDefaultGoogleJwks(): JWTVerifyGetKey {
  if (cachedRemoteJwks === null) {
    cachedRemoteJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  }
  return cachedRemoteJwks;
}

const googleClaimsSchema = z.object({
  sub: z.string().min(1).max(256),
  email: z.string().min(1).max(320),
  email_verified: z.unknown().optional(),
  name: z.string().max(200).optional(),
  picture: z.unknown().optional(),
  exp: z.number(),
});

export interface VerifiedGoogleIdentity extends AuthUser {
  sub: string;
}

export type GoogleTokenVerifyResult =
  | { ok: true; identity: VerifiedGoogleIdentity }
  | { ok: false; reason: 'invalid_token' | 'forbidden' };

export interface GoogleVerifierOptions {
  jwks?: JWTVerifyGetKey;
  now?: Date;
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedClientId: string,
  allowedEmailNormalized: string,
  options?: GoogleVerifierOptions,
): Promise<GoogleTokenVerifyResult> {
  const jwks = options?.jwks ?? getDefaultGoogleJwks();
  let payload: unknown;

  try {
    const verified = await jwtVerify(idToken, jwks, {
      algorithms: ['RS256'],
      issuer: GOOGLE_ISSUERS,
      audience: expectedClientId,
      clockTolerance: 5,
      ...(options?.now !== undefined ? { currentDate: options.now } : {}),
    });
    payload = verified.payload;
  } catch {
    return { ok: false, reason: 'invalid_token' };
  }

  const parsed = googleClaimsSchema.safeParse(payload);
  if (!parsed.success) {
    return { ok: false, reason: 'invalid_token' };
  }

  // Strictly require boolean true; reject false, strings, or missing claim with 403.
  if (parsed.data.email_verified !== true) {
    return { ok: false, reason: 'forbidden' };
  }

  const emailNormalized = normalizeEmail(parsed.data.email);
  const isAllowed = await timingSafeEqualStrings(emailNormalized, allowedEmailNormalized);
  if (!isAllowed) {
    return { ok: false, reason: 'forbidden' };
  }

  const rawName = parsed.data.name?.trim();
  const displayName = rawName && rawName.length > 0 ? rawName : 'FinPulse User';

  return {
    ok: true,
    identity: {
      sub: parsed.data.sub,
      email: emailNormalized,
      displayName,
      pictureUrl: sanitizePictureUrl(parsed.data.picture),
    },
  };
}
