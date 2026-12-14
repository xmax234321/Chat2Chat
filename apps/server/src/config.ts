import { createServerWrapKey, bytesToBase64, base64ToBytes } from '@chat2chat/messenger-crypto';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

let cachedWrapKey: Uint8Array | undefined;
let wrapKeyWasGenerated = false;

function resolveServerWrapKey(): Uint8Array {
  if (cachedWrapKey) return cachedWrapKey;
  const fromEnv = process.env.SERVER_WRAP_KEY_B64;
  if (fromEnv) {
    cachedWrapKey = base64ToBytes(fromEnv);
    wrapKeyWasGenerated = false;
    return cachedWrapKey;
  }
  cachedWrapKey = createServerWrapKey();
  wrapKeyWasGenerated = true;
  return cachedWrapKey;
}

export const config = {
  get port() {
    return Number(process.env.PORT ?? 8787);
  },
  get host() {
    return process.env.HOST ?? '0.0.0.0';
  },
  get dbPath() {
    return process.env.DATABASE_PATH ?? path.join(process.cwd(), 'data', 'chat2chat.sqlite');
  },
  sessionTtlMs: 1000 * 60 * 60 * 24 * 30,
  otpTtlMs: 1000 * 60 * 15,
  get appPublicUrl() {
    return process.env.APP_PUBLIC_URL ?? 'http://localhost:5173';
  },
  get smtp() {
    return {
      host: process.env.SMTP_HOST ?? '',
      port: Number(process.env.SMTP_PORT ?? 587),
      user: process.env.SMTP_USER ?? '',
      pass: process.env.SMTP_PASS ?? '',
      from: process.env.SMTP_FROM ?? 'Chat2Chat <noreply@chat2chat.local>',
    };
  },
  get serverWrapKey() {
    return resolveServerWrapKey();
  },
  get serverWrapKeyWasGenerated() {
    resolveServerWrapKey();
    return wrapKeyWasGenerated;
  },
};

/** Test helper: reset cached wrap key (call before importing routes that use it). */
export function resetServerWrapKeyCache(): void {
  cachedWrapKey = undefined;
  wrapKeyWasGenerated = false;
}

export function newToken(bytes = 32): string {
  return bytesToBase64(randomBytes(bytes));
}

export function newOtpCode(): string {
  const n = randomBytes(3).readUIntBE(0, 3) % 1_000_000;
  return n.toString().padStart(6, '0');
}
