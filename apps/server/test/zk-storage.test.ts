import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import Database from 'better-sqlite3';
import {
  createRegistrationBundle,
  sealForRecipient,
} from '@chat2chat/messenger-crypto';
import { jsonFetch, startTestServer } from './helpers.js';
import type { FastifyInstance } from 'fastify';

async function registerZk(
  baseUrl: string,
  email: string,
  username: string,
  code: string,
) {
  const bundle = createRegistrationBundle({
    storageMode: 'zero_knowledge',
    decryptionCode: code,
  });
  const reg = await jsonFetch(baseUrl, '/auth/register', {
    body: {
      email,
      username,
      password: 'password123',
      storageMode: 'zero_knowledge',
      publicKeyB64: bundle.publicKeyB64,
      wrappedPrivateKey: bundle.wrappedPrivateKey,
      kdfSaltB64: bundle.kdfSaltB64,
      kdfIterations: bundle.kdfIterations,
    },
  });
  assert.equal(reg.status, 201);
  const ver = await jsonFetch(baseUrl, '/auth/verify-email', {
    body: { email, code: reg.data.verification.code },
  });
  assert.equal(ver.status, 200);
  return { user: ver.data.user, token: ver.data.session.token as string, bundle, code };
}

describe('zero-knowledge server storage has no plaintext', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let dbPath: string;

  before(async () => {
    const started = await startTestServer();
    app = started.app;
    baseUrl = started.baseUrl;
    dbPath = started.dbPath;
  });

  after(async () => {
    await app.close();
  });

  it('ZK↔ZK chat leaves both plaintext columns null and omits secrets', async () => {
    const a = await registerZk(baseUrl, 'zka@example.com', 'zka', 'zka-code-aaaaaaa');
    const b = await registerZk(baseUrl, 'zkb@example.com', 'zkb', 'zkb-code-bbbbbbb');

    const chat = await jsonFetch(baseUrl, '/chats', {
      token: a.token,
      body: { peerUserId: b.user.id },
    });
    const chatId = chat.data.chatId as string;
    const secret = 'TOP-SECRET-PLAINTEXT-SHOULD-NOT-APPEAR';

    const sent = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: a.token,
      body: {
        sealedForSelf: sealForRecipient(a.user.publicKeyB64, secret),
        sealedForPeer: sealForRecipient(b.user.publicKeyB64, secret),
      },
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));
    const messageId = sent.data.message.id as string;

    const db = new Database(dbPath, { readonly: true });
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as Record<
      string,
      unknown
    >;
    const users = db.prepare('SELECT * FROM users').all() as Array<Record<string, unknown>>;
    db.close();

    assert.equal(row.plaintext_for_a, null);
    assert.equal(row.plaintext_for_b, null);

    const dump = JSON.stringify({ row, users });
    assert.equal(dump.includes(secret), false);
    assert.equal(dump.includes(a.bundle.privateKeyB64), false);
    assert.equal(dump.includes(b.bundle.privateKeyB64), false);
    assert.equal(dump.includes(a.code), false);
    assert.equal(dump.includes(b.code), false);
  });

  it('mixed chat keeps ZK side plaintext null while server side may be readable', async () => {
    const zk = await registerZk(baseUrl, 'zkmix@example.com', 'zkmix', 'zk-mix-code-9999');
    const peerReg = await jsonFetch(baseUrl, '/auth/register', {
      body: {
        email: 'servermix@example.com',
        username: 'servermix',
        password: 'password123',
        storageMode: 'server',
      },
    });
    const peerVer = await jsonFetch(baseUrl, '/auth/verify-email', {
      body: {
        email: 'servermix@example.com',
        code: peerReg.data.verification.code,
      },
    });
    const peer = peerVer.data.user;
    const peerToken = peerVer.data.session.token as string;

    const chat = await jsonFetch(baseUrl, '/chats', {
      token: zk.token,
      body: { peerUserId: peer.id },
    });
    const chatId = chat.data.chatId as string;
    const secret = 'mixed-mode-body';

    const sent = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: zk.token,
      body: {
        sealedForSelf: sealForRecipient(zk.user.publicKeyB64, secret),
        sealedForPeer: sealForRecipient(peer.publicKeyB64, secret),
      },
    });
    assert.equal(sent.status, 200);

    const db = new Database(dbPath, { readonly: true });
    const chatRow = db
      .prepare('SELECT user_a_id, user_b_id FROM chats WHERE id = ?')
      .get(chatId) as { user_a_id: string; user_b_id: string };
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ?')
      .get(sent.data.message.id) as Record<string, unknown>;
    db.close();

    const zkIsA = chatRow.user_a_id === zk.user.id;
    if (zkIsA) {
      assert.equal(row.plaintext_for_a, null);
      assert.equal(row.plaintext_for_b, secret);
    } else {
      assert.equal(row.plaintext_for_b, null);
      assert.equal(row.plaintext_for_a, secret);
    }

    const peerMsgs = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: peerToken,
    });
    assert.equal(peerMsgs.data.messages[0].plaintext, secret);
  });
});
