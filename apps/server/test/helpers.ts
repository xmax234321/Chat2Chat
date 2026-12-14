import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bytesToBase64, createServerWrapKey } from '@chat2chat/messenger-crypto';
import type { FastifyInstance } from 'fastify';

export function prepareTestEnv(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c2c-'));
  const dbPath = path.join(dir, 'test.sqlite');
  process.env.DATABASE_PATH = dbPath;
  process.env.LOG_LEVEL = 'silent';
  process.env.NODE_ENV = 'test';
  if (!process.env.SERVER_WRAP_KEY_B64) {
    process.env.SERVER_WRAP_KEY_B64 = bytesToBase64(createServerWrapKey());
  }
  return dbPath;
}

export async function startTestServer(): Promise<{
  app: FastifyInstance;
  baseUrl: string;
  dbPath: string;
}> {
  const dbPath = prepareTestEnv();
  // Dynamic import after env is set so config picks it up.
  const { resetServerWrapKeyCache } = await import('../src/config.js');
  resetServerWrapKeyCache();
  const { buildApp } = await import('../src/app.js');
  const app = await buildApp({ dbPath });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('No address');
  return { app, baseUrl: `http://127.0.0.1:${address.port}`, dbPath };
}

export async function jsonFetch(
  baseUrl: string,
  pathname: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  return { status: res.status, data };
}
