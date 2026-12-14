import bcrypt from 'bcryptjs';
import { createHash, randomUUID } from 'node:crypto';
import { getDb, nowIso } from './db.js';
import { config, newOtpCode, newToken } from './config.js';
import { sendVerificationEmail } from './mailer.js';

const BCRYPT_ROUNDS = 12;

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, hash: string): boolean {
  return bcrypt.compareSync(password, hash);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface PublicUser {
  id: string;
  email: string;
  username: string;
  storageMode: 'server' | 'zero_knowledge';
  publicKeyB64: string;
  emailVerified: boolean;
  kdfSaltB64: string | null;
  kdfIterations: number | null;
  wrappedPrivateKey: {
    nonceB64: string;
    ciphertextB64: string;
  };
}

export function rowToPublicUser(row: Record<string, unknown>): PublicUser {
  return {
    id: String(row.id),
    email: String(row.email),
    username: String(row.username),
    storageMode: row.storage_mode as 'server' | 'zero_knowledge',
    publicKeyB64: String(row.public_key_b64),
    emailVerified: Boolean(row.email_verified),
    kdfSaltB64: row.kdf_salt_b64 == null ? null : String(row.kdf_salt_b64),
    kdfIterations: row.kdf_iterations == null ? null : Number(row.kdf_iterations),
    wrappedPrivateKey: {
      nonceB64: String(row.wrapped_private_key_nonce_b64),
      ciphertextB64: String(row.wrapped_private_key_ciphertext_b64),
    },
  };
}

export function findUserByEmail(email: string) {
  return getDb()
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .get(email) as Record<string, unknown> | undefined;
}

export function findUserById(id: string) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
}

export function findUserByUsername(username: string) {
  return getDb()
    .prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE')
    .get(username) as Record<string, unknown> | undefined;
}

export async function issueEmailOtp(email: string, purpose: string): Promise<string> {
  const code = newOtpCode();
  const id = randomUUID();
  const created = nowIso();
  const expires = new Date(Date.now() + config.otpTtlMs).toISOString();
  getDb()
    .prepare(
      `INSERT INTO email_otps (id, email, code_hash, purpose, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, email.toLowerCase(), hashToken(code), purpose, expires, created);

  const link = `${config.appPublicUrl}/verify?email=${encodeURIComponent(email)}&code=${code}`;
  await sendVerificationEmail({ email, code, link });
  return code;
}

export function consumeEmailOtp(email: string, code: string, purpose: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT * FROM email_otps
       WHERE email = ? COLLATE NOCASE AND purpose = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(email.toLowerCase(), purpose) as Record<string, unknown> | undefined;
  if (!row) return false;
  if (new Date(String(row.expires_at)).getTime() < Date.now()) return false;
  if (hashToken(code) !== String(row.code_hash)) return false;
  getDb()
    .prepare('UPDATE email_otps SET consumed_at = ? WHERE id = ?')
    .run(nowIso(), String(row.id));
  return true;
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = newToken();
  const id = randomUUID();
  const created = nowIso();
  const expiresAt = new Date(Date.now() + config.sessionTtlMs).toISOString();
  getDb()
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(id, userId, hashToken(token), created, expiresAt);
  return { token, expiresAt };
}

export function userFromSessionToken(token: string): PublicUser | null {
  const row = getDb()
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
    .get(hashToken(token), nowIso()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return rowToPublicUser(row);
}

export function revokeSession(token: string): void {
  getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
