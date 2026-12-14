import { x25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { aesGcmEncrypt, aesGcmDecrypt, type AesGcmBlob } from './aes.js';
import { bytesToBase64, base64ToBytes, utf8Encode, randomBytes } from './encoding.js';

export interface IdentityKeyPair {
  publicKeyB64: string;
  privateKeyB64: string;
}

export interface WrappedPrivateKey {
  nonceB64: string;
  ciphertextB64: string;
}

export function generateIdentityKeyPair(): IdentityKeyPair {
  const privateKey = x25519.utils.randomPrivateKey();
  const publicKey = x25519.getPublicKey(privateKey);
  return {
    publicKeyB64: bytesToBase64(publicKey),
    privateKeyB64: bytesToBase64(privateKey),
  };
}

export function wrapPrivateKey(
  wrapKey: Uint8Array,
  privateKeyB64: string,
): WrappedPrivateKey {
  const blob = aesGcmEncrypt(wrapKey, base64ToBytes(privateKeyB64));
  return { nonceB64: blob.nonceB64, ciphertextB64: blob.ciphertextB64 };
}

export function unwrapPrivateKey(
  wrapKey: Uint8Array,
  wrapped: WrappedPrivateKey,
): string {
  const privateKey = aesGcmDecrypt(wrapKey, wrapped as AesGcmBlob);
  return bytesToBase64(privateKey);
}

function sharedSecret(privateKeyB64: string, peerPublicKeyB64: string): Uint8Array {
  const shared = x25519.getSharedSecret(
    base64ToBytes(privateKeyB64),
    base64ToBytes(peerPublicKeyB64),
  );
  return hkdf(sha256, shared, undefined, utf8Encode('chat2chat-msg-v1'), 32);
}

export interface SealedMessage {
  ephemeralPublicKeyB64: string;
  nonceB64: string;
  ciphertextB64: string;
}

/** Seal plaintext to a recipient's X25519 public key (ephemeral ECDH + AES-GCM). */
export function sealForRecipient(
  recipientPublicKeyB64: string,
  plaintext: string,
): SealedMessage {
  const eph = generateIdentityKeyPair();
  const key = sharedSecret(eph.privateKeyB64, recipientPublicKeyB64);
  const blob = aesGcmEncrypt(key, utf8Encode(plaintext));
  // Zero ephemeral private key from local reference (best-effort).
  eph.privateKeyB64 = bytesToBase64(new Uint8Array(32));
  return {
    ephemeralPublicKeyB64: eph.publicKeyB64,
    nonceB64: blob.nonceB64,
    ciphertextB64: blob.ciphertextB64,
  };
}

export function openSealed(
  recipientPrivateKeyB64: string,
  sealed: SealedMessage,
): string {
  const key = sharedSecret(recipientPrivateKeyB64, sealed.ephemeralPublicKeyB64);
  const plain = aesGcmDecrypt(key, {
    nonceB64: sealed.nonceB64,
    ciphertextB64: sealed.ciphertextB64,
  });
  return new TextDecoder().decode(plain);
}

/** Deterministic server wrap key material helper (server supplies raw key bytes). */
export function wrapWithRawKey(rawKey: Uint8Array, privateKeyB64: string): WrappedPrivateKey {
  if (rawKey.length !== 32) throw new Error('Server wrap key must be 32 bytes');
  return wrapPrivateKey(rawKey, privateKeyB64);
}

export function unwrapWithRawKey(rawKey: Uint8Array, wrapped: WrappedPrivateKey): string {
  if (rawKey.length !== 32) throw new Error('Server wrap key must be 32 bytes');
  return unwrapPrivateKey(rawKey, wrapped);
}

export function createServerWrapKey(): Uint8Array {
  return randomBytes(32);
}
