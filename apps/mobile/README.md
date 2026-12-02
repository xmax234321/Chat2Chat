# Chat2Chat iOS (Capacitor) — primary MVP client

Native iOS shell around the phone UI from `apps/web`, with Swift plugins for **Bluetooth key exchange**, photo gallery, camera, and secure storage.

## Requirements

- macOS with **Xcode 15+**
- Apple Developer account (for physical device / TestFlight)
- Node 20+, pnpm

## Run on Simulator

```bash
# from repo root
pnpm install
pnpm ios
```

Builds the web UI, syncs into `apps/mobile/ios`, opens Xcode. Press **Run** (▶).

One-shot:

```bash
pnpm ios:run
```

### Simulator notes

- Messaging against the public relay works when the Simulator has network.
- **Bluetooth key exchange is unreliable in Simulator** — use **QR key fallback**, or two physical iPhones for real CoreBluetooth.
- Camera / QR may be limited depending on Simulator version.

## Run on device

1. `pnpm ios` → select your iPhone in Xcode → Run.
2. Grant **Bluetooth**, **Camera**, and **Photos** when prompted.
3. Create account with **display name only** → your `c2c_` ID is generated.
4. Add contacts via QR / ID, then exchange keys over **Bluetooth** (default) or **QR**.

## Scripts

| Command | Description |
|---------|-------------|
| `pnpm ios` | Build web → sync → open Xcode |
| `pnpm ios:run` | Build web → sync → run on Simulator |
| `pnpm --filter @chat2chat/mobile sync` | Re-sync after UI changes |

## Relay

Default: `https://api.chat2chat.org` / `wss://api.chat2chat.org/ws` (set in `build:web`).

Local override: `VITE_CHAT2CHAT_DEV_RELAY_HTTP` / `VITE_CHAT2CHAT_DEV_RELAY_WS` in `apps/web/.env.development` before sync.

## Native plugins (Swift)

- `ContactKeyExchangePlugin` — CoreBluetooth host/join ECDH offer exchange
- `PhotoGalleryPlugin` — Telegram-like gallery, camera, files
- `DesktopLinkPlugin` — phone↔desktop BLE link
- `SecureStoragePlugin`, biometrics, screenshot protection, etc.

## Deep links

URL scheme: `chat2chat://`
