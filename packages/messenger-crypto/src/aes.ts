import { gcm } from '@noble/ciphers/aes';
import { randomBytes, bytesToBase64, base64ToBytes } from './encoding.js';

const NONCE_LENGTH = 12;

export interface AesGcmBlob {
  nonceB64: string;
  ciphertextB64: string;
}

export function aesGcmEncrypt(key: Uint8Array, plaintext: Uint8Array): AesGcmBlob {
  const nonce = randomBytes(NONCE_LENGTH);
  const ciphertext = gcm(key, nonce).encrypt(plaintext);
  return {
    nonceB64: bytesToBase64(nonce),
    ciphertextB64: bytesToBase64(ciphertext),
  };
}

export function aesGcmDecrypt(key: Uint8Array, blob: AesGcmBlob): Uint8Array {
  const nonce = base64ToBytes(blob.nonceB64);
  const ciphertext = base64ToBytes(blob.ciphertextB64);
  return gcm(key, nonce).decrypt(ciphertext);
}
