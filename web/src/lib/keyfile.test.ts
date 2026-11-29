/**
 * Unit tests for web/src/lib/keyfile.ts — the Pattern C key file.
 *
 * The KEM keypair comes from @qorechain/qoreseal (ML-KEM-1024); the
 * passphrase wrapping is WebCrypto AES-256-GCM + PBKDF2. These tests run
 * in Node (vitest default env, WebCrypto available); the real browser
 * proof is the Playwright key-file test, which drives the same code in
 * Chromium.
 */
import { describe, expect, it } from 'vitest';
import { seal as qoresealSeal, open as qoresealOpen, deriveSealKeys, envelopeToText, envelopeFromText } from '@qorechain/qoreseal';
import {
  KEYFILE_MAGIC,
  b64decode,
  b64encode,
  decryptKeyFile,
  encryptKeyFile,
  generateSealKeypair,
  kemPubkeyHashHex,
  keyFileToText,
  parseKeyFile,
  sealKeypairFromKeyFile,
  sealOpenRoundTrip,
} from './keyfile';

const PASSPHRASE = 'correct horse battery staple';

const MNEMONIC = 'abandon '.repeat(23) + 'art';

async function makeKeyFile() {
  // The seal keys derive from the mnemonic, so the file stores only it.
  const seal = deriveSealKeys({ mnemonic: MNEMONIC });
  const mlDsaPublicKey = new Uint8Array(2592).fill(7);
  const kf = await encryptKeyFile({
    evmAddress: '0x1111111111111111111111111111111111111111',
    mlDsaPublicKey,
    seal,
    secrets: { mnemonic: MNEMONIC },
    passphrase: PASSPHRASE,
  });
  return { kf, seal };
}

describe('generateSealKeypair', () => {
  it('makes an ML-KEM-1024 keypair (1,568 / 3,168) plus a 32-byte X25519 key', () => {
    const kp = generateSealKeypair();
    expect(kp.mlkemPublicKey.length).toBe(1568);
    expect(kp.mlkemSecretKey.length).toBe(3168);
    expect(kp.x25519PublicKey.length).toBe(32);
    expect(kp.x25519SecretKey.length).toBe(32);
  });

  it('two keypairs differ', () => {
    const a = generateSealKeypair();
    const b = generateSealKeypair();
    expect(Buffer.from(a.mlkemPublicKey).toString('hex')).not.toBe(Buffer.from(b.mlkemPublicKey).toString('hex'));
  });
});

describe('key file encrypt / decrypt', () => {
  it('round-trips: decrypt returns the secrets, public halves stay in the clear', async () => {
    const { kf, seal } = await makeKeyFile();
    expect(kf.magic).toBe(KEYFILE_MAGIC);
    expect(kf.kemPublicKey).toBe(b64encode(seal.mlkemPublicKey));
    expect(kf.encrypted.ciphertext).not.toContain('abandon');
    const secrets = await decryptKeyFile(kf, PASSPHRASE);
    expect(secrets.mnemonic).toBe(MNEMONIC);
    const rebuilt = sealKeypairFromKeyFile(kf, secrets);
    expect(Buffer.from(rebuilt.mlkemPublicKey).toString('hex')).toBe(Buffer.from(seal.mlkemPublicKey).toString('hex'));
    expect(Buffer.from(rebuilt.mlkemSecretKey).toString('hex')).toBe(Buffer.from(seal.mlkemSecretKey).toString('hex'));
  });

  it('a wrong passphrase does not open the file', async () => {
    const { kf } = await makeKeyFile();
    await expect(decryptKeyFile(kf, 'wrong passphrase here')).rejects.toThrow('Wrong passphrase');
  });

  it('a short passphrase is refused at creation', async () => {
    const seal = generateSealKeypair();
    await expect(
      encryptKeyFile({
        evmAddress: '0x1111111111111111111111111111111111111111',
        mlDsaPublicKey: new Uint8Array(2592),
        seal,
        secrets: { mnemonic: 'x' },
        passphrase: 'short',
      }),
    ).rejects.toThrow('at least 8 characters');
  });

  it('parse rejects non-key-files and survives a text round-trip', async () => {
    const { kf } = await makeKeyFile();
    expect(parseKeyFile(keyFileToText(kf)).magic).toBe(KEYFILE_MAGIC);
    expect(() => parseKeyFile('not json')).toThrow('not a Lockstep key file');
    expect(() => parseKeyFile(JSON.stringify({ magic: 'other' }))).toThrow('not a Lockstep key file');
  });

  it('base64 helpers round-trip binary data', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 128, 64]);
    expect(b64decode(b64encode(bytes))).toEqual(bytes);
  });
});

describe('kemPubkeyHashHex + seal/open', () => {
  it('the card hash is keccak256 of the 1,568-byte KEM public key', () => {
    const kp = generateSealKeypair();
    const hash = kemPubkeyHashHex(kp.mlkemPublicKey);
    expect(hash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(hash).not.toBe(kemPubkeyHashHex(generateSealKeypair().mlkemPublicKey));
  });

  it('seal/open round-trips through the envelope text format', () => {
    const kp = generateSealKeypair();
    expect(sealOpenRoundTrip(kp, 'lockstep-test-share')).toBe('lockstep-test-share');
  });

  it('an envelope sealed to one key does not open with another', () => {
    const a = generateSealKeypair();
    const b = generateSealKeypair();
    const env = qoresealSeal({
      chainId: 'qorechain-diana',
      purpose: 'lockstep-share-v1',
      recipients: [{ mlkemPublicKey: a.mlkemPublicKey, x25519PublicKey: a.x25519PublicKey }],
      plaintext: new TextEncoder().encode('secret'),
    });
    expect(() =>
      qoresealOpen({ chainId: 'qorechain-diana', purpose: 'lockstep-share-v1', envelope: envelopeFromText(envelopeToText(env)), keys: b }),
    ).toThrow();
  });
});
