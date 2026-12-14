import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  generateIdentityKeyPair,
  wrapWithRawKey,
  type SealedMessage,
} from '@chat2chat/messenger-crypto';
import { config } from './config.js';
import { getDb, nowIso } from './db.js';
import {
  consumeEmailOtp,
  createSession,
  findUserByEmail,
  findUserByUsername,
  hashPassword,
  issueEmailOtp,
  revokeSession,
  rowToPublicUser,
  userFromSessionToken,
  verifyPassword,
  type PublicUser,
} from './auth.js';
import {
  getOrCreateChat,
  insertMessage,
  listChatsForUser,
  listMessages,
  userInChat,
} from './chats.js';
import { broadcastToUsers } from './ws-hub.js';

const wrappedKeySchema = z.object({
  nonceB64: z.string().min(1),
  ciphertextB64: z.string().min(1),
});

const registerSchema = z.discriminatedUnion('storageMode', [
  z.object({
    email: z.string().email(),
    username: z
      .string()
      .min(3)
      .max(32)
      .regex(/^[a-zA-Z0-9_]+$/),
    password: z.string().min(8).max(128),
    storageMode: z.literal('server'),
    /** Optional: client-generated public key. If omitted, server generates the identity. */
    publicKeyB64: z.string().min(16).optional(),
    /** Optional: plaintext private key (server mode only). Server wraps and discards. */
    privateKeyB64: z.string().min(16).optional(),
  }),
  z.object({
    email: z.string().email(),
    username: z
      .string()
      .min(3)
      .max(32)
      .regex(/^[a-zA-Z0-9_]+$/),
    password: z.string().min(8).max(128),
    storageMode: z.literal('zero_knowledge'),
    publicKeyB64: z.string().min(16),
    wrappedPrivateKey: wrappedKeySchema,
    kdfSaltB64: z.string().min(1),
    kdfIterations: z.number().int().positive(),
  }),
]);

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const verifySchema = z.object({
  email: z.string().email(),
  code: z.string().min(4).max(12),
});

const searchSchema = z.object({
  q: z.string().min(1).max(128),
});

const createChatSchema = z.object({
  peerUserId: z.string().uuid(),
});

const sealedSchema = z.object({
  ephemeralPublicKeyB64: z.string(),
  nonceB64: z.string(),
  ciphertextB64: z.string(),
});

const sendMessageSchema = z.object({
  sealedForSelf: sealedSchema,
  sealedForPeer: sealedSchema,
  plaintextHint: z.string().max(16_000).optional(),
});

/** In-memory OTP plaintext for non-production / test retrieval via /dev/otp */
export const lastOtpByEmail = new Map<string, string>();

function bearerToken(req: FastifyRequest): string | null {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return null;
  return h.slice('Bearer '.length).trim() || null;
}

async function requireUser(req: FastifyRequest): Promise<PublicUser> {
  const token = bearerToken(req);
  if (!token) {
    const err = new Error('Unauthorized') as Error & { statusCode: number };
    err.statusCode = 401;
    throw err;
  }
  const user = userFromSessionToken(token);
  if (!user) {
    const err = new Error('Unauthorized') as Error & { statusCode: number };
    err.statusCode = 401;
    throw err;
  }
  return user;
}

