import { bytesToBase64 } from '@chat2chat/messenger-crypto';
import { buildApp } from './app.js';
import { config } from './config.js';

async function main() {
  if (config.serverWrapKeyWasGenerated) {
    console.warn(
      '[chat2chat] SERVER_WRAP_KEY_B64 not set — generated ephemeral server wrap key for this process:',
    );
    console.warn(bytesToBase64(config.serverWrapKey));
    console.warn('Set SERVER_WRAP_KEY_B64 to persist server-mode key unwrap across restarts.');
  }

  const app = await buildApp();
  await app.listen({ port: config.port, host: config.host });
  console.log(`Chat2Chat server listening on http://${config.host}:${config.port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
