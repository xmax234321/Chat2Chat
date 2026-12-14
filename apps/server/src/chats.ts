import { randomUUID } from 'node:crypto';
import { getDb, nowIso } from './db.js';
import { findUserById, rowToPublicUser, type PublicUser } from './auth.js';
import {
  openSealed,
  unwrapWithRawKey,
  type SealedMessage,
} from '@chat2chat/messenger-crypto';
import { config } from './config.js';

function orderedPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

export function getOrCreateChat(userId: string, peerId: string): string {
  if (userId === peerId) throw new Error('Cannot chat with yourself');
  const [a, b] = orderedPair(userId, peerId);
  const existing = getDb()
    .prepare('SELECT id FROM chats WHERE user_a_id = ? AND user_b_id = ?')
    .get(a, b) as { id: string } | undefined;
  if (existing) return existing.id;
  const id = randomUUID();
  getDb()
    .prepare(
      `INSERT INTO chats (id, user_a_id, user_b_id, created_at) VALUES (?, ?, ?, ?)`,
    )
    .run(id, a, b, nowIso());
  return id;
}

export function listChatsForUser(userId: string) {
  const rows = getDb()
    .prepare(
      `SELECT c.*,
        CASE WHEN c.user_a_id = ? THEN c.user_b_id ELSE c.user_a_id END AS peer_id,
        (
          SELECT m.id FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_message_id,
        (
          SELECT m.created_at FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_message_at,
        (
          SELECT m.sender_id FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_sender_id,
        (
          SELECT m.sealed_for_a FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_sealed_for_a,
        (
          SELECT m.sealed_for_b FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_sealed_for_b,
        (
          SELECT m.plaintext_for_a FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_plaintext_for_a,
        (
          SELECT m.plaintext_for_b FROM messages m WHERE m.chat_id = c.id ORDER BY m.created_at DESC LIMIT 1
        ) AS last_plaintext_for_b
       FROM chats c
       WHERE c.user_a_id = ? OR c.user_b_id = ?
       ORDER BY COALESCE(last_message_at, c.created_at) DESC`,
    )
    .all(userId, userId, userId) as Array<Record<string, unknown>>;

  return rows.map((row) => {
    const peer = findUserById(String(row.peer_id));
    const chatId = String(row.id);
    const isA = String(row.user_a_id) === userId;
    return {
      id: chatId,
      peer: peer ? publicPeer(peer) : null,
      lastMessage: row.last_message_id
        ? {
            id: String(row.last_message_id),
            senderId: String(row.last_sender_id),
            createdAt: String(row.last_message_at),
            sealed: JSON.parse(
              String(isA ? row.last_sealed_for_a : row.last_sealed_for_b),
            ) as SealedMessage,
            plaintext: isA
              ? (row.last_plaintext_for_a as string | null)
              : (row.last_plaintext_for_b as string | null),
          }
        : null,
    };
  });
}

function publicPeer(row: Record<string, unknown>) {
  const u = rowToPublicUser(row);
  return {
    id: u.id,
    email: u.email,
    username: u.username,
    storageMode: u.storageMode,
    publicKeyB64: u.publicKeyB64,
  };
}

export function getChatParticipants(chatId: string): { userAId: string; userBId: string } | null {
  const row = getDb().prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  return { userAId: String(row.user_a_id), userBId: String(row.user_b_id) };
}

export function userInChat(chatId: string, userId: string): boolean {
  const p = getChatParticipants(chatId);
  if (!p) return false;
  return p.userAId === userId || p.userBId === userId;
}

export interface IncomingSealed {
  sealedForSelf: SealedMessage;
  sealedForPeer: SealedMessage;
  /** Client may include plaintext only when acting in server mode for their own readable copy. */
  plaintextHint?: string;
}

export function insertMessage(options: {
  chatId: string;
  sender: PublicUser;
  sealedForA: SealedMessage;
  sealedForB: SealedMessage;
  plaintextHint?: string;
}) {
  const chat = getDb().prepare('SELECT * FROM chats WHERE id = ?').get(options.chatId) as
    | Record<string, unknown>
    | undefined;
  if (!chat) throw new Error('Chat not found');

  const userA = findUserById(String(chat.user_a_id))!;
  const userB = findUserById(String(chat.user_b_id))!;
  const a = rowToPublicUser(userA);
  const b = rowToPublicUser(userB);

  let plaintextForA: string | null = null;
  let plaintextForB: string | null = null;

  // Server-readable copies: for server-mode users, decrypt using server wrap key
  // or accept plaintextHint from a server-mode sender for their own side.
  if (a.storageMode === 'server') {
    plaintextForA = tryDecryptForUser(a, options.sealedForA) ?? null;
  }
  if (b.storageMode === 'server') {
    plaintextForB = tryDecryptForUser(b, options.sealedForB) ?? null;
  }

  // If decryption failed but server-mode sender provided hint, apply to sender side only.
  if (options.plaintextHint && options.sender.storageMode === 'server') {
    if (options.sender.id === a.id && a.storageMode === 'server') {
      plaintextForA = options.plaintextHint;
    }
    if (options.sender.id === b.id && b.storageMode === 'server') {
      plaintextForB = options.plaintextHint;
    }
  }

  const id = randomUUID();
  const createdAt = nowIso();
  getDb()
    .prepare(
      `INSERT INTO messages (
        id, chat_id, sender_id, created_at,
        sealed_for_a, sealed_for_b, plaintext_for_a, plaintext_for_b
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      options.chatId,
      options.sender.id,
      createdAt,
      JSON.stringify(options.sealedForA),
      JSON.stringify(options.sealedForB),
      plaintextForA,
      plaintextForB,
    );

  return {
    id,
    chatId: options.chatId,
    senderId: options.sender.id,
    createdAt,
    sealedForA: options.sealedForA,
    sealedForB: options.sealedForB,
    plaintextForA,
    plaintextForB,
  };
}

function tryDecryptForUser(user: PublicUser, sealed: SealedMessage): string | null {
  try {
    const privateKeyB64 = unwrapWithRawKey(config.serverWrapKey, user.wrappedPrivateKey);
    return openSealed(privateKeyB64, sealed);
  } catch {
    return null;
  }
}

export function listMessages(chatId: string, userId: string, limit = 200) {
  if (!userInChat(chatId, userId)) throw new Error('Forbidden');
  const chat = getDb().prepare('SELECT * FROM chats WHERE id = ?').get(chatId) as Record<
    string,
    unknown
  >;
  const isA = String(chat.user_a_id) === userId;
  const rows = getDb()
    .prepare(
      `SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at ASC LIMIT ?`,
    )
    .all(chatId, limit) as Array<Record<string, unknown>>;

  return rows.map((row) => ({
    id: String(row.id),
    chatId: String(row.chat_id),
    senderId: String(row.sender_id),
    createdAt: String(row.created_at),
    sealed: JSON.parse(String(isA ? row.sealed_for_a : row.sealed_for_b)) as SealedMessage,
    plaintext: isA
      ? (row.plaintext_for_a as string | null)
      : (row.plaintext_for_b as string | null),
  }));
}

/** Used by tests: inspect raw message row for ZK plaintext leakage. */
export function getRawMessage(messageId: string) {
  return getDb().prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as
    | Record<string, unknown>
    | undefined;
}
