import type { WebSocket } from 'ws';

type Client = {
  userId: string;
  socket: WebSocket;
};

const clients = new Set<Client>();

export function addWsClient(userId: string, socket: WebSocket): void {
  clients.add({ userId, socket });
}

export function removeWsClient(socket: WebSocket): void {
  for (const c of clients) {
    if (c.socket === socket) clients.delete(c);
  }
}

export function clearWsClients(): void {
  for (const c of clients) {
    try {
      c.socket.close();
    } catch {
      /* ignore */
    }
  }
  clients.clear();
}

export function broadcastToUsers(userIds: string[], payload: unknown): void {
  const data = JSON.stringify(payload);
  const targets = new Set(userIds);
  for (const c of [...clients]) {
    if (c.socket.readyState !== 1) {
      clients.delete(c);
      continue;
    }
    if (targets.has(c.userId)) {
      c.socket.send(data);
    }
  }
}
