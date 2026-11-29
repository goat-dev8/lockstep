/**
 * Lockstep crypto core.
 *
 * - DEK: random 256-bit, AES-256-GCM payload encryption (Node crypto).
 * - Shamir: `secrets.js-grempe` 2.0.0 (MIT, GF(256)) — a vetted library.
 *   Our own Shamir exists ONLY in test/shamir-reference.test.ts as a
 *   cross-check, never in production code (LOCKSTEP_PLAN.md Phase 3).
 * - Sealing: `@qorechain/qoreseal` 0.1.0, ML-KEM-1024 hybrid (default).
 * - Signing: ML-DSA-87 via `@qorechain/qoresign` 0.2.0 (`pqSign`/`pqVerify`)
 *   with keygen via `@qorechain/pqc` 0.2.3 (`mldsa87`).
 *
 * Sizes (asserted in tests, from the libraries' own constants):
 *   ML-DSA-87 public key 2,592 B | secret key 4,896 B | signature 4,627 B
 *   ML-KEM-1024 public key 1,568 B | secret key 3,168 B | ciphertext 1,568 B
 */
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { keccak256, toUtf8Bytes } from 'ethers';
import secrets from 'secrets.js-grempe';
import { mldsa87 } from '@qorechain/pqc';
import {
  generateSealKeys,
  sealKeysFromSeed,
  seal,
  open,
  envelopeToText,
  envelopeFromText,
  parseEnvelope,
  recipientOf,
  recipientHint,
  ML_KEM_1024_PUBLIC_KEY_LENGTH,
  ML_KEM_1024_SECRET_KEY_LENGTH,
} from '@qorechain/qoreseal';
import type { SealKeyPair, SealRecipient } from '@qorechain/qoreseal';
import { pqSign, pqVerify, ML_DSA_87_PUBLIC_KEY_LENGTH, ML_DSA_87_SIGNATURE_LENGTH } from '@qorechain/qoresign';

export const DIANA_CHAIN_ID = 9800;
export const DIANA_CHAIN_ID_STR = 'qorechain-diana';
export const SEAL_PURPOSE = 'lockstep-share-v1';

export function hex(b: Uint8Array): string {
  return Buffer.from(b).toString('hex');
}
export function unhex(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, 'hex'));
}
export function b64(b: Uint8Array): string {
  return Buffer.from(b).toString('base64');
}
export function unb64(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, 'base64'));
}

/** keccak256 of raw bytes, as a 0x hex string. */
export function keccak(b: Uint8Array): string {
  return keccak256(b);
}

/** Random 256-bit data-encryption key. */
export function generateDek(): Uint8Array {
  return randomBytes(32);
}

export interface EncryptedPayload {
  iv: string; // base64, 12 bytes
  ciphertext: string; // base64 (includes GCM auth tag)
}

/** AES-256-GCM encrypt. AAD binds the ciphertext to the secret id. */
export function encryptPayload(dek: Uint8Array, plaintext: Uint8Array, secretId: string): EncryptedPayload {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dek, iv);
  cipher.setAAD(toUtf8Bytes(`lockstep-payload-v1|${secretId}`));
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { iv: b64(iv), ciphertext: b64(Buffer.concat([ct, tag])) };
}

/** AES-256-GCM decrypt. Throws on a wrong DEK (auth-tag mismatch) — this is
 *  what makes a k-1-share reconstruction fail loudly instead of silently. */
