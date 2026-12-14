import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import WebSocket from 'ws';
import { sealForRecipient } from '@chat2chat/messenger-crypto';
import { jsonFetch, startTestServer } from './helpers.js';
import type { FastifyInstance } from 'fastify';

describe('WebSocket realtime', () => {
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

  it('pushes message events to the peer', async () => {
    const aReg = await jsonFetch(baseUrl, '/auth/register', {
      body: {
        email: 'wsa@example.com',
        username: 'wsa',
        password: 'password123',
        storageMode: 'server',
      },
    });
    const aVer = await jsonFetch(baseUrl, '/auth/verify-email', {
      body: { email: 'wsa@example.com', code: aReg.data.verification.code },
    });
    const bReg = await jsonFetch(baseUrl, '/auth/register', {
      body: {
        email: 'wsb@example.com',
        username: 'wsb',
        password: 'password123',
        storageMode: 'server',
      },
    });
    const bVer = await jsonFetch(baseUrl, '/auth/verify-email', {
      body: { email: 'wsb@example.com', code: bReg.data.verification.code },
    });

    const aToken = aVer.data.session.token as string;
    const bToken = bVer.data.session.token as string;
    const alice = aVer.data.user;
    const bob = bVer.data.user;

    const chat = await jsonFetch(baseUrl, '/chats', {
      token: aToken,
      body: { peerUserId: bob.id },
    });
    assert.equal(chat.status, 200);
    const chatId = chat.data.chatId as string;

    const wsUrl = `${baseUrl.replace('http', 'ws')}/ws?token=${encodeURIComponent(bToken)}`;
    const ws = new WebSocket(wsUrl);

    const messages: unknown[] = [];
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket open/hello timeout')), 5000);
      ws.on('error', reject);
      ws.on('message', (raw) => {
        const data = JSON.parse(String(raw));
        messages.push(data);
        if ((data as { type: string }).type === 'hello') {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    const text = 'realtime ping';
    const sendRes = await jsonFetch(baseUrl, `/chats/${chatId}/messages`, {
      token: aToken,
      body: {
        sealedForSelf: sealForRecipient(alice.publicKeyB64, text),
        sealedForPeer: sealForRecipient(bob.publicKeyB64, text),
        plaintextHint: text,
      },
    });
    assert.equal(sendRes.status, 200, JSON.stringify(sendRes.data));

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const hit = messages.find(
        (d) =>
          (d as { type?: string; message?: { chatId?: string } }).type === 'message' &&
          (d as { message: { chatId: string } }).message.chatId === chatId,
      );
      if (hit) {
        assert.equal((hit as { message: { senderId: string } }).message.senderId, alice.id);
        ws.close();
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    ws.close();
    assert.fail(`WebSocket timeout; seen=${JSON.stringify(messages)}`);
  });
});
