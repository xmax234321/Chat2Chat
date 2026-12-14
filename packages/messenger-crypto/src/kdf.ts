import { pbkdf2 } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha2';
import { utf8Encode, randomBytes, bytesToBase64, base64ToBytes } from './encoding.js';

/** High-iteration PBKDF2-SHA256 (WebCrypto-compatible parameters). */
export const PBKDF2_ITERATIONS = 600_000;
export const KDF_SALT_LENGTH = 16;
export const WRAP_KEY_LENGTH = 32;

export interface DerivedWrapKey {
  key: Uint8Array;
  saltB64: string;
  iterations: number;
}

export function createSalt(length = KDF_SALT_LENGTH): Uint8Array {
  return randomBytes(length);
}

/**
 * Derive a wrapping key from the user's decryption code.
 * Uses PBKDF2-SHA256 with a high iteration count (WebCrypto-compatible).
 * The key must stay in memory only — never persist or send to the server.
 */
export function deriveWrapKeyFromCode(
  decryptionCode: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
): Uint8Array {
  if (!decryptionCode || decryptionCode.length < 8) {
    throw new Error('Decryption code must be at least 8 characters');
  }
  return pbkdf2(sha256, utf8Encode(decryptionCode), salt, {
    c: iterations,
    dkLen: WRAP_KEY_LENGTH,
  });
}

export function deriveWrapKeyBundle(
  decryptionCode: string,
  salt?: Uint8Array,
): DerivedWrapKey {
  const saltBytes = salt ?? createSalt();
  return {
    key: deriveWrapKeyFromCode(decryptionCode, saltBytes),
    saltB64: bytesToBase64(saltBytes),
    iterations: PBKDF2_ITERATIONS,
  };
}

export function saltFromB64(saltB64: string): Uint8Array {
  return base64ToBytes(saltB64);
}
