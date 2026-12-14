import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import { config } from './config.js';
import { initDb, closeDb } from './db.js';
import { registerRoutes } from './routes.js';
import { userFromSessionToken } from './auth.js';
import { addWsClient, clearWsClients, removeWsClient } from './ws-hub.js';

export async function buildApp(options?: { dbPath?: string }) {
  clearWsClients();
  initDb(options?.dbPath ?? config.dbPath);
  const app = Fastify({
    logger: process.env.LOG_LEVEL === 'silent' ? false : true,
  });

  await app.register(cors, { origin: true });
  await app.register(websocket);
  await registerRoutes(app);

  app.get('/ws', { websocket: true }, (socket, req) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const token = url.searchParams.get('token') ?? url.searchParams.get('access_token');
    if (!token) {
      socket.close(4401, 'Unauthorized');
      return;
    }
    const user = userFromSessionToken(token);
    if (!user) {
      socket.close(4401, 'Unauthorized');
      return;
    }
    addWsClient(user.id, socket);
    socket.send(JSON.stringify({ type: 'hello', userId: user.id }));
    socket.on('close', () => removeWsClient(socket));
    socket.on('error', () => removeWsClient(socket));
    socket.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string };
        if (msg.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        /* ignore */
      }
    });
  });

  app.addHook('onClose', async () => {
    clearWsClients();
    closeDb();
  });

  return app;
}
