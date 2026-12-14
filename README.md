# Chat2Chat

Private messaging monorepo. This repository contains existing E2E client apps (web/mobile/desktop) plus a new **MVP foundation**: a self-hosted API with email auth, persisted 1:1 history, WebSocket realtime, and a shared crypto package that supports **server** and **zero-knowledge** storage modes.

Design and threat model: [docs/DESIGN.md](docs/DESIGN.md)

## Quick start (MVP server)

Requirements: Node.js ≥ 20, [pnpm](https://pnpm.io) 9.

```bash
pnpm install
pnpm --filter @chat2chat/messenger-crypto build
pnpm mvp:dev          # API on http://localhost:8787
# or:
pnpm mvp:start
```

Optional Docker Compose (API only):

```bash
docker compose up --build
```

### Environment

| Variable | Default | Meaning |
|----------|---------|---------|
| `PORT` | `8787` | HTTP listen port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATABASE_PATH` | `apps/server/data/chat2chat.sqlite` (cwd-relative) | SQLite file |
| `SERVER_WRAP_KEY_B64` | ephemeral if unset | 32-byte key (base64) wrapping **server-mode** private keys |
| `APP_PUBLIC_URL` | `http://localhost:5173` | Base URL used in verification email links |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | empty | If `SMTP_HOST` is empty, OTPs are **printed to the console** |
| `NODE_ENV` | — | Set `production` to hide OTP codes from JSON responses |
| `LOG_LEVEL` | — | Set `silent` to disable Fastify request logs |

Generate a persistent server wrap key:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

## Quality checks

```bash
pnpm mvp:lint         # typecheck server + crypto
pnpm mvp:typecheck
pnpm mvp:test         # unit + API/WebSocket integration tests
pnpm mvp:e2e          # scripted two-user CLI flow (both storage modes)
```

## MVP packages

| Path | Package | Role |
|------|---------|------|
| `packages/messenger-crypto` | `@chat2chat/messenger-crypto` | Framework-free crypto: PBKDF2 wrap keys, X25519 identity, seal/open |
| `apps/server` | `@chat2chat/server` | Fastify API + SQLite + WebSocket |

Existing client apps (`apps/web`, `apps/mobile`, …) still target the historical relay architecture; they are not required to run the MVP server.

---

## HTTP API

All JSON. Authenticated routes expect `Authorization: Bearer <session-token>`.

### `GET /health`

→ `{ "ok": true }`

### `POST /auth/register`

**Server mode** (server may generate keys, or accept client keys and wrap the private key):

```json
{
  "email": "alice@example.com",
  "username": "alice",
  "password": "password123",
  "storageMode": "server"
}
```

**Zero-knowledge** (client must create the crypto bundle locally; never send the decryption code):

```json
{
  "email": "bob@example.com",
  "username": "bob",
  "password": "password123",
  "storageMode": "zero_knowledge",
  "publicKeyB64": "...",
  "wrappedPrivateKey": { "nonceB64": "...", "ciphertextB64": "..." },
  "kdfSaltB64": "...",
  "kdfIterations": 600000
}
```

→ `201` with `user`, `verification.sent`, and (non-production) `verification.code`. ZK responses include a recovery warning.

### `POST /auth/verify-email`

```json
{ "email": "alice@example.com", "code": "123456" }
```

→ `user` + `session.token`

### `POST /auth/resend-verification`

```json
{ "email": "alice@example.com" }
```

### `POST /auth/login`

```json
{ "email": "alice@example.com", "password": "password123" }
```

→ `user`, `session`, `unlockRequired` (`true` for ZK — client must unlock `user.wrappedPrivateKey` with the decryption code).

### `POST /auth/logout` / `GET /auth/me`

Bearer session required.

### `GET /users/search?q=`

Search verified users by email or username substring.

### `POST /chats`

```json
{ "peerUserId": "<uuid>" }
```

→ `{ "chatId": "<uuid>" }` (idempotent pair).

### `GET /chats`

Chat list with peer profile and last message preview (`sealed` + optional `plaintext` for server-mode callers).

### `GET /chats/:chatId/messages`

Full history for the caller (each item: `sealed`, `plaintext` or `null`).

### `POST /chats/:chatId/messages`

```json
{
  "sealedForSelf": { "ephemeralPublicKeyB64": "...", "nonceB64": "...", "ciphertextB64": "..." },
  "sealedForPeer": { "ephemeralPublicKeyB64": "...", "nonceB64": "...", "ciphertextB64": "..." },
  "plaintextHint": "optional, server-mode senders only"
}
```

### WebSocket `GET /ws?token=<session-token>`

Events:

- `{ "type": "hello", "userId": "..." }`
- `{ "type": "message", "message": { "id", "chatId", "senderId", "createdAt" } }`
- Client may send `{ "type": "ping" }` → `{ "type": "pong" }`

### Dev helper `GET /dev/otp?email=`

Returns the last OTP plaintext when `NODE_ENV !== "production"` (for tests/CLI). Prefer the console mailer output or `verification.code` in non-production register responses.

---

## Crypto library usage (future UI)

```ts
import {
  createRegistrationBundle,
  unlockZeroKnowledge,
  sealForRecipient,
  openSealed,
} from '@chat2chat/messenger-crypto';

// ZK registration (client-side only)
const bundle = createRegistrationBundle({
  storageMode: 'zero_knowledge',
  decryptionCode: 'high-entropy-code',
});
// POST publicKeyB64, wrappedPrivateKey, kdfSaltB64, kdfIterations — never the code.

// After login
const { privateKeyB64 } = unlockZeroKnowledge({
  decryptionCode: 'high-entropy-code',
  kdfSaltB64: user.kdfSaltB64,
  wrappedPrivateKey: user.wrappedPrivateKey,
});

const sealed = sealForRecipient(peerPublicKeyB64, 'hello');
const plain = openSealed(privateKeyB64, sealed);
```

---

## Legacy clients

```bash
pnpm build
pnpm dev:web      # historical web UI (production relay by default)
pnpm demo
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the older relay-oriented architecture.

## License

Private / TBD
