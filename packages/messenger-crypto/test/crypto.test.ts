import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createRegistrationBundle,
  unlockZeroKnowledge,
  unlockServerMode,
  sealForRecipient,
  openSealed,
  createServerWrapKey,
  deriveWrapKeyFromCode,
  createSalt,
  wrapPrivateKey,
  unwrapPrivateKey,
  generateIdentityKeyPair,
  PBKDF2_ITERATIONS,
} from '../dist/index.js';

describe('messenger-crypto', () => {
  it('derives stable wrap keys from the same code and salt', () => {
    const salt = createSalt();
    const a = deriveWrapKeyFromCode('correct-horse-battery', salt);
    const b = deriveWrapKeyFromCode('correct-horse-battery', salt);
    assert.equal(Buffer.from(a).toString('hex'), Buffer.from(b).toString('hex'));
    assert.notEqual(
      Buffer.from(deriveWrapKeyFromCode('wrong-password!!', salt)).toString('hex'),
      Buffer.from(a).toString('hex'),
    );
    assert.equal(PBKDF2_ITERATIONS, 600_000);
  });

  it('round-trips ZK registration unlock', () => {
    const bundle = createRegistrationBundle({
      storageMode: 'zero_knowledge',
      decryptionCode: 'my-secret-code-99',
    });
    assert.equal(bundle.storageMode, 'zero_knowledge');
    assert.ok(bundle.kdfSaltB64);
    assert.equal(bundle.kdfIterations, PBKDF2_ITERATIONS);

    const unlocked = unlockZeroKnowledge({
      decryptionCode: 'my-secret-code-99',
      kdfSaltB64: bundle.kdfSaltB64!,
      wrappedPrivateKey: bundle.wrappedPrivateKey,
    });
    assert.equal(unlocked.privateKeyB64, bundle.privateKeyB64);

    assert.throws(() =>
      unlockZeroKnowledge({
        decryptionCode: 'totally-wrong-code',
        kdfSaltB64: bundle.kdfSaltB64!,
        wrappedPrivateKey: bundle.wrappedPrivateKey,
      }),
    );
  });

  it('round-trips server-mode wrap with server key', () => {
    const serverKey = createServerWrapKey();
    const bundle = createRegistrationBundle({
      storageMode: 'server',
      serverWrapKey: serverKey,
    });
    const unlocked = unlockServerMode({
      serverWrapKey: serverKey,
      wrappedPrivateKey: bundle.wrappedPrivateKey,
    });
    assert.equal(unlocked.privateKeyB64, bundle.privateKeyB64);
  });

  it('seals and opens messages for a recipient public key', () => {
    const alice = generateIdentityKeyPair();
    const bob = generateIdentityKeyPair();
    const sealed = sealForRecipient(bob.publicKeyB64, 'hello bob');
    const opened = openSealed(bob.privateKeyB64, sealed);
    assert.equal(opened, 'hello bob');
    assert.throws(() => openSealed(alice.privateKeyB64, sealed));
  });

  it('never embeds plaintext in wrapped private key material', () => {
    const identity = generateIdentityKeyPair();
    const salt = createSalt();
    const wrapKey = deriveWrapKeyFromCode('zk-code-abcdef', salt);
    const wrapped = wrapPrivateKey(wrapKey, identity.privateKeyB64);
    const blob = JSON.stringify(wrapped);
    assert.equal(blob.includes(identity.privateKeyB64), false);
    assert.equal(unwrapPrivateKey(wrapKey, wrapped), identity.privateKeyB64);
  });
});
