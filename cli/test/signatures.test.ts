/**
 * ML-DSA-87 signature tests.
 * Keygen via `@qorechain/pqc` 0.2.3 (`mldsa87`), sign/verify via
 * `@qorechain/qoresign` 0.2.0 (`pqSign`/`pqVerify`), cross-checked with
 * `@qorechain/pqc` `mldsa87.verify` — a signature made by one library must
 * verify under the other.
 *
 * Sizes (asserted, from the libraries' own constants):
 *   public key 2,592 B | secret key 4,896 B | signature 4,627 B | seed 32 B
 *
 * Message format (contracts/LockstepVault.sol, B-HIGH-2 — the vault's own
 * approveMessage/vetoMessage/resealMessage are the source of truth):
 *   approve: lockstep-approve-v1|9800|<vault 40 hex, no 0x>|<secretId 64 hex>|<requestId decimal>|<requester 40 hex, no 0x>|<expiryBlock decimal>
 *   requestId is the contract's SEQUENTIAL uint256 id; expiryBlock is a
 *   BLOCK NUMBER, not a Unix timestamp.
 */
import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { toUtf8Bytes } from 'ethers';
import {
  generateMlDsaKeypair,
  signMlDsa,
  verifyMlDsa,
  verifyMlDsaPqc,
} from '../src/crypto.js';
import { approveMessage, vetoMessage, resealMessage, cardMessage, withSignArbitraryPrefix, SIGN_ARBITRARY_PREFIX } from '../src/messages.js';
import {
  ML_DSA_87_PUBLIC_KEY_LENGTH,
  ML_DSA_87_SECRET_KEY_LENGTH,
  ML_DSA_87_SIGNATURE_LENGTH,
} from '@qorechain/qoresign';
import { mldsa87 } from '@qorechain/pqc';

describe('ML-DSA-87 sizes', () => {
  it('key and signature lengths are 2592 / 4896 / 4627', () => {
    expect(ML_DSA_87_PUBLIC_KEY_LENGTH).toBe(2592);
    expect(ML_DSA_87_SECRET_KEY_LENGTH).toBe(4896);
    expect(ML_DSA_87_SIGNATURE_LENGTH).toBe(4627);
    const kp = generateMlDsaKeypair();
    expect(kp.publicKey.length).toBe(2592);
    expect(kp.secretKey.length).toBe(4896);
    const sig = signMlDsa(kp.secretKey, toUtf8Bytes('test'));
    expect(sig.length).toBe(4627);
  });

  it('same seed derives the same keypair (deterministic keygen)', () => {
    const seed = randomBytes(32);
    const a = generateMlDsaKeypair(seed);
    const b = generateMlDsaKeypair(seed);
    expect(Buffer.from(a.publicKey).toString('hex')).toBe(Buffer.from(b.publicKey).toString('hex'));
  });
});

describe('ML-DSA-87 sign / verify', () => {
  it('signs and verifies an approve message; cross-library verification works', () => {
    const kp = generateMlDsaKeypair();
    const msg = approveMessage({
      vault: '0x1111111111111111111111111111111111111111',
      secretId: `0x${'ab'.repeat(32)}`,
      requestId: 0,
      requester: '0x2222222222222222222222222222222222222222',
      expiryBlock: 10946500,
    });
    const sig = signMlDsa(kp.secretKey, msg);
    expect(verifyMlDsa(kp.publicKey, msg, sig)).toBe(true); // qoresign verify
    expect(verifyMlDsaPqc(kp.publicKey, msg, sig)).toBe(true); // pqc verify
    // And the reverse direction: pqc signs, qoresign verifies.
    const sig2 = mldsa87.sign(kp.secretKey, msg);
    expect(verifyMlDsa(kp.publicKey, msg, sig2)).toBe(true);
    expect(verifyMlDsaPqc(kp.publicKey, msg, sig2)).toBe(true);
  });

  it('rejects a tampered message, a wrong key, and a truncated signature', () => {
    const kp = generateMlDsaKeypair();
    const other = generateMlDsaKeypair();
    const msg = toUtf8Bytes('lockstep-approve-v1|9800|vault|demo-1|req|0xabc|123');
    const sig = signMlDsa(kp.secretKey, msg);
    expect(verifyMlDsa(kp.publicKey, toUtf8Bytes('lockstep-approve-v1|9800|vault|demo-1|req|0xabd|123'), sig)).toBe(false);
    expect(verifyMlDsa(other.publicKey, msg, sig)).toBe(false);
    expect(verifyMlDsa(kp.publicKey, msg, sig.slice(0, 4626))).toBe(false);
    expect(verifyMlDsa(kp.publicKey, msg, new Uint8Array(4627))).toBe(false);
  });

  it('signatures are deterministic by default (same msg + key = same sig)', () => {
    const kp = generateMlDsaKeypair();
    const msg = toUtf8Bytes('determinism-check');
    expect(Buffer.from(signMlDsa(kp.secretKey, msg)).toString('hex')).toBe(
      Buffer.from(signMlDsa(kp.secretKey, msg)).toString('hex'),
    );
  });
});

