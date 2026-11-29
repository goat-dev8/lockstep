/**
 * Member identity storage.
 *
 * Secrets live ONLY on the member's own device, in files with mode 0600,
 * under `<stateDir>/keys/<name>.key.json`. They are NEVER printed, NEVER
 * sent to a web page, and NEVER committed (see .gitignore).
 * Public halves live beside them in `<name>.pub.json` and are safe to share.
 *
 * Identity contents:
 *   pqSeed   — 32-byte seed for the ML-DSA-87 keypair (via @qorechain/pqc)
 *   sealSeed — 32-byte seed for the ML-KEM-1024 + X25519 keypairs (QoreSeal)
 *   evmPrivateKey — secp256k1 key for Diana EVM txs (approve/veto/release)
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Wallet } from 'ethers';
import { generateMlDsaKeypair, sealKeypairFromSeed, b64, unb64 } from './crypto.js';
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
    pqSeed: string;
    sealSeed: string;
    evmPrivateKey: string;
  };
  const pqSeed = unb64(raw.pqSeed);
  const sealSeed = unb64(raw.sealSeed);
  const pq = generateMlDsaKeypair(pqSeed);
  const seal = sealKeypairFromSeed(sealSeed);
  const evmAddress = new Wallet(raw.evmPrivateKey).address;
  return { name: raw.name, pqSeed, sealSeed, evmPrivateKey: raw.evmPrivateKey, pq, seal, evmAddress };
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
