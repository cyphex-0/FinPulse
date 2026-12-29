import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import type { JWTVerifyGetKey } from 'jose';
import {
  googleSignInRequestSchema,
  type AuthMeResponse,
  type AuthSessionResponse,
} from '../../shared/auth';
import { verifyGoogleIdToken } from './google';
import type { AppEnv } from './middleware';
import { isAllowedOrigin, validateAuthConfig } from './security';
import {
  clearSessionCookie,
  getSessionCookie,
  setSessionCookie,
  signSessionJwt,
  verifySessionJwt,
} from './session';

export interface AuthRoutesOptions {
  googleJwks?: JWTVerifyGetKey;
  now?: () => Date;
}

export function createAuthRoutes(options?: AuthRoutesOptions) {
  return new Hono<AppEnv>()
    .post(
      '/google',
      async (c, next) => {
        c.header('Cache-Control', 'no-store');
        if (!isAllowedOrigin(c.req.raw)) {
          return c.json({ error: 'Forbidden origin' }, 403);
        }
        await next();
      },
      zValidator('json', googleSignInRequestSchema, (result, c) => {
        if (!result.success) {
          return c.json({ error: 'Invalid sign-in request' }, 400);
        }
        return undefined;
      }),
      async (c) => {
        const configResult = validateAuthConfig(c.env);
        if (!configResult.ok) {
          console.error(
            JSON.stringify({
              level: 'error',
              message: 'auth_config_invalid',
              fields: configResult.missingOrInvalid,
            }),
          );
          return c.json({ error: 'Authentication service is not configured' }, 500);
        }

        const { idToken } = c.req.valid('json');
        const now = options?.now?.();
        const verification = await verifyGoogleIdToken(
          idToken,
          configResult.config.googleClientId,
          configResult.config.allowedEmailNormalized,
          {
            ...(options?.googleJwks !== undefined ? { jwks: options.googleJwks } : {}),
            ...(now !== undefined ? { now } : {}),
          },
        );

        if (!verification.ok) {
          if (verification.reason === 'forbidden') {
            return c.json({ error: 'Access denied' }, 403);
          }
          return c.json({ error: 'Invalid or expired credential' }, 401);
        }

        const sessionJwt = await signSessionJwt(
          verification.identity,
          configResult.config.sessionSecretBytes,
          now,
        );
        setSessionCookie(c, sessionJwt);

        const payload: AuthSessionResponse = {
          authenticated: true,
          user: {
            email: verification.identity.email,
            displayName: verification.identity.displayName,
            pictureUrl: verification.identity.pictureUrl,
          },
        };
        return c.json(payload, 200);
      },
    )
    .post('/logout', (c) => {
      c.header('Cache-Control', 'no-store');
      if (!isAllowedOrigin(c.req.raw)) {
        return c.json({ error: 'Forbidden origin' }, 403);
      }
      clearSessionCookie(c);
      const payload: AuthSessionResponse = {
        authenticated: false,
        user: null,
      };
      return c.json(payload, 200);
    })
    .get('/session', async (c) => {
      c.header('Cache-Control', 'no-store');
      const token = getSessionCookie(c);
      if (!token) {
        const payload: AuthSessionResponse = { authenticated: false, user: null };
        return c.json(payload, 200);
      }

      const session = await verifySessionJwt(token, c.env, options?.now?.());
      if (session === null) {
        const payload: AuthSessionResponse = { authenticated: false, user: null };
        return c.json(payload, 200);
      }

      const payload: AuthSessionResponse = {
        authenticated: true,
        user: {
          email: session.email,
          displayName: session.displayName,
          pictureUrl: session.pictureUrl,
        },
      };
      return c.json(payload, 200);
    })
    .get('/me', (c) => {
      c.header('Cache-Control', 'no-store');
      const session = c.get('session');
      const payload: AuthMeResponse = {
        user: {
          email: session.email,
          displayName: session.displayName,
          pictureUrl: session.pictureUrl,
        },
      };
      return c.json(payload, 200);
    });
}
