import { MIN_SESSION_SECRET_BYTES } from '../../shared/auth';

export interface AuthBindings {
  ALLOWED_EMAIL: string;
  SESSION_JWT_SECRET: string;
  GOOGLE_CLIENT_ID: string;
}

export interface ValidatedAuthConfig {
  allowedEmailNormalized: string;
  sessionSecretBytes: Uint8Array;
  googleClientId: string;
}

export type AuthConfigResult =
  { ok: true; config: ValidatedAuthConfig } | { ok: false; missingOrInvalid: string[] };

const TEXT_ENCODER = new TextEncoder();
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Constant-time string comparison via SHA-256 fixed-size digest + Web Crypto
 * `timingSafeEqual` so mismatched lengths never short-circuit or leak timing.
 */
export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(a)),
    crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(b)),
  ]);
  return crypto.subtle.timingSafeEqual(digestA, digestB);
}

export function sanitizePictureUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Defense-in-depth origin check for cookie-setting/clearing POST endpoints.
 * Non-browser callers (CLI / unit tests) that omit `Origin` are permitted; any
 * supplied `Origin` must match the request URL's exact origin.
 */
export function isAllowedOrigin(request: Request): boolean {
  const originHeader = request.headers.get('Origin');
  if (originHeader === null) {
    return true;
  }
  try {
    return originHeader === new URL(request.url).origin;
  } catch {
    return false;
  }
}

/**
 * Enforces `Secure` cookies everywhere except plain HTTP loopback local dev.
 * Reads strictly from the request URL (never spoofable forwarded headers).
 */
export function resolveCookieSecurity(requestUrl: string): { secure: boolean } {
  try {
    const parsed = new URL(requestUrl);
    const isLoopbackHttp = parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
    return { secure: !isLoopbackHttp };
  } catch {
    return { secure: true };
  }
}

export function validateAuthConfig(env: Partial<AuthBindings>): AuthConfigResult {
  const missingOrInvalid: string[] = [];

  const allowedEmail =
    typeof env.ALLOWED_EMAIL === 'string' ? normalizeEmail(env.ALLOWED_EMAIL) : '';
  if (allowedEmail.length === 0 || !allowedEmail.includes('@')) {
    missingOrInvalid.push('ALLOWED_EMAIL');
  }

  const googleClientId =
    typeof env.GOOGLE_CLIENT_ID === 'string' ? env.GOOGLE_CLIENT_ID.trim() : '';
  if (googleClientId.length === 0) {
    missingOrInvalid.push('GOOGLE_CLIENT_ID');
  }

  const secretRaw = typeof env.SESSION_JWT_SECRET === 'string' ? env.SESSION_JWT_SECRET : '';
  const sessionSecretBytes = TEXT_ENCODER.encode(secretRaw);
  if (sessionSecretBytes.byteLength < MIN_SESSION_SECRET_BYTES) {
    missingOrInvalid.push('SESSION_JWT_SECRET');
  }

  if (missingOrInvalid.length > 0) {
    return { ok: false, missingOrInvalid };
  }

  return {
    ok: true,
    config: {
      allowedEmailNormalized: allowedEmail,
      sessionSecretBytes,
      googleClientId,
    },
  };
}