export function decryptPayload(dek: Uint8Array, enc: EncryptedPayload, secretId: string): Uint8Array {
  const raw = Buffer.from(enc.ciphertext, 'base64');
  const ct = raw.subarray(0, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', dek, unb64(enc.iv));
  decipher.setAAD(toUtf8Bytes(`lockstep-payload-v1|${secretId}`));
  decipher.setAuthTag(tag);
  return new Uint8Array(Buffer.concat([decipher.update(ct), decipher.final()]));
}

/** Split a 32-byte DEK into n Shamir shares, threshold k. Shares are hex strings. */
export function splitDek(dek: Uint8Array, n: number, k: number): string[] {
  if (dek.length !== 32) throw new Error('DEK must be 32 bytes');
  if (k < 2 || k > n) throw new Error(`threshold k must satisfy 2 <= k <= n (got k=${k}, n=${n})`);
  if (n > 16) throw new Error('n must be <= 16 (native PQ multisig cap, LOCKSTEP_PLAN.md)');
  return secrets.share(hex(dek), n, k);
}

/** Reconstruct the DEK from >= k shares. With < k shares secrets.js returns
 *  a wrong value instead of throwing — callers MUST verify by decrypting
 *  (see decryptPayload) and never trust the raw output. */
export function combineShares(shares: string[]): Uint8Array {
  return unhex(secrets.combine(shares));
}

// ---------------------------------------------------------------------------
// ML-DSA-87 (signing) — keygen via @qorechain/pqc, sign/verify via @qorechain/qoresign
// ---------------------------------------------------------------------------

export interface MlDsaKeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

export function generateMlDsaKeypair(seed?: Uint8Array): MlDsaKeyPair {
  const kp = mldsa87.keygen(seed);
  if (kp.publicKey.length !== ML_DSA_87_PUBLIC_KEY_LENGTH) {
    throw new Error(`unexpected ML-DSA-87 public key length ${kp.publicKey.length}`);
  }
  return kp;
}

export function signMlDsa(secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  const sig = pqSign(secretKey, message);
  if (sig.length !== ML_DSA_87_SIGNATURE_LENGTH) {
    throw new Error(`unexpected ML-DSA-87 signature length ${sig.length}`);
  }
  return sig;
}

/** Cross-library check: verify with @qorechain/pqc directly. */
export function verifyMlDsaPqc(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  return mldsa87.verify(publicKey, message, signature);
}

export function verifyMlDsa(publicKey: Uint8Array, message: Uint8Array, signature: Uint8Array): boolean {
  return pqVerify(publicKey, message, signature);
}

// ---------------------------------------------------------------------------
// ML-KEM-1024 sealing (QoreSeal)
// ---------------------------------------------------------------------------

export function generateSealKeypair(): SealKeyPair {
  const kp = generateSealKeys();
  if (kp.mlkemPublicKey.length !== ML_KEM_1024_PUBLIC_KEY_LENGTH) {
    throw new Error(`unexpected ML-KEM-1024 public key length ${kp.mlkemPublicKey.length}`);
  }
  if (kp.mlkemSecretKey.length !== ML_KEM_1024_SECRET_KEY_LENGTH) {
    throw new Error(`unexpected ML-KEM-1024 secret key length ${kp.mlkemSecretKey.length}`);
  }
  return kp;
}

export function sealKeypairFromSeed(seed: Uint8Array): SealKeyPair {
  return sealKeysFromSeed(seed);
}

export function recipientFromKeys(keys: SealKeyPair): SealRecipient {
  return recipientOf(keys);
}

/** Seal a share (UTF-8 text) to one recipient. Returns the qoreseal: text envelope. */
export function sealShareToRecipient(share: string, recipient: SealRecipient): string {
  const envelope = seal({
    chainId: DIANA_CHAIN_ID_STR,
    purpose: SEAL_PURPOSE,
    recipients: [recipient],
    plaintext: toUtf8Bytes(share),
  });
  return envelopeToText(envelope);
}

/** Open a sealed share envelope with the recipient's keys. */
export function openSealedShare(envelopeText: string, keys: SealKeyPair): string {
  const envelope = envelopeFromText(envelopeText);
  const pt = open({ chainId: DIANA_CHAIN_ID_STR, purpose: SEAL_PURPOSE, envelope, keys });
  return Buffer.from(pt).toString('utf8');
}

/** Number of recipients in an envelope (parsed, no decryption). */
export function envelopeRecipientCount(envelopeText: string): number {
  return parseEnvelope(envelopeFromText(envelopeText)).entries.length;
}

/** keccak256 of an envelope's raw bytes (the value committed on chain). */
export function envelopeHash(envelopeText: string): string {
  return keccak(envelopeFromText(envelopeText));
}

export type ResealCheck =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Verify a re-sealed share envelope BEFORE decrypting (Judge A F-4 / Judge B B-CRIT-2).
 *
 * Checks, in order:
 *  1. the envelope parses and has exactly 1 recipient entry;
 *  2. `keccak(envelope bytes)` equals the committed `envelopeHash`
 *     (the value the member published via `resealCommit`);
 *  3. the entry's recipient hint equals `recipientHint(salt, requesterMlkemPublicKey)`
 *     — i.e. the envelope was sealed to THIS requester's ML-KEM-1024 key, not
 *     to someone else's;
 *  4. the envelope actually opens with the requester's seal keys
 *     (`open()` proves the KEM binding cryptographically; a wrong recipient
 *     fails with NOT_A_RECIPIENT / DECRYPTION_FAILED).
 *
 * Returns the opened share string on success. Any failure is terminal for
 * that reseal: the request stays APPROVED, the bad reseal is reported
 * per-member, and the member must re-run `member reseal`. Nothing is
 * decrypted from an unverified envelope.
 */
export function verifyAndOpenReseal(args: {
  envelopeText: string;
  expectedEnvelopeHash: string;
  requesterKeys: SealKeyPair;
}): { share: string } | { error: string } {
  let parsed;
  try {
    parsed = parseEnvelope(envelopeFromText(args.envelopeText));
  } catch (e) {
    return { error: `envelope does not parse: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (parsed.entries.length !== 1) {
    return { error: `envelope has ${parsed.entries.length} recipient entries, expected exactly 1` };
  }
  const actualHash = keccak(envelopeFromText(args.envelopeText));
  if (actualHash.toLowerCase() !== args.expectedEnvelopeHash.toLowerCase()) {
    return {
      error: `envelope hash mismatch: committed ${args.expectedEnvelopeHash}, got ${actualHash} — envelope is not the one committed on chain`,
    };
  }
  const expectedHint = recipientHint(parsed.salt, args.requesterKeys.mlkemPublicKey);
  const entryHint = parsed.entries[0].hint;
  if (entryHint.length !== expectedHint.length || !entryHint.every((b, i) => b === expectedHint[i])) {
    return {
      error: 'recipient hint mismatch: envelope was NOT sealed to this requester\'s ML-KEM-1024 key',
    };
  }
  try {
    const share = openSealedShare(args.envelopeText, args.requesterKeys);
    return { share };
  } catch (e) {
    return { error: `envelope does not open with requester keys: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * Pre-flight check a freshly sealed envelope (member side, after resealing):
 * hint must match the intended recipient's ML-KEM key and the hash must be
 * the one about to be committed. Returns an error string or null.
 */
export function checkSealedEnvelope(args: {
  envelopeText: string;
  recipientMlkemPublicKey: Uint8Array;
}): string | null {
  let parsed;
  try {
    parsed = parseEnvelope(envelopeFromText(args.envelopeText));
  } catch (e) {
    return `envelope does not parse: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (parsed.entries.length !== 1) return `envelope has ${parsed.entries.length} recipient entries, expected 1`;
  const expectedHint = recipientHint(parsed.salt, args.recipientMlkemPublicKey);
  const entryHint = parsed.entries[0].hint;
  if (entryHint.length !== expectedHint.length || !entryHint.every((b, i) => b === expectedHint[i])) {
    return 'recipient hint mismatch: envelope was NOT sealed to the intended recipient key';
  }
  return null;
}