export async function registerRoutes(app: FastifyInstance): Promise<void> {
  app.get('/health', async () => ({ ok: true }));

  app.get('/dev/otp', async (req, reply) => {
    if (process.env.NODE_ENV === 'production') {
      return reply.code(404).send({ error: 'Not found' });
    }
    const email = String((req.query as { email?: string }).email ?? '');
    if (!email) return reply.code(400).send({ error: 'email required' });
    const code = lastOtpByEmail.get(email.toLowerCase());
    if (!code) return reply.code(404).send({ error: 'OTP plaintext unavailable' });
    return { email, code };
  });

  app.post('/auth/register', async (req, reply) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: 'Invalid body', details: parsed.error.flatten() });
    }
    const body = parsed.data;

    if (findUserByEmail(body.email)) {
      return reply.code(409).send({ error: 'Email already registered' });
    }
    if (findUserByUsername(body.username)) {
      return reply.code(409).send({ error: 'Username taken' });
    }

    let publicKeyB64: string;
    let wrappedNonce: string;
    let wrappedCipher: string;
    let kdfSaltB64: string | null = null;
    let kdfIterations: number | null = null;

    if (body.storageMode === 'server') {
      const identity =
        body.publicKeyB64 && body.privateKeyB64
          ? { publicKeyB64: body.publicKeyB64, privateKeyB64: body.privateKeyB64 }
          : generateIdentityKeyPair();
      const wrapped = wrapWithRawKey(config.serverWrapKey, identity.privateKeyB64);
      publicKeyB64 = identity.publicKeyB64;
      wrappedNonce = wrapped.nonceB64;
      wrappedCipher = wrapped.ciphertextB64;
    } else {
      publicKeyB64 = body.publicKeyB64;
      wrappedNonce = body.wrappedPrivateKey.nonceB64;
      wrappedCipher = body.wrappedPrivateKey.ciphertextB64;
      kdfSaltB64 = body.kdfSaltB64;
      kdfIterations = body.kdfIterations;
    }

    const id = randomUUID();
    getDb()
      .prepare(
        `INSERT INTO users (
          id, email, username, password_hash, storage_mode,
          public_key_b64, wrapped_private_key_nonce_b64, wrapped_private_key_ciphertext_b64,
          kdf_salt_b64, kdf_iterations, email_verified, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(
        id,
        body.email.toLowerCase(),
        body.username,
        hashPassword(body.password),
        body.storageMode,
        publicKeyB64,
        wrappedNonce,
        wrappedCipher,
        kdfSaltB64,
        kdfIterations,
        nowIso(),
      );

    const code = await issueEmailOtp(body.email, 'verify');
    lastOtpByEmail.set(body.email.toLowerCase(), code);

    const user = rowToPublicUser(findUserByEmail(body.email)!);
    return reply.code(201).send({
      user,
      verification: {
        sent: true,
        code: process.env.NODE_ENV === 'production' ? undefined : code,
      },
      warning:
        body.storageMode === 'zero_knowledge'
          ? 'Zero-knowledge mode: if you lose your decryption code, history cannot be recovered by the server.'
          : undefined,
    });
  });

  app.post('/auth/verify-email', async (req, reply) => {
    const body = verifySchema.parse(req.body);
    const ok = consumeEmailOtp(body.email, body.code, 'verify');
    if (!ok) return reply.code(400).send({ error: 'Invalid or expired code' });
    getDb()
      .prepare('UPDATE users SET email_verified = 1 WHERE email = ? COLLATE NOCASE')
      .run(body.email.toLowerCase());
    const user = findUserByEmail(body.email);
    if (!user) return reply.code(404).send({ error: 'User not found' });
    const session = createSession(String(user.id));
    return {
      user: rowToPublicUser(user),
      session: { token: session.token, expiresAt: session.expiresAt },
    };
  });

  app.post('/auth/resend-verification', async (req, reply) => {
    const body = z.object({ email: z.string().email() }).parse(req.body);
    const user = findUserByEmail(body.email);
    if (!user) return reply.code(404).send({ error: 'User not found' });
    if (user.email_verified) return { sent: false, reason: 'already_verified' };
    const code = await issueEmailOtp(body.email, 'verify');
    lastOtpByEmail.set(body.email.toLowerCase(), code);
    return {
      sent: true,
      code: process.env.NODE_ENV === 'production' ? undefined : code,
    };
  });

  app.post('/auth/login', async (req, reply) => {
    const body = loginSchema.parse(req.body);
    const row = findUserByEmail(body.email);
    if (!row || !verifyPassword(body.password, String(row.password_hash))) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }
    if (!row.email_verified) {
      return reply.code(403).send({ error: 'Email not verified' });
    }
    const session = createSession(String(row.id));
    return {
      user: rowToPublicUser(row),
      session: { token: session.token, expiresAt: session.expiresAt },
      unlockRequired: row.storage_mode === 'zero_knowledge',
    };
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = bearerToken(req);
    if (!token) return reply.code(401).send({ error: 'Unauthorized' });
    revokeSession(token);
    return { ok: true };
  });

  app.get('/auth/me', async (req, reply) => {
    try {
      const user = await requireUser(req);
      return { user };
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
  });

  app.get('/users/search', async (req, reply) => {
    let user: PublicUser;
    try {
      user = await requireUser(req);
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    const { q } = searchSchema.parse(req.query);
    // Escape LIKE metacharacters so "_" / "%" are matched literally.
    const like = `%${q.replace(/([%_\\])/g, '\\$1')}%`;
    const rows = getDb()
      .prepare(
        `SELECT id, email, username, storage_mode, public_key_b64, email_verified
         FROM users
         WHERE email_verified = 1
           AND id != ?
           AND (
             email LIKE ? ESCAPE '\\' COLLATE NOCASE
             OR username LIKE ? ESCAPE '\\' COLLATE NOCASE
           )
         LIMIT 20`,
      )
      .all(user.id, like, like) as Array<Record<string, unknown>>;
    return {
      users: rows.map((r) => ({
        id: String(r.id),
        email: String(r.email),
        username: String(r.username),
        storageMode: r.storage_mode,
        publicKeyB64: String(r.public_key_b64),
      })),
    };
  });

  app.post('/chats', async (req, reply) => {
    let user: PublicUser;
    try {
      user = await requireUser(req);
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    const body = createChatSchema.parse(req.body);
    const peer = getDb().prepare('SELECT * FROM users WHERE id = ?').get(body.peerUserId) as
      | Record<string, unknown>
      | undefined;
    if (!peer || !peer.email_verified) {
      return reply.code(404).send({ error: 'Peer not found' });
    }
    const chatId = getOrCreateChat(user.id, body.peerUserId);
    return { chatId };
  });

  app.get('/chats', async (req, reply) => {
    let user: PublicUser;
    try {
      user = await requireUser(req);
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    return { chats: listChatsForUser(user.id) };
  });

  app.get('/chats/:chatId/messages', async (req, reply) => {
    let user: PublicUser;
    try {
      user = await requireUser(req);
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    const chatId = (req.params as { chatId: string }).chatId;
    if (!userInChat(chatId, user.id)) {
      return reply.code(403).send({ error: 'Forbidden' });
    }
    return { messages: listMessages(chatId, user.id) };
  });

  app.post('/chats/:chatId/messages', async (req, reply) => {
    let user: PublicUser;
    try {
      user = await requireUser(req);
    } catch {
      return reply.code(401).send({ error: 'Unauthorized' });
    }
    const chatId = (req.params as { chatId: string }).chatId;
    if (!userInChat(chatId, user.id)) {
      return reply.code(403).send({ error: 'Forbidden' });
    }
    const body = sendMessageSchema.parse(req.body);
    const chat = getDb().prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as Record<
      string,
      unknown
    >;
    const isA = String(chat.user_a_id) === user.id;
    const sealedForA = (isA ? body.sealedForSelf : body.sealedForPeer) as SealedMessage;
    const sealedForB = (isA ? body.sealedForPeer : body.sealedForSelf) as SealedMessage;

    if (body.plaintextHint && user.storageMode !== 'server') {
      return reply.code(400).send({
        error: 'plaintextHint only allowed for server storage mode',
      });
    }

    const message = insertMessage({
      chatId,
      sender: user,
      sealedForA,
      sealedForB,
      plaintextHint: body.plaintextHint,
    });

    const peerId = isA ? String(chat.user_b_id) : String(chat.user_a_id);
    broadcastToUsers([user.id, peerId], {
      type: 'message',
      message: {
        id: message.id,
        chatId: message.chatId,
        senderId: message.senderId,
        createdAt: message.createdAt,
      },
    });

    return {
      message: {
        id: message.id,
        chatId: message.chatId,
        senderId: message.senderId,
        createdAt: message.createdAt,
        sealed: isA ? message.sealedForA : message.sealedForB,
        plaintext: isA ? message.plaintextForA : message.plaintextForB,
      },
    };
  });
}