describe('message formats (domain separation)', () => {
  const base = {
    vault: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    secretId: `0x${'11'.repeat(32)}`,
    requestId: 7,
    requester: '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
    expiryBlock: 10946500,
  };
  it('approve message has the exact canonical format (bare hex, decimal id, block expiry)', () => {
    const text = Buffer.from(approveMessage(base)).toString('utf8');
    expect(text).toBe(
      'lockstep-approve-v1|9800|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|' +
        '11'.repeat(32) +
        '|7|bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb|10946500',
    );
  });

  it('approve, veto and reseal messages are pairwise distinct (no cross-use)', () => {
    const a = Buffer.from(approveMessage(base)).toString('utf8');
    const v = Buffer.from(vetoMessage(base)).toString('utf8');
    const r = Buffer.from(
      resealMessage({ ...base, memberIdx: 0, envelopeHash: `0x${'22'.repeat(32)}` }),
    ).toString('utf8');
    expect(new Set([a, v, r]).size).toBe(3);
    expect(a.startsWith('lockstep-approve-v1|')).toBe(true);
    expect(v.startsWith('lockstep-veto-v1|')).toBe(true);
    expect(r.startsWith('lockstep-reseal-v1|')).toBe(true);
    expect(r).toBe(
      'lockstep-reseal-v1|9800|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|' +
        '11'.repeat(32) +
        '|7|0|' +
        '22'.repeat(32),
    );
    // A signature over approve must NOT verify as a veto.
    const kp = generateMlDsaKeypair();
    const sig = signMlDsa(kp.secretKey, approveMessage(base));
    expect(verifyMlDsa(kp.publicKey, vetoMessage(base), sig)).toBe(false);
  });

  it('hex fields are normalized (0x stripped, uppercased input lowercased)', () => {
    const text = Buffer.from(
      approveMessage({
        vault: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        secretId: `0x${'AB'.repeat(32)}`,
        requestId: 0,
        requester: '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        expiryBlock: 100,
      }),
    ).toString('utf8');
    expect(text).toContain('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(text).toContain('ab'.repeat(32));
    expect(text).not.toContain('0x');
  });

  it('rejects malformed hex fields instead of signing garbage', () => {
    expect(() => approveMessage({ ...base, secretId: 'demo-1' })).toThrow(/bytes32/);
    expect(() => approveMessage({ ...base, vault: '0x1234' })).toThrow(/address/);
    expect(() => resealMessage({ ...base, memberIdx: 0, envelopeHash: 'short' })).toThrow(/bytes32/);
  });
});

describe('B4: signArbitrary prefix + member card', () => {
  it('prefix is exactly the QoreX signArbitrary prefix (docs + ProbeVerifier proof)', () => {
    expect(SIGN_ARBITRARY_PREFIX).toBe('qorechain-msg-v1|qorechain-diana|');
    const data = approveMessage({
      vault: '0x1111111111111111111111111111111111111111',
      secretId: `0x${'ab'.repeat(32)}`,
      requestId: 0,
      requester: '0x2222222222222222222222222222222222222222',
      expiryBlock: 10946500,
    });
    const signed = withSignArbitraryPrefix(data);
    expect(Buffer.from(signed).toString('utf8')).toBe(
      'qorechain-msg-v1|qorechain-diana|' + Buffer.from(data).toString('utf8'),
    );
  });

  it('a signature over the prefixed bytes verifies; the raw-data signature does NOT verify as prefixed', () => {
    const kp = generateMlDsaKeypair();
    const data = approveMessage({
      vault: '0x1111111111111111111111111111111111111111',
      secretId: `0x${'ab'.repeat(32)}`,
      requestId: 0,
      requester: '0x2222222222222222222222222222222222222222',
      expiryBlock: 10946500,
    });
    const signed = withSignArbitraryPrefix(data);
    const sig = signMlDsa(kp.secretKey, signed);
    expect(verifyMlDsa(kp.publicKey, signed, sig)).toBe(true);
    // The old raw-data signature must not pass as a prefixed one.
    const rawSig = signMlDsa(kp.secretKey, data);
    expect(verifyMlDsa(kp.publicKey, signed, rawSig)).toBe(false);
    expect(verifyMlDsa(kp.publicKey, data, sig)).toBe(false);
  });

  it('card message has the exact canonical format', () => {
    const text = Buffer.from(
      cardMessage({
        vault: '0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        member: '0xBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
        kemPubkeyHash: `0x${'33'.repeat(32)}`,
      }),
    ).toString('utf8');
    expect(text).toBe(
      'lockstep-card-v1|9800|aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|' +
        'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb|' +
        '33'.repeat(32),
    );
  });
});
