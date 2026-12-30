/**
 * Pure, runtime-neutral Web Crypto & canonical serialization helpers for:
 * - Phase 11 Layer 3 portable JSON backups (and Phase 12 Google Drive snapshots verbatim)
 * - Phase 11 device-local salted PBKDF2 PIN hashing
 *
 * Strictly zero `Math.random()`, zero Node built-ins, zero DOM APIs, zero logging.
 */

export const BACKUP_PBKDF2_ITERATIONS = 210_000 as const;
export const BACKUP_MIN_PBKDF2_ITERATIONS = 100_000 as const;
export const BACKUP_MAX_PBKDF2_ITERATIONS = 2_000_000 as const;
export const BACKUP_SALT_BYTES = 16 as const;
export const BACKUP_IV_BYTES = 12 as const;
export const BACKUP_AES_KEY_BITS = 256 as const;

export type BackupErrorCode =
  | 'INVALID_FORMAT'
  | 'UNSUPPORTED_VERSION'
  | 'FILE_TOO_LARGE'
  | 'PASSPHRASE_REQUIRED'
  | 'EMPTY_PASSPHRASE'
  | 'WRONG_PASSPHRASE'
  | 'CHECKSUM_MISMATCH'
  | 'INVALID_PAYLOAD'
  | 'UNSUPPORTED_KDF_PARAMS';

export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

export interface EncryptedBackupPayload {
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });
const BASE64_CHUNK_SIZE = 0x8000;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const HEX_RE = /^[0-9a-fA-F]*$/;

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    let chunk = '';
    for (const byte of slice) {
      chunk += String.fromCharCode(byte);
    }
    parts.push(chunk);
  }
  return btoa(parts.join(''));
}

export function base64ToBytes(encoded: string): Uint8Array {
  if (encoded.length % 4 !== 0 || !BASE64_RE.test(encoded)) {
    throw new BackupError('INVALID_PAYLOAD', 'Backup contains invalid base64 data.');
  }
  try {
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new BackupError('INVALID_PAYLOAD', 'Backup contains invalid base64 data.');
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !HEX_RE.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/**
 * Portable constant-time byte comparator (runs identically in browsers, Node 24,
 * and Cloudflare `workerd` without relying on non-standard Web Crypto extensions).
 */
export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const byteA = a[i] ?? 0;
    const byteB = b[i] ?? 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  const bytesA = hexToBytes(a);
  const bytesB = hexToBytes(b);
  if (bytesA === null || bytesB === null) {
    return false;
  }
  return constantTimeEqualBytes(bytesA, bytesB);
}

/**
 * Deterministic JSON serialization with recursively sorted object keys so SHA-256
 * checksums stay invariant across key ordering and whitespace while preserving
 * array ordering and UTF-8 strings (including Bengali text).
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries: string[] = [];
  for (const key of keys) {
    const prop = record[key];
    if (prop === undefined) {
      continue;
    }
    entries.push(`${JSON.stringify(key)}:${canonicalizeJson(prop)}`);
  }
  return `{${entries.join(',')}}`;
}

export async function computeSha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? TEXT_ENCODER.encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(data));
  return bytesToHex(new Uint8Array(digest));
}

function assertValidIterations(iterations: number): number {
  if (
    !Number.isInteger(iterations) ||
    iterations < BACKUP_MIN_PBKDF2_ITERATIONS ||
    iterations > BACKUP_MAX_PBKDF2_ITERATIONS
  ) {
    throw new BackupError(
      'UNSUPPORTED_KDF_PARAMS',
      `Encryption iteration count must be an integer between ${String(BACKUP_MIN_PBKDF2_ITERATIONS)} and ${String(BACKUP_MAX_PBKDF2_ITERATIONS)}.`,
    );
  }
  return iterations;
}

/**
 * Derives raw PBKDF2-HMAC-SHA256 key bits using Web Crypto.
 * Shared verbatim by both Layer 3/2 backup encryption and device-local PIN hashing.
 */
export async function derivePbkdf2KeyBits(
  secret: string,
  salt: Uint8Array,
  iterations: number,
  lengthBits: number = BACKUP_AES_KEY_BITS,
): Promise<Uint8Array> {
  const safeIterations = assertValidIterations(iterations);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(TEXT_ENCODER.encode(secret)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: safeIterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    lengthBits,
  );
  return new Uint8Array(bits);
}

async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usage: 'encrypt' | 'decrypt',
): Promise<CryptoKey> {
  const safeIterations = assertValidIterations(iterations);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(TEXT_ENCODER.encode(passphrase)),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: safeIterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: BACKUP_AES_KEY_BITS,
    },
    false,
    [usage],
  );
}

