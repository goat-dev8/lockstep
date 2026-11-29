/**
 * Shamir tests — library under test: `secrets.js-grempe` 2.0.0 (MIT, GF(256)).
 *
 * NOTE (format): secrets.js pads the secret binary to a multiple of 128 bits
 * by default, so a 32-byte DEK (64 hex chars) becomes 99-char shares:
 * 1 char bits ('8') + 2 hex chars id + 96 hex chars data (384 bits).
 *
 * The reference implementation below is TEST-ONLY (allowed by the plan:
 * "Do not write your own Shamir for anything but tests"). It independently
 * implements GF(256) Shamir (primitive polynomial 0x11b, generator 3) and
 * validates the theory; production code uses only the vetted library.
 */
import { describe, it, expect } from 'vitest';
import { randomBytes } from 'node:crypto';
import { splitDek, combineShares, generateDek, encryptPayload, decryptPayload, hex } from '../src/crypto.js';

// --- Test-only GF(256) reference Shamir (NOT production code) -----------------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  // Generator 3 (x+1), as in the AES log tables: 2 alone has order 204,
  // not 255, in this field — doubling must be followed by XOR with x.
  const xtime = (a: number): number => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = xtime(x) ^ x;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}
const gfMul = (a: number, b: number): number => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
const gfDiv = (a: number, b: number): number => {
  if (b === 0) throw new Error('div by zero');
  if (a === 0) return 0;
  return EXP[(LOG[a] - LOG[b] + 255) % 255];
};
/** Reference split: share = [id byte, y bytes...] (own format, test-only). */
function refSplit(secret: Uint8Array, n: number, k: number): Uint8Array[] {
  // ONE random polynomial per secret byte, shared by all n shares:
  // coefficients must be fixed before evaluating at each x, otherwise the
  // shares lie on different polynomials and nothing reconstructs.
  const polys: number[][] = Array.from(secret, (b) => {
    const coeffs = [b];
    for (let d = 1; d < k; d++) coeffs.push(randomBytes(1)[0]);
    return coeffs;
  });
  const out: Uint8Array[] = [];
  for (let id = 1; id <= n; id++) {
    const y = new Uint8Array(secret.length);
    for (let j = 0; j < secret.length; j++) {
      let acc = 0;
      let xPow = 1;
      for (const c of polys[j]) {
        acc ^= gfMul(c, xPow);
        xPow = gfMul(xPow, id);
      }
      y[j] = acc;
    }
    out.push(new Uint8Array([id, ...y]));
  }
  return out;
}
/** Reference combine: Lagrange interpolation at x=0 (test-only). */
function refCombine(shares: Uint8Array[]): Uint8Array {
  const len = shares[0].length - 1;
  const out = new Uint8Array(len);
  for (let j = 0; j < len; j++) {
    let acc = 0;
    for (let i = 0; i < shares.length; i++) {
      const xi = shares[i][0];
      let num = 1;
      let den = 1;
      for (let m = 0; m < shares.length; m++) {
        if (m === i) continue;
        const xm = shares[m][0];
        num = gfMul(num, xm);
        den = gfMul(den, xi ^ xm);
      }
      acc ^= gfMul(shares[i][j + 1], gfDiv(num, den));
    }
    out[j] = acc;
  }
  return out;
}

describe('Shamir (secrets.js-grempe 2.0.0, GF(256))', () => {
  it('reconstructs a 32-byte DEK from exactly k shares (2-of-3)', () => {
    const dek = generateDek();
    const shares = splitDek(dek, 3, 2);
    expect(shares).toHaveLength(3);
    expect(shares[0]).toHaveLength(99); // 1 + 2 + 96 (128-bit padding, see header)
    for (const pair of [shares.slice(0, 2), shares.slice(1, 3), [shares[0], shares[2]]]) {
      expect(hex(combineShares(pair))).toBe(hex(dek));
    }
  });

  it('reconstructs from k shares at larger thresholds (3-of-5)', () => {
    const dek = generateDek();
    const shares = splitDek(dek, 5, 3);
    expect(hex(combineShares(shares.slice(0, 3)))).toBe(hex(dek));
    expect(hex(combineShares([shares[1], shares[3], shares[4]]))).toBe(hex(dek));
  });

  it('k-1 shares do NOT reconstruct the DEK (wrong value, no throw)', () => {
    const dek = generateDek();
    const shares = splitDek(dek, 3, 2);
    const wrong = combineShares(shares.slice(0, 1));
    expect(hex(wrong)).not.toBe(hex(dek));
  });

  it('k-1 shares fail loudly at the AES-256-GCM layer (auth tag)', () => {
    const dek = generateDek();
    const enc = encryptPayload(dek, Buffer.from('DUMMY-SANDBOX-CREDENTIAL lockstep-test (DUMMY)', 'utf8'), 'test-1');
    const shares = splitDek(dek, 3, 2);
    const wrongDek = combineShares(shares.slice(0, 1));
    expect(() => decryptPayload(wrongDek, enc, 'test-1')).toThrow();
    // ...while the k-share DEK decrypts fine.
    expect(Buffer.from(decryptPayload(combineShares(shares.slice(0, 2)), enc, 'test-1')).toString('utf8')).toContain('DUMMY');
  });

  it('rejects invalid thresholds', () => {
    const dek = generateDek();
    expect(() => splitDek(dek, 3, 1)).toThrow();
    expect(() => splitDek(dek, 3, 4)).toThrow();
    expect(() => splitDek(dek, 17, 2)).toThrow(); // n <= 16 (native multisig cap)
  });

  it('reference GF(256) implementation (test-only) agrees with the theory', () => {
    const dek = generateDek();
    const shares = refSplit(dek, 5, 3);
    expect(hex(refCombine(shares.slice(0, 3)))).toBe(hex(dek));
    expect(hex(refCombine([shares[0], shares[2], shares[4]]))).toBe(hex(dek));
    expect(hex(refCombine(shares.slice(0, 2)))).not.toBe(hex(dek));
  });
});
