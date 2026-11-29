/**
 * Member identity storage.
 *
 * Secrets live ONLY on the member's own device, in files with mode 0600,
 * under `<stateDir>/keys/<name>.key.json`. They are NEVER printed, NEVER
 * sent to a web page, and NEVER committed (see .gitignore).
 * Public halves live beside them in `<name>.pub.json` and are safe to share.
 *
 * Identity contents (seed-based, created by `member init`):
 *   pqSeed   — 32-byte seed for the ML-DSA-87 keypair (via @qorechain/pqc)
 *   sealSeed — 32-byte seed for the ML-KEM-1024 + X25519 keypairs (QoreSeal)
 *   evmPrivateKey — secp256k1 key for Diana EVM txs (approve/veto/release)
 *
 * Identity contents (imported, `member import`): a member whose ML-DSA-87
 * key is ALREADY registered on chain (pqcKeyStatus, possession proven)
 * brings the full keypair instead of a seed — the CLI cannot re-derive a
 * registered key from a 32-byte seed, and the chain is the verifier:
 *   pqSecretKey — 4,896-byte ML-DSA-87 secret key (base64)
 *   pqPublicKey — 2,592-byte ML-DSA-87 public key (base64, must be the
 *     registered key; checked by sign/verify self-test at import time)
 *   sealSeed — fresh 32-byte seed (generated if not supplied)
 *   evmPrivateKey — the member's EVM key (same unified account)
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Wallet } from 'ethers';
import { generateMlDsaKeypair, sealKeypairFromSeed, signMlDsa, verifyMlDsa, b64, unb64 } from './crypto.js';
import type { MlDsaKeyPair } from './crypto.js';
import type { SealKeyPair } from '@qorechain/qoreseal';

export interface MemberIdentity {
  name: string;
  pqSeed: Uint8Array;
  sealSeed: Uint8Array;
  evmPrivateKey: string; // 0x hex, kept in the 0600 file only
  pq: MlDsaKeyPair;
  seal: SealKeyPair;
  evmAddress: string;
}

export interface MemberPublic {
  name: string;
  evmAddress: string;
  pqPublicKey: string; // base64, 2,592 bytes
  mlkemPublicKey: string; // base64, 1,568 bytes
  x25519PublicKey: string; // base64, 32 bytes
}

export function keysDir(stateDir: string): string {
  return join(stateDir, 'keys');
}

function keyPath(stateDir: string, name: string): string {
  return join(keysDir(stateDir), `${name}.key.json`);
}

function pubPath(stateDir: string, name: string): string {
  return join(keysDir(stateDir), `${name}.pub.json`);
}

/** Generate a fresh member identity and store it with mode 0600. */
export function createIdentity(stateDir: string, name: string): MemberPublic {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
    throw new Error(`invalid member name ${JSON.stringify(name)} (alphanumeric, dash, underscore)`);
  }
  mkdirSync(keysDir(stateDir), { recursive: true, mode: 0o700 });
  const kp = keyPath(stateDir, name);
  if (existsSync(kp)) throw new Error(`member ${name} already exists at ${kp} — refusing to overwrite`);
  const pqSeed = randomBytes(32);
  const sealSeed = randomBytes(32);
  const wallet = Wallet.createRandom();
  const secret = {
    name,
    pqSeed: b64(pqSeed),
    sealSeed: b64(sealSeed),
    evmPrivateKey: wallet.privateKey,
  };
  writeFileSync(kp, JSON.stringify(secret, null, 2) + '\n', { mode: 0o600 });
  chmodSync(kp, 0o600);
  const pub = publicOf(loadIdentity(stateDir, name));
  writeFileSync(pubPath(stateDir, name), JSON.stringify(pub, null, 2) + '\n', { mode: 0o644 });
  return pub;
}

/** Load a member identity (secrets) from its 0600 file. Refuses to load if
 *  the file is readable by anyone else (Judge B B-CLI-3). */
export function loadIdentity(stateDir: string, name: string): MemberIdentity {
  const kp = keyPath(stateDir, name);
  if (!existsSync(kp)) throw new Error(`no identity for member ${name} at ${kp} — run 'member init' first`);
  const mode = statSync(kp).mode & 0o777;
  if (mode & 0o077) {
    throw new Error(`refusing to load ${kp}: permissions are ${mode.toString(8)}, expected 600 — fix with: chmod 600 ${kp}`);
  }
  const raw = JSON.parse(readFileSync(kp, 'utf8')) as {
    name: string;
    pqSeed?: string;
    pqSecretKey?: string;
    pqPublicKey?: string;
    sealSeed: string;
    evmPrivateKey: string;
  };
  const sealSeed = unb64(raw.sealSeed);
  // Imported identity: full ML-DSA-87 keypair stored (no re-derivation).
  // Seed identity: keypair derived from the 32-byte seed (original path).
  let pq: MlDsaKeyPair;
  if (raw.pqSecretKey !== undefined || raw.pqPublicKey !== undefined) {
    if (!raw.pqSecretKey || !raw.pqPublicKey) {
      throw new Error(`identity ${name} is half-imported (pqSecretKey/pqPublicKey must come together) — re-run 'member import'`);
    }
    pq = { secretKey: unb64(raw.pqSecretKey), publicKey: unb64(raw.pqPublicKey) };
    if (pq.secretKey.length !== 4896) throw new Error(`identity ${name}: ML-DSA-87 secret key must be 4,896 bytes, got ${pq.secretKey.length}`);
    if (pq.publicKey.length !== 2592) throw new Error(`identity ${name}: ML-DSA-87 public key must be 2,592 bytes, got ${pq.publicKey.length}`);
  } else if (raw.pqSeed !== undefined) {
    const pqSeed = unb64(raw.pqSeed);
    pq = generateMlDsaKeypair(pqSeed);
  } else {
    throw new Error(`identity ${name} has neither pqSeed nor pqSecretKey/pqPublicKey — re-run 'member init' or 'member import'`);
  }
  const seal = sealKeypairFromSeed(sealSeed);
  const evmAddress = new Wallet(raw.evmPrivateKey).address;
  return {
    name: raw.name,
    pqSeed: raw.pqSeed !== undefined ? unb64(raw.pqSeed) : new Uint8Array(0),
    sealSeed,
    evmPrivateKey: raw.evmPrivateKey,
    pq,
    seal,
    evmAddress,
  };
}

