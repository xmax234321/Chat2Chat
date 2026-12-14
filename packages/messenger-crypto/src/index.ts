export {
  PBKDF2_ITERATIONS,
  KDF_SALT_LENGTH,
  WRAP_KEY_LENGTH,
  createSalt,
  deriveWrapKeyFromCode,
  deriveWrapKeyBundle,
  saltFromB64,
} from './kdf.js';
export type { DerivedWrapKey } from './kdf.js';

export { aesGcmEncrypt, aesGcmDecrypt } from './aes.js';
export type { AesGcmBlob } from './aes.js';

export {
  generateIdentityKeyPair,
  wrapPrivateKey,
  unwrapPrivateKey,
  sealForRecipient,
  openSealed,
  wrapWithRawKey,
  unwrapWithRawKey,
  createServerWrapKey,
} from './keys.js';
export type { IdentityKeyPair, WrappedPrivateKey, SealedMessage } from './keys.js';

export {
  createRegistrationBundle,
  unlockZeroKnowledge,
  unlockServerMode,
  regenerateIdentity,
} from './storage-mode.js';
export type {
  StorageMode,
  RegistrationCryptoBundle,
  UnlockResult,
} from './storage-mode.js';

export {
  bytesToBase64,
  base64ToBytes,
  utf8Encode,
  utf8Decode,
  randomBytes,
} from './encoding.js';
