import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  constantTimeEqualBytes,
  hexToBytes,
  toArrayBuffer,
} from '../../shared/backup/crypto';
import { DRIVE_OAUTH_STATE_TTL_SECONDS } from '../../shared/drive';
import { timingSafeEqualStrings } from '../auth/security';

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });
const AES_KEY_BYTE_LENGTH = 32;
const IV_BYTE_LENGTH = 12;
const STATE_NONCE_BYTES = 16;

function buildTokenAad(keyVersion: number, scope: string): Uint8Array {
  return TEXT_ENCODER.encode(`finpulse-drive-token:v${String(keyVersion)}:${scope}`);
}

/**
 * Decodes a 32-byte (256-bit) encryption key supplied as either 64-char hex or
 * standard base64, returning a non-extractable Web Crypto AES-GCM key.
 */
export function decodeDriveEncryptionKeyBytes(raw: string): Uint8Array | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length === 64) {
    const hexBytes = hexToBytes(trimmed);
    if (hexBytes !== null && hexBytes.byteLength === AES_KEY_BYTE_LENGTH) {
      return hexBytes;
    }
  }
  try {
    const b64Bytes = base64ToBytes(trimmed);
    return b64Bytes.byteLength === AES_KEY_BYTE_LENGTH ? b64Bytes : null;
  } catch {
    return null;
  }
}

export async function importDriveTokenKey(keyBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', toArrayBuffer(keyBytes), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/**
 * Encrypts a Google Drive refresh token for at-rest storage in D1 (`AES-256-GCM`).
 * Uses a fresh CSPRNG 12-byte IV per write and AAD binding `(keyVersion, scope)`.
 */
export async function encryptDriveRefreshToken(
  plaintextToken: string,
  keyBytes: Uint8Array,
  keyVersion: number,
  scope: string,
): Promise<{ encryptedRefreshToken: string; encryptionIv: string }> {
  const key = await importDriveTokenKey(keyBytes);
  const iv = new Uint8Array(IV_BYTE_LENGTH);
  crypto.getRandomValues(iv);
  const ciphertext = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: toArrayBuffer(iv),
      additionalData: toArrayBuffer(buildTokenAad(keyVersion, scope)),
    },
    key,
    toArrayBuffer(TEXT_ENCODER.encode(plaintextToken)),
  );
  return {
    encryptedRefreshToken: bytesToBase64(new Uint8Array(ciphertext)),
    encryptionIv: bytesToBase64(iv),
  };
}

/**
 * Decrypts a D1-stored Drive refresh token strictly inside Worker memory.
 * Throws an opaque error without echoing ciphertext, IV, key, or plaintext.
 */
export async function decryptDriveRefreshToken(
  encryptedRefreshToken: string,
  encryptionIv: string,
  keyBytes: Uint8Array,
  keyVersion: number,
  scope: string,
): Promise<string> {
  const key = await importDriveTokenKey(keyBytes);
  let ciphertextBytes: Uint8Array;
  let ivBytes: Uint8Array;
  try {
    ciphertextBytes = base64ToBytes(encryptedRefreshToken);
    ivBytes = base64ToBytes(encryptionIv);
  } catch {
    throw new Error('Stored Drive credential format is invalid.');
  }
  if (ivBytes.byteLength !== IV_BYTE_LENGTH || ciphertextBytes.byteLength < 16) {
    throw new Error('Stored Drive credential format is invalid.');
  }
  try {
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toArrayBuffer(ivBytes),
        additionalData: toArrayBuffer(buildTokenAad(keyVersion, scope)),
      },
      key,
      toArrayBuffer(ciphertextBytes),
    );
    return TEXT_DECODER.decode(new Uint8Array(plaintext));
  } catch {
    throw new Error('Unable to decrypt stored Drive credential.');
  }
}

async function computeStateHmacHex(
  secretBytes: Uint8Array,
  nonceHex: string,
  issuedAtSec: number,
): Promise<string> {
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(secretBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const message = `finpulse-drive-oauth-state:v1:${nonceHex}:${String(issuedAtSec)}`;
  const sig = await crypto.subtle.sign(
    'HMAC',
    hmacKey,
    toArrayBuffer(TEXT_ENCODER.encode(message)),
  );
  return bytesToHex(new Uint8Array(sig));
}

/**
 * Generates an HMAC-SHA256 signed CSRF `state` token bound to a CSPRNG nonce
 * and timestamp for the popup-blocked `ux_mode: 'redirect'` OAuth fallback.
 */
export async function createSignedOAuthState(
  sessionSecretBytes: Uint8Array,
  nowMs: number = Date.now(),
): Promise<string> {
  const nonce = new Uint8Array(STATE_NONCE_BYTES);
  crypto.getRandomValues(nonce);
  const nonceHex = bytesToHex(nonce);
  const issuedAtSec = Math.floor(nowMs / 1000);
  const sigHex = await computeStateHmacHex(sessionSecretBytes, nonceHex, issuedAtSec);
  return `${nonceHex}.${String(issuedAtSec)}.${sigHex}`;
}

export async function verifySignedOAuthState(
  queryState: string | undefined,
  cookieState: string | undefined,
  sessionSecretBytes: Uint8Array,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (
    typeof queryState !== 'string' ||
    typeof cookieState !== 'string' ||
    queryState.length === 0 ||
    cookieState.length === 0
  ) {
    return false;
  }

  // Constant-time match between query param and HttpOnly cookie first.
  const matched = await timingSafeEqualStrings(queryState, cookieState);
  if (!matched) {
    return false;
  }

  const parts = queryState.split('.');
  if (parts.length !== 3) {
    return false;
  }
  const [nonceHex, issuedAtRaw, sigHex] = parts;
  if (
    nonceHex === undefined ||
    issuedAtRaw === undefined ||
    sigHex === undefined ||
    !/^[0-9a-f]{32}$/.test(nonceHex) ||
    !/^\d{1,12}$/.test(issuedAtRaw) ||
    !/^[0-9a-f]{64}$/.test(sigHex)
  ) {
    return false;
  }

  const issuedAtSec = Number(issuedAtRaw);
  const nowSec = Math.floor(nowMs / 1000);
  if (!Number.isSafeInteger(issuedAtSec) || issuedAtSec > nowSec + 30) {
    return false;
  }
  if (nowSec - issuedAtSec > DRIVE_OAUTH_STATE_TTL_SECONDS) {
    return false;
  }

  const expectedSigHex = await computeStateHmacHex(sessionSecretBytes, nonceHex, issuedAtSec);
  const sigBytes = hexToBytes(sigHex);
  const expectedBytes = hexToBytes(expectedSigHex);
  if (sigBytes === null || expectedBytes === null) {
    return false;
  }
  return constantTimeEqualBytes(sigBytes, expectedBytes);
}
