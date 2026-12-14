/**
 * Scripted end-to-end flow (no UI):
 * 1. Start an in-process server
 * 2. Register Alice (server mode) and Bob (zero-knowledge)
 * 3. Verify email, login, search, chat, send messages both ways
 * 4. Re-login Bob and unlock with decryption code to read history
 * 5. Assert ZK storage has no plaintext
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import WebSocket from 'ws';
import {
  bytesToBase64,
  createRegistrationBundle,
  createServerWrapKey,
  openSealed,
  sealForRecipient,
  unlockZeroKnowledge,
  type SealedMessage,
} from '@chat2chat/messenger-crypto';

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c2c-e2e-'));
  const dbPath = path.join(dir, 'e2e.sqlite');
  process.env.DATABASE_PATH = dbPath;
  process.env.LOG_LEVEL = 'silent';
  process.env.NODE_ENV = 'test';
  process.env.SERVER_WRAP_KEY_B64 = bytesToBase64(createServerWrapKey());

  const { resetServerWrapKeyCache } = await import('../src/config.js');
  resetServerWrapKeyCache();
  const { buildApp } = await import('../src/app.js');
  const app = await buildApp({ dbPath });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const log = (msg: string) => console.log(`[e2e] ${msg}`);

  async function api(pathname: string, options: { method?: string; token?: string; body?: unknown } = {}) {
    const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
    const headers: Record<string, string> = {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.body);
    } else if (method !== 'GET' && method !== 'HEAD') {
      headers['content-type'] = 'application/json';
      body = '{}';
    }
    const res = await fetch(`${baseUrl}${pathname}`, { method, headers, body });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(`${method} ${pathname} -> ${res.status} ${JSON.stringify(data)}`);
    }
    return data;
  }

  log('health check');
  assert.equal((await api('/health')).ok, true);

  log('register Alice (server mode)');
  const aliceReg = await api('/auth/register', {
    body: {
      email: 'alice@e2e.local',
      username: 'alice_e2e',
      password: 'password123',
      storageMode: 'server',
    },
  });

  log('register Bob (zero-knowledge)');
  const bobCode = 'bob-e2e-decryption-code';
  const bobBundle = createRegistrationBundle({
    storageMode: 'zero_knowledge',
    decryptionCode: bobCode,
  });
  // Keep private key only in this process memory for the first device session.
  let bobPrivateKey = bobBundle.privateKeyB64;
  const bobReg = await api('/auth/register', {
    body: {
      email: 'bob@e2e.local',
      username: 'bob_e2e',
      password: 'password123',
      storageMode: 'zero_knowledge',
      publicKeyB64: bobBundle.publicKeyB64,
      wrappedPrivateKey: bobBundle.wrappedPrivateKey,
      kdfSaltB64: bobBundle.kdfSaltB64,
      kdfIterations: bobBundle.kdfIterations,
    },
  });
  assert.match(String(bobReg.warning), /cannot be recovered/i);

  log('verify emails');
  const aliceSession = await api('/auth/verify-email', {
    body: { email: 'alice@e2e.local', code: aliceReg.verification.code },
  });
  const bobSession = await api('/auth/verify-email', {
    body: { email: 'bob@e2e.local', code: bobReg.verification.code },
  });

  const alice = aliceSession.user;
  const bob = bobSession.user;
  let aliceToken = aliceSession.session.token as string;
  let bobToken = bobSession.session.token as string;

  log('Alice searches for Bob');
  const search = await api('/users/search?q=bob_e2e', { token: aliceToken });
  assert.equal(search.users[0].id, bob.id);

  log('create chat + connect Bob WebSocket');
  const { chatId } = await api('/chats', {
    token: aliceToken,
    body: { peerUserId: bob.id },
  });

  const ws = new WebSocket(baseUrl.replace('http', 'ws') + `/ws?token=${encodeURIComponent(bobToken)}`);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });
  const wsEvent = new Promise<unknown>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('ws timeout')), 5000);
    ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === 'message' && msg.message?.chatId === chatId) {
        clearTimeout(t);
        resolve(msg);
      }
    });
  });

  log('Alice sends message to Bob');
  const text1 = 'Hello Bob from Alice (server mode)';
  await api(`/chats/${chatId}/messages`, {
    token: aliceToken,
    body: {
      sealedForSelf: sealForRecipient(alice.publicKeyB64, text1),
      sealedForPeer: sealForRecipient(bob.publicKeyB64, text1),
      plaintextHint: text1,
    },
  });
  await wsEvent;
  ws.close();

  log('Bob decrypts with in-memory private key');
  let bobMsgs = await api(`/chats/${chatId}/messages`, { token: bobToken });
  assert.equal(bobMsgs.messages[0].plaintext, null);
  assert.equal(openSealed(bobPrivateKey, bobMsgs.messages[0].sealed as SealedMessage), text1);

  log('Bob replies');
  const text2 = 'Hi Alice — ZK reply';
  await api(`/chats/${chatId}/messages`, {
    token: bobToken,
    body: {
      sealedForSelf: sealForRecipient(bob.publicKeyB64, text2),
      sealedForPeer: sealForRecipient(alice.publicKeyB64, text2),
    },
  });

  log('Alice sees both messages; server-readable plaintext present for her');
  const aliceMsgs = await api(`/chats/${chatId}/messages`, { token: aliceToken });
  assert.equal(aliceMsgs.messages.length, 2);
  assert.ok(aliceMsgs.messages.some((m: { plaintext: string | null }) => m.plaintext === text1));

  log('Bob logs out and back in on a "new device", unlocks with decryption code');
  await api('/auth/logout', { method: 'POST', token: bobToken });
  bobPrivateKey = ''; // simulate forgetting in-memory key
  const bobLogin = await api('/auth/login', {
    body: { email: 'bob@e2e.local', password: 'password123' },
  });
  assert.equal(bobLogin.unlockRequired, true);
  bobToken = bobLogin.session.token;
  const unlocked = unlockZeroKnowledge({
    decryptionCode: bobCode,
    kdfSaltB64: bobLogin.user.kdfSaltB64,
    kdfIterations: bobLogin.user.kdfIterations,
    wrappedPrivateKey: bobLogin.user.wrappedPrivateKey,
  });
  bobPrivateKey = unlocked.privateKeyB64;

  bobMsgs = await api(`/chats/${chatId}/messages`, { token: bobToken });
  assert.equal(bobMsgs.messages.length, 2);
  for (const m of bobMsgs.messages) {
    assert.equal(m.plaintext, null);
    const opened = openSealed(bobPrivateKey, m.sealed as SealedMessage);
    assert.ok(opened === text1 || opened === text2);
  }

  log('assert SQLite keeps Bob (ZK) plaintext columns null; code/private key absent');
  const db = new Database(dbPath, { readonly: true });
  const chatRow = db
    .prepare('SELECT user_a_id, user_b_id FROM chats WHERE id = ?')
    .get(chatId) as { user_a_id: string; user_b_id: string };
  const rows = db.prepare('SELECT * FROM messages').all() as Array<Record<string, unknown>>;
  const bobIsA = chatRow.user_a_id === bob.id;
  for (const row of rows) {
    if (bobIsA) assert.equal(row.plaintext_for_a, null);
    else assert.equal(row.plaintext_for_b, null);
  }
  const dump = JSON.stringify(rows);
  // Alice is server-mode: her plaintext column may contain message bodies (by design).
  assert.equal(dump.includes(bobCode), false);
  assert.equal(dump.includes(bobBundle.privateKeyB64), false);
  db.close();

  log('chat list shows last message metadata');
  const list = await api('/chats', { method: 'GET', token: aliceToken });
  assert.equal(list.chats[0].id, chatId);
  assert.ok(list.chats[0].lastMessage);

  await app.close();
  console.log('[e2e] OK — two users, both storage modes, realtime + persisted history');
}

main().catch((err) => {
  console.error('[e2e] FAILED', err);
  process.exit(1);
});
