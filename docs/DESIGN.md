# Chat2Chat MVP — Design & Threat Model

This document describes the **foundation MVP** added in this repository: a Node.js API with persisted 1:1 chats, email auth, WebSocket fan-out, and a framework-free client crypto library (`@chat2chat/messenger-crypto`). A web UI is intentionally out of scope for this iteration.

The older client-only / relay-oriented apps under `apps/web`, `apps/mobile`, etc. remain in the monorepo but are **not** wired to this MVP server yet.

## Goals

- Registration and login by **email** (OTP / link verification).
- **Persisted** chat history available after re-login and on other devices.
- Two **storage modes** chosen at registration:
  1. **Server mode** — server can read the user’s message plaintext.
  2. **Zero-knowledge (ZK) mode** — ciphertext only; decryption key never leaves the client.
- Realtime delivery over **WebSocket**.
- Honest documentation of what the server still learns.

## Stack

| Piece | Choice | Why |
|-------|--------|-----|
| API | Fastify + TypeScript | Simple, fast, first-class TypeScript |
| Realtime | `@fastify/websocket` | Same process as HTTP |
| DB | SQLite via `better-sqlite3` | Zero ops for local MVP; single-file migrations in code |
| Crypto lib | `@noble/*` (PBKDF2-SHA256, X25519, AES-GCM) | Audited primitives; works in Node and browsers (no React) |
| Mail | Nodemailer or **console dev mailer** | SMTP optional via env |

## Storage modes

### Identity keys

Every user has an **X25519** identity keypair.

| Mode | Where the private key lives | Who can unwrap it |
|------|-----------------------------|-------------------|
| Server | Wrapped with `SERVER_WRAP_KEY` and stored in DB | Server (and thus operators / anyone with the wrap key + DB) |
| Zero-knowledge | Wrapped with a key derived from the user’s **decryption code** (PBKDF2-SHA256, 600k iterations, random salt) | Only a client that knows the code |

In ZK mode the decryption code:

- is entered on each device/session to unlock history;
- is **never** sent to the server (clients must upload `publicKey` + `wrappedPrivateKey` + KDF params only);
- is **not recoverable** by the server — users are warned at registration.

Keys stay in **process memory** on the client after unlock; the library does not persist them.

### Messages

Each 1:1 message stores **two sealed boxes** (ephemeral X25519 ECDH + AES-GCM), one for each chat participant (`sealed_for_a`, `sealed_for_b`).

Additionally:

- For **server-mode** participants, the server attempts to decrypt their sealed box with the server wrap key and stores the result in `plaintext_for_*`.
- For **ZK** participants, `plaintext_for_*` stays `NULL`. Clients that are in server mode may also send an optional `plaintextHint` for their own side; ZK senders are rejected if they try.

This makes mixed-mode chats work: each recipient always has a sealed box for their public key; the server only gains plaintext for server-mode users.

```
Sender client                     Server                         Recipient client
  │ seal(self_pub, body)            │                                  │
  │ seal(peer_pub, body)            │                                  │
  │──── POST /messages ────────────►│ store sealed_a + sealed_b        │
  │                                 │ maybe fill plaintext for         │
  │                                 │   server-mode sides              │
  │                                 │──── WS event (metadata) ────────►│
  │                                 │◄── GET history (sealed + null) ──│
  │                                 │                                  │ unlock + openSealed
```

## What the server always sees (metadata)

Even in ZK mode the server learns:

- Email, username, password hash, storage mode flag
- Public identity key
- Wrapped private key blob + KDF salt/iterations (not the code)
- That user A chats with user B (social graph)
- Message timestamps, message ids, sender id, approximate ciphertext sizes
- Online presence via WebSocket connections
- IP addresses and normal HTTP/TLS logs (deployment dependent)

The server does **not** (by design) learn ZK message plaintext or the ZK decryption code, assuming clients behave and TLS is intact.

## Threat model (honest)

**In scope protections (ZK):**

- Honest-but-curious server operators without the decryption code cannot read ZK plaintext from the DB.
- DB leaks alone should not reveal ZK message bodies or the long-term private key.

**Out of scope / residual risks:**

- Malicious or compromised clients.
- Compelled client-side code changes (supply chain, malicious app update).
- Server can still **drop, reorder, inject**, or **lie about** ciphertext (no plaintext integrity toward the server’s role as a blind store without additional signing — future work).
- Traffic analysis and metadata as listed above.
- Weak decryption codes (online/offline guessing against stolen wrapped blobs) — use a high-entropy code.
- Server mode is **not** private from the operator; treat it like a conventional messenger backend.
- Email OTP / session tokens: possession of a session + unlocked device keys equals account access on that device.
- Ephemeral `SERVER_WRAP_KEY` in dev: restart without a persisted env key makes old server-mode ciphertext unwrap fail.

## API surface (summary)

See root [README.md](../README.md) for full route docs. Core routes:

- `POST /auth/register` · `POST /auth/verify-email` · `POST /auth/login` · `POST /auth/logout` · `GET /auth/me`
- `GET /users/search?q=`
- `POST /chats` · `GET /chats` · `GET|POST /chats/:id/messages`
- `GET /ws?token=` — realtime `{ type: "message", message: { id, chatId, senderId, createdAt } }`

## Non-goals (this MVP)

- Group chats, media, push notifications, sealed sender, Double Ratchet
- Web / mobile UI for this backend
- Multi-device key sync beyond “enter decryption code again”
- Password reset flows beyond re-verify patterns

## Extending with a UI later

Depend on `@chat2chat/messenger-crypto` from any client:

1. ZK register: `createRegistrationBundle({ storageMode: 'zero_knowledge', decryptionCode })` → POST public + wrapped key fields (never the code).
2. Login: if `unlockRequired`, call `unlockZeroKnowledge` and keep `privateKeyB64` in memory.
3. Send: `sealForRecipient` for self and peer public keys.
4. Receive: `openSealed` with the in-memory private key.