/**
 * Encrypts a UTF-8 JSON plaintext with zero-knowledge PBKDF2-HMAC-SHA256 + AES-256-GCM.
 * Uses CSPRNG (`crypto.getRandomValues`) for salt & IV and never trims the passphrase.
 */
export async function encryptBackupPayload(
  plaintextJson: string,
  passphrase: string,
  options?: { iterations?: number; aad?: string },
): Promise<EncryptedBackupPayload> {
  if (passphrase.length === 0 || passphrase.trim().length === 0) {
    throw new BackupError(
      'EMPTY_PASSPHRASE',
      'Enter a non-empty passphrase to encrypt this backup.',
    );
  }
  const iterations = assertValidIterations(options?.iterations ?? BACKUP_PBKDF2_ITERATIONS);
  const salt = new Uint8Array(BACKUP_SALT_BYTES);
  const iv = new Uint8Array(BACKUP_IV_BYTES);
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesGcmKey(passphrase, salt, iterations, 'encrypt');
  const cipherParams =
    options?.aad !== undefined
      ? {
          name: 'AES-GCM' as const,
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(TEXT_ENCODER.encode(options.aad)),
        }
      : {
          name: 'AES-GCM' as const,
          iv: toArrayBuffer(iv),
        };

  const ciphertextBuffer = await crypto.subtle.encrypt(
    cipherParams,
    key,
    toArrayBuffer(TEXT_ENCODER.encode(plaintextJson)),
  );

  return {
    kdf: 'PBKDF2-SHA256',
    iterations,
    cipher: 'AES-256-GCM',
    saltBase64: bytesToBase64(salt),
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(ciphertextBuffer)),
  };
}

/**
 * Decrypts an `EncryptedBackupPayload` using the exact untrimmed passphrase.
 * Wrong passphrase or tampered ciphertext/IV/AAD throws `BackupError('WRONG_PASSPHRASE')`.
 */
export async function decryptBackupPayload(
  encrypted: EncryptedBackupPayload,
  passphrase: string,
  options?: { aad?: string },
): Promise<string> {
  if (passphrase.length === 0) {
    throw new BackupError(
      'PASSPHRASE_REQUIRED',
      'Enter the backup passphrase to decrypt this file.',
    );
  }
  const iterations = assertValidIterations(encrypted.iterations);
  const salt = base64ToBytes(encrypted.saltBase64);
  const iv = base64ToBytes(encrypted.ivBase64);
  const ciphertext = base64ToBytes(encrypted.ciphertextBase64);

  if (salt.byteLength < 8 || iv.byteLength !== BACKUP_IV_BYTES || ciphertext.byteLength < 16) {
    throw new BackupError(
      'INVALID_PAYLOAD',
      'Encrypted backup parameters are malformed or truncated.',
    );
  }

  const key = await deriveAesGcmKey(passphrase, salt, iterations, 'decrypt');
  const cipherParams =
    options?.aad !== undefined
      ? {
          name: 'AES-GCM' as const,
          iv: toArrayBuffer(iv),
          additionalData: toArrayBuffer(TEXT_ENCODER.encode(options.aad)),
        }
      : {
          name: 'AES-GCM' as const,
          iv: toArrayBuffer(iv),
        };

  let plaintextBuffer: ArrayBuffer;
  try {
    plaintextBuffer = await crypto.subtle.decrypt(cipherParams, key, toArrayBuffer(ciphertext));
  } catch {
    throw new BackupError(
      'WRONG_PASSPHRASE',
      'Unable to decrypt backup. Check your passphrase or verify the file has not been modified.',
    );
  }

  try {
    return TEXT_DECODER.decode(new Uint8Array(plaintextBuffer));
  } catch {
    throw new BackupError('INVALID_PAYLOAD', 'Decrypted backup did not contain valid UTF-8 text.');
  }
}
