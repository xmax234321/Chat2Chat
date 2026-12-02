/**
 * Contact key-exchange: native CoreBluetooth on iOS (preferred), QR fallback, remote (insecure).
 */
import { x25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { base64UrlDecode, base64UrlEncode } from '@chat2chat/crypto/browser';
import type { KeyExchangeMethod } from './types';
import { isNativeKeyExchangeAvailable, NativeContactKeyExchange } from './native-key-exchange';

const KEY_STORE = 'chat2chat-contact-session-keys-v1';
const QR_PREFIX = 'c2c-kx:';
const HKDF_INFO = 'chat2chat-contact-kx-v1';

export type KeyExchangePayload = {
  v: 1;
  userId: string;
  /** X25519 public key, base64url */
  pub: string;
  /** Random nonce, base64url */
  nonce: string;
};

export type BluetoothSupport = {
  available: boolean;
  native: boolean;
  reason?: string;
};

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  crypto.getRandomValues(out);
  return out;
}

export function checkBluetoothSupport(): BluetoothSupport {
  if (isNativeKeyExchangeAvailable()) {
    return { available: true, native: true };
  }
  if (typeof navigator === 'undefined') {
    return { available: false, native: false, reason: 'Bluetooth unavailable' };
  }
  const nav = navigator as Navigator & { bluetooth?: { requestDevice: unknown } };
  if (!nav.bluetooth) {
    return {
      available: false,
      native: false,
      reason: 'Use the iOS app for Bluetooth key exchange, or exchange via QR',
    };
  }
  if (!window.isSecureContext) {
    return { available: false, native: false, reason: 'Web Bluetooth requires HTTPS' };
  }
  return { available: true, native: false };
}

export function encodeKeyExchangeQr(payload: KeyExchangePayload): string {
  return `${QR_PREFIX}${base64UrlEncode(utf8ToBytes(JSON.stringify(payload)))}`;
}

export function parseKeyExchangeQr(raw: string): KeyExchangePayload | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(QR_PREFIX)) return null;
  try {
    const json = new TextDecoder().decode(base64UrlDecode(trimmed.slice(QR_PREFIX.length)));
    const parsed = JSON.parse(json) as KeyExchangePayload;
    if (parsed?.v !== 1 || !parsed.userId?.startsWith('c2c_') || !parsed.pub || !parsed.nonce) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function createKeyExchangeOffer(userId: string): {
  payload: KeyExchangePayload;
  privateKey: Uint8Array;
} {
  const privateKey = randomBytes(32);
  const publicKey = x25519.getPublicKey(privateKey);
  return {
    privateKey,
    payload: {
      v: 1,
      userId,
      pub: base64UrlEncode(publicKey),
      nonce: base64UrlEncode(randomBytes(16)),
    },
  };
}

export function deriveSharedSessionKey(
  myPrivateKey: Uint8Array,
  peerPublicKey: Uint8Array,
  nonceA: Uint8Array,
  nonceB: Uint8Array,
): Uint8Array {
  const shared = x25519.getSharedSecret(myPrivateKey, peerPublicKey);
  const salt = new Uint8Array(nonceA.length + nonceB.length);
  const a = bytesToHex(nonceA);
  const b = bytesToHex(nonceB);
  if (a <= b) {
    salt.set(nonceA, 0);
    salt.set(nonceB, nonceA.length);
  } else {
    salt.set(nonceB, 0);
    salt.set(nonceA, nonceB.length);
  }
  return hkdf(sha256, shared, salt, utf8ToBytes(HKDF_INFO), 32);
}

function loadKeyMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY_STORE);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export function storeContactSessionKey(contactId: string, key: Uint8Array): void {
  const map = loadKeyMap();
  map[contactId] = base64UrlEncode(key);
  localStorage.setItem(KEY_STORE, JSON.stringify(map));
}

export function hasContactSessionKey(contactId: string): boolean {
  return Boolean(loadKeyMap()[contactId]);
}

function finishWithPeerOffer(
  myPrivateKey: Uint8Array,
  myPayload: KeyExchangePayload,
  peerOfferJson: string,
  method: KeyExchangeMethod,
): { method: KeyExchangeMethod; fingerprint: string; peerUserId: string } {
  const peer = JSON.parse(peerOfferJson) as KeyExchangePayload;
  if (peer?.v !== 1 || !peer.userId?.startsWith('c2c_') || !peer.pub || !peer.nonce) {
    throw new Error('Invalid peer key-exchange offer');
  }
  const key = deriveSharedSessionKey(
    myPrivateKey,
    base64UrlDecode(peer.pub),
    base64UrlDecode(myPayload.nonce),
    base64UrlDecode(peer.nonce),
  );
  storeContactSessionKey(peer.userId, key);
  return { method, fingerprint: bytesToHex(key).slice(0, 16), peerUserId: peer.userId };
}

export async function completeQrKeyExchange(
  myUserId: string,
  scanned: KeyExchangePayload,
): Promise<{ method: KeyExchangeMethod; fingerprint: string; peerUserId: string }> {
  if (scanned.userId === myUserId) throw new Error('Cannot exchange keys with yourself');
  const mine = createKeyExchangeOffer(myUserId);
  const key = deriveSharedSessionKey(
    mine.privateKey,
    base64UrlDecode(scanned.pub),
    base64UrlDecode(mine.payload.nonce),
    base64UrlDecode(scanned.nonce),
  );
  storeContactSessionKey(scanned.userId, key);
  return { method: 'qr', fingerprint: bytesToHex(key).slice(0, 16), peerUserId: scanned.userId };
}

/**
 * Host: advertise offer over BLE and wait for peer reply (iOS CoreBluetooth).
 * Join: scan for host and swap offers.
 */
export async function runNativeBluetoothKeyExchange(
  myUserId: string,
  role: 'host' | 'join',
  peerUserId?: string,
): Promise<{ method: KeyExchangeMethod; fingerprint: string; peerUserId: string }> {
  if (!isNativeKeyExchangeAvailable()) {
    throw new Error('Native Bluetooth key exchange requires the iOS app');
  }
  const mine = createKeyExchangeOffer(myUserId);
  const offerJson = JSON.stringify(mine.payload);
  const result =
    role === 'host'
      ? await NativeContactKeyExchange.startHost({
          offerJson,
          peerUserId,
          timeoutMs: 45_000,
        })
      : await NativeContactKeyExchange.startJoin({
          offerJson,
          peerUserId,
          timeoutMs: 45_000,
        });
  return finishWithPeerOffer(mine.privateKey, mine.payload, result.peerOfferJson, 'bluetooth');
}

export async function stopNativeBluetoothKeyExchange(): Promise<void> {
  if (!isNativeKeyExchangeAvailable()) return;
  try {
    await NativeContactKeyExchange.stop();
  } catch {
    /* ignore */
  }
}

export function keyExchangeNeedsWarning(method: KeyExchangeMethod | undefined): boolean {
  return !method || method === 'remote';
}
