/**
 * Lockstep key file (Pattern C, B4) — the member's decryption key, kept by
 * the member, never on any server.
 *
 * A key file holds everything one browser identity needs, encrypted under
 * a passphrase the member chooses:
 *   - the BIP-39 mnemonic (re-derives the EVM key + the ML-DSA-87 key AND
 *     the ML-KEM-1024 + X25519 seal keypair, via qoreseal deriveSealKeys)
 *
 * Format (JSON, versioned):
 *   { magic: "lockstep-keyfile-v1", createdAt, evmAddress,
 *     mlDsaPublicKey, kemPublicKey, x25519PublicKey,       // base64, public
 *     encrypted: { salt, iv, ciphertext } }                // base64, AES-256-GCM
 *   The ciphertext is AES-256-GCM(PBKDF2-SHA-256(passphrase, salt, 210k),
 *   JSON { mnemonic }).
 *
 * No secret is ever logged, and the passphrase is never stored. The public
 * halves are in the clear so the page can show the KEM public key hash
 * (the card) without unlocking the file.
 *
 * Browser note: encryption uses WebCrypto (secure contexts only, which
 * includes localhost). @qorechain/qoreseal 0.1.0 is used for the ML-KEM
 * keypair and seal/open — the package is published as "TypeScript
 * (Node.js 20+)", but it has no node: imports (pure JS + @scure/*) and
 * bundles under Vite; the browser round-trip is proven by the Playwright
 * key-file test, not assumed here.
 */
import { generateSealKeys, deriveSealKeys, seal, open, envelopeToText, envelopeFromText } from '@qorechain/qoreseal';
import type { SealKeyPair } from '@qorechain/qoreseal';
import { keccak256 } from 'ethers';

export const KEYFILE_MAGIC = 'lockstep-keyfile-v1';
export const KEYFILE_PBKDF2_ITERATIONS = 210_000;
export const SEAL_CHAIN_ID = 'qorechain-diana';
export const SEAL_PURPOSE = 'lockstep-share-v1';

export interface KeyFileSecrets {
  mnemonic: string;
}

export interface KeyFile {
  magic: typeof KEYFILE_MAGIC;
  createdAt: string;
  evmAddress: string;
  mlDsaPublicKey: string; // base64, 2,592 bytes
  kemPublicKey: string; // base64, 1,568 bytes
  x25519PublicKey: string; // base64, 32 bytes
  encrypted: { salt: string; iv: string; ciphertext: string }; // base64
}

/* Browser-safe base64 (no Node Buffer). */
export function b64encode(bytes: Uint8Array): string {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

export function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function subtle(): SubtleCrypto {
  const c = globalThis.crypto?.subtle;
  if (!c) throw new Error('WebCrypto is unavailable here — the key file needs a secure context (https or localhost).');
  return c;
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  if (passphrase.length < 8) throw new Error('Passphrase must be at least 8 characters.');
  const base = await subtle().importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: KEYFILE_PBKDF2_ITERATIONS, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** keccak256 of the raw ML-KEM-1024 public key — the value a card stores. */
export function kemPubkeyHashHex(kemPublicKey: Uint8Array): string {
  return keccak256(kemPublicKey);
}

/** Fresh page-generated seal keypair (ML-KEM-1024 + X25519, hybrid mode). */
export function generateSealKeypair(): SealKeyPair {
  const kp = generateSealKeys();
  if (kp.mlkemPublicKey.length !== 1568) throw new Error(`unexpected ML-KEM-1024 public key length ${kp.mlkemPublicKey.length}`);
  if (kp.mlkemSecretKey.length !== 3168) throw new Error(`unexpected ML-KEM-1024 secret key length ${kp.mlkemSecretKey.length}`);
  return kp;
}

export async function encryptKeyFile(args: {
  evmAddress: string;
  mlDsaPublicKey: Uint8Array;
  seal: SealKeyPair;
  secrets: KeyFileSecrets;
  passphrase: string;
}): Promise<KeyFile> {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(args.passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(args.secrets));
  const ciphertext = new Uint8Array(
    await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext as BufferSource),
  );
  return {
    magic: KEYFILE_MAGIC,
    createdAt: new Date().toISOString(),
    evmAddress: args.evmAddress,
    mlDsaPublicKey: b64encode(args.mlDsaPublicKey),
    kemPublicKey: b64encode(args.seal.mlkemPublicKey),
    x25519PublicKey: b64encode(args.seal.x25519PublicKey),
    encrypted: { salt: b64encode(salt), iv: b64encode(iv), ciphertext: b64encode(ciphertext) },
  };
}

export function parseKeyFile(text: string): KeyFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not a Lockstep key file (not JSON).');
  }
  const kf = parsed as KeyFile;
  if (kf?.magic !== KEYFILE_MAGIC) throw new Error('That file is not a Lockstep key file (wrong magic).');
  if (!kf.encrypted?.salt || !kf.encrypted?.iv || !kf.encrypted?.ciphertext) {
    throw new Error('That key file is missing its encrypted section.');
  }
  return kf;
}

export async function decryptKeyFile(keyFile: KeyFile, passphrase: string): Promise<KeyFileSecrets> {
  const key = await deriveKey(passphrase, b64decode(keyFile.encrypted.salt));
  let plaintext: ArrayBuffer;
  try {
    plaintext = await subtle().decrypt(
      { name: 'AES-GCM', iv: b64decode(keyFile.encrypted.iv) as BufferSource },
      key,
      b64decode(keyFile.encrypted.ciphertext) as BufferSource,
    );
  } catch {
    throw new Error('Wrong passphrase — the key file did not open.');
  }
  const secrets = JSON.parse(new TextDecoder().decode(plaintext)) as KeyFileSecrets;
  if (!secrets.mnemonic) {
    throw new Error('That key file opened but its contents are incomplete.');
  }
  return secrets;
}

export function keyFileToText(keyFile: KeyFile): string {
  return JSON.stringify(keyFile, null, 2);
}

/** The seal keypair rebuilt from a key file: derived from the mnemonic, then checked against the file's public halves (a mismatch means the wrong mnemonic for this file). */
export function sealKeypairFromKeyFile(keyFile: KeyFile, secrets: KeyFileSecrets): SealKeyPair {
  const derived = deriveSealKeys({ mnemonic: secrets.mnemonic });
  if (
    b64encode(derived.mlkemPublicKey) !== keyFile.kemPublicKey ||
    b64encode(derived.x25519PublicKey) !== keyFile.x25519PublicKey
  ) {
    throw new Error('That mnemonic does not match this key file — the seal keys differ.');
  }
  return derived;
}

/** Seal a test string to this keypair and open it again — proves the key file works. */
export function sealOpenRoundTrip(keys: SealKeyPair, plaintext: string): string {
  const envelope = seal({
    chainId: SEAL_CHAIN_ID,
    purpose: SEAL_PURPOSE,
    recipients: [{ mlkemPublicKey: keys.mlkemPublicKey, x25519PublicKey: keys.x25519PublicKey }],
    plaintext: new TextEncoder().encode(plaintext),
  });
  const opened = open({
    chainId: SEAL_CHAIN_ID,
    purpose: SEAL_PURPOSE,
    envelope: envelopeFromText(envelopeToText(envelope)),
    keys,
  });
  return new TextDecoder().decode(opened);
}
