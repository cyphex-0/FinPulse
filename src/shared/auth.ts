import { z } from 'zod';

export const SESSION_COOKIE_NAME = 'finpulse_session' as const;
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const MIN_SESSION_SECRET_BYTES = 32 as const;

export const googleSignInRequestSchema = z.object({
  idToken: z.string().min(10, { error: 'ID token is required.' }).max(8192),
});
export type GoogleSignInRequest = z.infer<typeof googleSignInRequestSchema>;

export const authUserSchema = z.object({
  email: z.string().min(1),
  displayName: z.string().min(1),
  pictureUrl: z.string().nullable(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const authSessionResponseSchema = z.discriminatedUnion('authenticated', [
  z.object({
    authenticated: z.literal(true),
    user: authUserSchema,
  }),
  z.object({
    authenticated: z.literal(false),
    user: z.null(),
  }),
]);
export type AuthSessionResponse = z.infer<typeof authSessionResponseSchema>;

export const authMeResponseSchema = z.object({
  user: authUserSchema,
});
export type AuthMeResponse = z.infer<typeof authMeResponseSchema>;

export const authErrorResponseSchema = z.object({
  error: z.string().min(1),
});
export type AuthErrorResponse = z.infer<typeof authErrorResponseSchema>;
