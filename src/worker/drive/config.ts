import { MIN_SESSION_SECRET_BYTES } from '../../shared/auth';
import { decodeDriveEncryptionKeyBytes } from './crypto';

export interface DriveBindings {
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  DRIVE_TOKEN_ENCRYPTION_KEY: string;
  SESSION_JWT_SECRET: string;
}

export interface ValidatedDriveConfig {
  googleClientId: string;
  googleClientSecret: string;
  encryptionKeyBytes: Uint8Array;
  sessionSecretBytes: Uint8Array;
}

export type DriveConfigResult =
  { ok: true; config: ValidatedDriveConfig } | { ok: false; missingOrInvalid: string[] };

const TEXT_ENCODER = new TextEncoder();

/**
 * Validates required Drive OAuth & encryption secret bindings without ever
 * echoing or logging secret values.
 */
export function validateDriveConfig(env: Partial<DriveBindings>): DriveConfigResult {
  const missingOrInvalid: string[] = [];

  const googleClientId =
    typeof env.GOOGLE_CLIENT_ID === 'string' ? env.GOOGLE_CLIENT_ID.trim() : '';
  if (googleClientId.length === 0) {
    missingOrInvalid.push('GOOGLE_CLIENT_ID');
  }

  const googleClientSecret =
    typeof env.GOOGLE_CLIENT_SECRET === 'string' ? env.GOOGLE_CLIENT_SECRET.trim() : '';
  if (googleClientSecret.length === 0) {
    missingOrInvalid.push('GOOGLE_CLIENT_SECRET');
  }

  const rawEncKey =
    typeof env.DRIVE_TOKEN_ENCRYPTION_KEY === 'string' ? env.DRIVE_TOKEN_ENCRYPTION_KEY : '';
  const encryptionKeyBytes = decodeDriveEncryptionKeyBytes(rawEncKey);
  if (encryptionKeyBytes === null) {
    missingOrInvalid.push('DRIVE_TOKEN_ENCRYPTION_KEY');
  }

  const secretRaw = typeof env.SESSION_JWT_SECRET === 'string' ? env.SESSION_JWT_SECRET : '';
  const sessionSecretBytes = TEXT_ENCODER.encode(secretRaw);
  if (sessionSecretBytes.byteLength < MIN_SESSION_SECRET_BYTES) {
    missingOrInvalid.push('SESSION_JWT_SECRET');
  }

  if (missingOrInvalid.length > 0 || encryptionKeyBytes === null) {
    return { ok: false, missingOrInvalid };
  }

  return {
    ok: true,
    config: {
      googleClientId,
      googleClientSecret,
      encryptionKeyBytes,
      sessionSecretBytes,
    },
  };
}
