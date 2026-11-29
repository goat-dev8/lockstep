/**
 * QoreSeal tests — `@qorechain/qoreseal` 0.1.0, ML-KEM-1024 (FIPS 203),
 * hybrid mode (ML-KEM-1024 + X25519, the default).
 */
import { describe, it, expect } from 'vitest';
import { toUtf8Bytes } from 'ethers';
import {
  generateSealKeypair,
  sealShareToRecipient,
  openSealedShare,
  envelopeRecipientCount,
  envelopeHash,
  recipientFromKeys,
  verifyAndOpenReseal,
  checkSealedEnvelope,
} from '../src/crypto.js';
import { MAX_RECIPIENTS, ML_KEM_1024_PUBLIC_KEY_LENGTH, ML_KEM_1024_SECRET_KEY_LENGTH, envelopeSize } from '@qorechain/qoreseal';

describe('QoreSeal ML-KEM-1024 round-trip', () => {
  it('seals one share to 3 recipients; each opens it, a stranger cannot', async () => {
    const { seal, open } = await import('@qorechain/qoreseal');
    const members = [generateSealKeypair(), generateSealKeypair(), generateSealKeypair()];
    const stranger = generateSealKeypair();
    const share = '801deadbeef-test-share';
    const envelope = seal({
      chainId: 'qorechain-diana',
      purpose: 'lockstep-share-v1',
      recipients: members.map(recipientFromKeys),
      plaintext: toUtf8Bytes(share),
    });
    expect(envelopeRecipientCount(`qoreseal:${Buffer.from(envelope).toString('base64url')}`)).toBe(3);
    for (const m of members) {
      const pt = open({ chainId: 'qorechain-diana', purpose: 'lockstep-share-v1', envelope, keys: m });
      expect(Buffer.from(pt).toString('utf8')).toBe(share);
    }
    expect(() =>
      open({ chainId: 'qorechain-diana', purpose: 'lockstep-share-v1', envelope, keys: stranger }),
    ).toThrow();
  });

  it('sealShareToRecipient / openSealedShare round-trip for a single member', () => {
    const member = generateSealKeypair();
    const env = sealShareToRecipient('801single-share', recipientFromKeys(member));
    expect(env.startsWith('qoreseal:')).toBe(true);
    expect(openSealedShare(env, member)).toBe('801single-share');
    expect(envelopeRecipientCount(env)).toBe(1);
  });

  it('key sizes match the library constants (ML-KEM-1024)', () => {
    const kp = generateSealKeypair();
    expect(kp.mlkemPublicKey.length).toBe(1568);
    expect(kp.mlkemPublicKey.length).toBe(ML_KEM_1024_PUBLIC_KEY_LENGTH);
    expect(kp.mlkemSecretKey.length).toBe(3168);
    expect(kp.mlkemSecretKey.length).toBe(ML_KEM_1024_SECRET_KEY_LENGTH);
    expect(kp.x25519PublicKey.length).toBe(32);
    expect(kp.x25519SecretKey.length).toBe(32);
    expect(kp.seed.length).toBe(32);
  });

  it('envelope size formula: 56 + n*1664 (hybrid) + plaintext', () => {
    expect(envelopeSize({ mode: 'hybrid', recipients: 1, plaintextLength: 99 })).toBe(56 + 1664 + 99);
    expect(envelopeSize({ mode: 'hybrid', recipients: 3, plaintextLength: 99 })).toBe(56 + 3 * 1664 + 99);
  });

  it('MAX_RECIPIENTS is 1,024 in the library (code constant, not README claim)', () => {
    expect(MAX_RECIPIENTS).toBe(1024);
  });
});

describe('reseal verification (Judge A F-4)', () => {
  it('verifyAndOpenReseal accepts a genuine reseal to the requester', () => {
    const requester = generateSealKeypair();
    const env = sealShareToRecipient('801share-x', recipientFromKeys(requester));
    const v = verifyAndOpenReseal({ envelopeText: env, expectedEnvelopeHash: envelopeHash(env), requesterKeys: requester });
    expect('share' in v && v.share).toBe('801share-x');
  });

  it('rejects a reseal whose hash does not match the commitment', () => {
    const requester = generateSealKeypair();
    const env = sealShareToRecipient('801share-x', recipientFromKeys(requester));
    const v = verifyAndOpenReseal({ envelopeText: env, expectedEnvelopeHash: `0x${'00'.repeat(32)}`, requesterKeys: requester });
    expect('error' in v && v.error).toMatch(/hash mismatch/);
  });

  it('rejects a reseal sealed to someone else (hint mismatch)', () => {
    const requester = generateSealKeypair();
    const other = generateSealKeypair();
    const env = sealShareToRecipient('801share-x', recipientFromKeys(other));
    const v = verifyAndOpenReseal({ envelopeText: env, expectedEnvelopeHash: envelopeHash(env), requesterKeys: requester });
    expect('error' in v && v.error).toMatch(/hint mismatch/);
  });

  it('checkSealedEnvelope catches a wrong-recipient seal on the member side', () => {
    const requester = generateSealKeypair();
    const other = generateSealKeypair();
    const env = sealShareToRecipient('801share-x', recipientFromKeys(other));
    const err = checkSealedEnvelope({ envelopeText: env, recipientMlkemPublicKey: requester.mlkemPublicKey });
    expect(err).toMatch(/hint mismatch/);
    const ok = checkSealedEnvelope({
      envelopeText: sealShareToRecipient('801share-x', recipientFromKeys(requester)),
      recipientMlkemPublicKey: requester.mlkemPublicKey,
    });
    expect(ok).toBeNull();
  });
});
