import type { FinPulseDatabase } from '../../db';
import { disablePin } from './pin-service';

export type PinRecoveryResult =
  { ok: true } | { ok: false; reason: 'offline' | 'verification_failed'; message: string };

export interface RecoverPinWithGoogleOptions {
  db: FinPulseDatabase;
  isOnline: boolean;
  idToken: string;
  /**
   * Production wires `AuthProvider.signInWithGoogleIdToken` (reusing fail-closed
   * `POST /api/auth/google` — RS256 JWKS, `iss`, `aud`, `exp`, `email_verified === true`,
   * constant-time `ALLOWED_EMAIL` match). Tests inject a mock boundary.
   */
  verifyCredential: (idToken: string) => Promise<{ ok: true } | { ok: false; error: string }>;
}

/**
 * Forgotten-PIN online recovery:
 * - Refuses while offline (friendly message; never wipes data).
 * - Clears local PIN strictly AFTER verified `200 ok` from the Worker.
 * - Preserves 100% of synced and unsynced (`dirty:*`) local records untouched.
 */
export async function recoverPinWithGoogleReauth(
  options: RecoverPinWithGoogleOptions,
): Promise<PinRecoveryResult> {
  if (!options.isOnline) {
    return {
      ok: false,
      reason: 'offline',
      message:
        'Connect to the internet to verify your Google account and clear your PIN. All your local data stays safe and untouched.',
    };
  }

  const verification = await options.verifyCredential(options.idToken);
  if (!verification.ok) {
    return {
      ok: false,
      reason: 'verification_failed',
      message: verification.error,
    };
  }

  await disablePin(options.db);
  return { ok: true };
}
