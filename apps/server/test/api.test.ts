import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  createRegistrationBundle,
  openSealed,
  sealForRecipient,
  unlockZeroKnowledge,
  type SealedMessage,
} from '@chat2chat/messenger-crypto';
import { jsonFetch, startTestServer } from './helpers.js';
import type { FastifyInstance } from 'fastify';

describe('API integration', () => {
  let app: FastifyInstance;
  let baseUrl: string;

  before(async () => {
    const started = await startTestServer();
    app = started.app;
    baseUrl = started.baseUrl;
  });

  after(async () => {
    await app.close();
  });

  async function registerAndVerify(options: {
    email: string;
    username: string;
    password: string;
    storageMode: 'server' | 'zero_knowledge';
    decryptionCode?: string;
  }) {
    let body: Record<string, unknown> = {
      email: options.email,
      username: options.username,
      password: options.password,
      storageMode: options.storageMode,
    };
    let privateKeyB64: string | undefined;

    if (options.storageMode === 'zero_knowledge') {
      const bundle = createRegistrationBundle({
        storageMode: 'zero_knowledge',
        decryptionCode: options.decryptionCode!,
      });
      privateKeyB64 = bundle.privateKeyB64;
      body = {
        ...body,
        publicKeyB64: bundle.publicKeyB64,
        wrappedPrivateKey: bundle.wrappedPrivateKey,
        kdfSaltB64: bundle.kdfSaltB64,
        kdfIterations: bundle.kdfIterations,
      };
    }

    const reg = await jsonFetch(baseUrl, '/auth/register', { body });
    assert.equal(reg.status, 201, JSON.stringify(reg.data));
    const code = reg.data.verification.code as string;
    const ver = await jsonFetch(baseUrl, '/auth/verify-email', {
      body: { email: options.email, code },
    });
    assert.equal(ver.status, 200, JSON.stringify(ver.data));
    return {
      user: ver.data.user,
      token: ver.data.session.token as string,
      privateKeyB64,
    };
  }

  it('registers, verifies, logs in (server mode)', async () => {
    const { token, user } = await registerAndVerify({
      email: 'alice@example.com',
      username: 'alice',
      password: 'password123',
      storageMode: 'server',
    });
    assert.equal(user.storageMode, 'server');
    const me = await jsonFetch(baseUrl, '/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.email, 'alice@example.com');

    const login = await jsonFetch(baseUrl, '/auth/login', {
      body: { email: 'alice@example.com', password: 'password123' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.unlockRequired, false);
  });

  it('searches users and exchanges encrypted 1:1 messages', async () => {
    const alice = await registerAndVerify({
      email: 'alice2@example.com',
      username: 'alice2',
      password: 'password123',
      storageMode: 'server',
    });
    const bobCode = 'bob-secret-code-42';
    const bob = await registerAndVerify({
      email: 'bob@example.com',
      username: 'bobzk',
      password: 'password123',
      storageMode: 'zero_knowledge',
      decryptionCode: bobCode,
    });

    const search = await jsonFetch(baseUrl, '/users/search?q=bob', { token: alice.token });
    assert.equal(search.status, 200);
    assert.ok(search.data.users.some((u: { username: string }) => u.username === 'bobzk'));

    const chat = await jsonFetch(baseUrl, '/chats', {
      token: alice.token,
      body: { peerUserId: bob.user.id },
    });
    assert.equal(chat.status, 200);
    const chatId = chat.data.chatId as string;

    const plaintext = 'hello from alice to bob';
    const sealedForSelf = sealForRecipient(alice.user.publicKeyB64, plaintext);
    const sealedForPeer = sealForRecipient(bob.user.publicKeyB64, plaintext);

    const sent = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: alice.token,
      body: {
        sealedForSelf,
        sealedForPeer,
        plaintextHint: plaintext,
      },
    });
    assert.equal(sent.status, 200, JSON.stringify(sent.data));

    const bobMsgs = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: bob.token,
    });
    assert.equal(bobMsgs.status, 200);
    assert.equal(bobMsgs.data.messages.length, 1);
    assert.equal(bobMsgs.data.messages[0].plaintext, null);

    const unlocked = unlockZeroKnowledge({
      decryptionCode: bobCode,
      kdfSaltB64: bob.user.kdfSaltB64,
      kdfIterations: bob.user.kdfIterations,
      wrappedPrivateKey: bob.user.wrappedPrivateKey,
    });
    const opened = openSealed(
      unlocked.privateKeyB64,
      bobMsgs.data.messages[0].sealed as SealedMessage,
    );
    assert.equal(opened, plaintext);

    const list = await jsonFetch(baseUrl, '/chats', { method: 'GET', token: alice.token });
    assert.equal(list.status, 200);
    assert.ok(list.data.chats.some((c: { id: string }) => c.id === chatId));
  });

  it('rejects ZK plaintextHint', async () => {
    const zk = await registerAndVerify({
      email: 'zkonly@example.com',
      username: 'zkonly',
      password: 'password123',
      storageMode: 'zero_knowledge',
      decryptionCode: 'zk-only-code-99',
    });
    const peer = await registerAndVerify({
      email: 'peer3@example.com',
      username: 'peer3',
      password: 'password123',
      storageMode: 'server',
    });
    const chat = await jsonFetch(baseUrl, '/chats', {
      token: zk.token,
      body: { peerUserId: peer.user.id },
    });
    const chatId = chat.data.chatId as string;
    const sealedForSelf = sealForRecipient(zk.user.publicKeyB64, 'secret');
    const sealedForPeer = sealForRecipient(peer.user.publicKeyB64, 'secret');
    const sent = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: zk.token,
      body: { sealedForSelf, sealedForPeer, plaintextHint: 'secret' },
    });
    assert.equal(sent.status, 400);
  });
});