/**
 * Import an existing identity whose ML-DSA-87 key is already registered on
 * chain (e.g. a test member registered via the probe scripts). The secret
 * key (4,896 bytes) and public key (2,592 bytes) are supplied as hex or
 * base64; the EVM key is the same unified account's key. A sign/verify
 * self-test runs before anything is written. The file is mode 0600.
 * `sealSeed` is generated fresh when omitted (seal keys are off-chain only;
 * only the .pub.json halves are shared).
 */
export function importIdentity(
  stateDir: string,
  name: string,
  args: { evmPrivateKey: string; pqSecretKey: string; pqPublicKey: string; sealSeed?: string },
): MemberPublic {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) {
    throw new Error(`invalid member name ${JSON.stringify(name)} (alphanumeric, dash, underscore)`);
  }
  mkdirSync(keysDir(stateDir), { recursive: true, mode: 0o700 });
  const kp = keyPath(stateDir, name);
  if (existsSync(kp)) throw new Error(`member ${name} already exists at ${kp} — refusing to overwrite`);
  const decodeKey = (v: string, field: string): Uint8Array => {
    const clean = v.trim().replace(/^0x/, '');
    if (/^[0-9a-fA-F]+$/.test(clean) && clean.length % 2 === 0) return new Uint8Array(Buffer.from(clean, 'hex'));
    return unb64(v.trim());
  };
  const evmPrivateKey = args.evmPrivateKey.trim().startsWith('0x') ? args.evmPrivateKey.trim() : `0x${args.evmPrivateKey.trim()}`;
  const pqSecretKey = decodeKey(args.pqSecretKey, 'pq-secret-key');
  const pqPublicKey = decodeKey(args.pqPublicKey, 'pq-public-key');
  if (pqSecretKey.length !== 4896) throw new Error(`pq-secret-key must decode to 4,896 bytes (ML-DSA-87), got ${pqSecretKey.length}`);
  if (pqPublicKey.length !== 2592) throw new Error(`pq-public-key must decode to 2,592 bytes (ML-DSA-87), got ${pqPublicKey.length}`);
  const sealSeed = args.sealSeed ? unb64(args.sealSeed.trim()) : randomBytes(32);
  if (sealSeed.length !== 32) throw new Error('seal-seed must be 32 bytes base64');
  // Self-test BEFORE writing: the keypair must sign and verify.
  const probe = new Uint8Array(Buffer.from('lockstep-import-self-test', 'utf8'));
  const sig = signMlDsa(pqSecretKey, probe);
  if (!verifyMlDsa(pqPublicKey, probe, sig)) {
    throw new Error('import refused: ML-DSA-87 self-test failed — secret key does not match public key');
  }
  const evmAddress = new Wallet(evmPrivateKey).address; // throws on a bad key
  const secret = { name, pqSecretKey: b64(pqSecretKey), pqPublicKey: b64(pqPublicKey), sealSeed: b64(sealSeed), evmPrivateKey };
  writeFileSync(kp, JSON.stringify(secret, null, 2) + '\n', { mode: 0o600 });
  chmodSync(kp, 0o600);
  const pub = publicOf(loadIdentity(stateDir, name));
  writeFileSync(pubPath(stateDir, name), JSON.stringify(pub, null, 2) + '\n', { mode: 0o644 });
  void evmAddress;
  return pub;
}

/** Public halves of an identity (safe to share with the owner). */
export function publicOf(id: MemberIdentity): MemberPublic {
  return {
    name: id.name,
    evmAddress: id.evmAddress,
    pqPublicKey: b64(id.pq.publicKey),
    mlkemPublicKey: b64(id.seal.mlkemPublicKey),
    x25519PublicKey: b64(id.seal.x25519PublicKey),
  };
}

/** Load a member's public file (as shared by the member with the owner). */
export function loadPublic(stateDir: string, name: string): MemberPublic {
  const p = pubPath(stateDir, name);
  if (!existsSync(p)) throw new Error(`no public file for member ${name} at ${p}`);
  return JSON.parse(readFileSync(p, 'utf8')) as MemberPublic;
}

/** A SealRecipient built from a member's public file (owner side). */
export function recipientFromPublic(pub: MemberPublic) {
  return {
    mlkemPublicKey: unb64(pub.mlkemPublicKey),
    x25519PublicKey: unb64(pub.x25519PublicKey),
  };
}
