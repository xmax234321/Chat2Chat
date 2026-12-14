import {
  deriveWrapKeyBundle,
  deriveWrapKeyFromCode,
  saltFromB64,
  PBKDF2_ITERATIONS,
} from './kdf.js';
import {
  generateIdentityKeyPair,
  wrapPrivateKey,
  unwrapPrivateKey,
  wrapWithRawKey,
  type IdentityKeyPair,
  type WrappedPrivateKey,
} from './keys.js';

export type StorageMode = 'server' | 'zero_knowledge';

export interface RegistrationCryptoBundle {
  storageMode: StorageMode;
  publicKeyB64: string;
  /** Present only on the client after generation — never send in ZK mode unwrapped. */
  privateKeyB64: string;
  wrappedPrivateKey: WrappedPrivateKey;
  kdfSaltB64: string | null;
  kdfIterations: number | null;
}

export interface UnlockResult {
  privateKeyB64: string;
  /** Keep only in memory for the session. */
  wrapKey: Uint8Array | null;
}

/**
 * Create identity keys for registration.
 * - server mode: private key wrapped with the server's wrap key (provided by caller).
 * - zero_knowledge: private key wrapped with a key derived from the decryption code.
 */
export function createRegistrationBundle(options: {
  storageMode: StorageMode;
  decryptionCode?: string;
  serverWrapKey?: Uint8Array;
}): RegistrationCryptoBundle {
  const identity = generateIdentityKeyPair();

  if (options.storageMode === 'server') {
    if (!options.serverWrapKey) {
      throw new Error('serverWrapKey is required for server storage mode');
    }
    return {
      storageMode: 'server',
      publicKeyB64: identity.publicKeyB64,
      privateKeyB64: identity.privateKeyB64,
      wrappedPrivateKey: wrapWithRawKey(options.serverWrapKey, identity.privateKeyB64),
      kdfSaltB64: null,
      kdfIterations: null,
    };
  }

  if (!options.decryptionCode) {
    throw new Error('decryptionCode is required for zero-knowledge mode');
  }
  const derived = deriveWrapKeyBundle(options.decryptionCode);
  return {
    storageMode: 'zero_knowledge',
    publicKeyB64: identity.publicKeyB64,
    privateKeyB64: identity.privateKeyB64,
    wrappedPrivateKey: wrapPrivateKey(derived.key, identity.privateKeyB64),
    kdfSaltB64: derived.saltB64,
    kdfIterations: derived.iterations,
  };
}

/** Unlock a ZK user's private key using their decryption code (client-side only). */
export function unlockZeroKnowledge(options: {
  decryptionCode: string;
  kdfSaltB64: string;
  kdfIterations?: number;
  wrappedPrivateKey: WrappedPrivateKey;
}): UnlockResult {
  const salt = saltFromB64(options.kdfSaltB64);
  const wrapKey = deriveWrapKeyFromCode(
    options.decryptionCode,
    salt,
    options.kdfIterations ?? PBKDF2_ITERATIONS,
  );
  const privateKeyB64 = unwrapPrivateKey(wrapKey, options.wrappedPrivateKey);
  return { privateKeyB64, wrapKey };
}

/** Unlock a server-mode private key using the server wrap key. */
export function unlockServerMode(options: {
  serverWrapKey: Uint8Array;
  wrappedPrivateKey: WrappedPrivateKey;
}): UnlockResult {
  const privateKeyB64 = unwrapPrivateKey(options.serverWrapKey, options.wrappedPrivateKey);
  return { privateKeyB64, wrapKey: null };
}

export function regenerateIdentity(): IdentityKeyPair {
  return generateIdentityKeyPair();
}
