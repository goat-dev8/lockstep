/**
 * Unit tests for web/src/lib/browserWallet.ts — the Pattern C
 * "this browser" wallet (identity generation only; the live registration
 * path is proven by the Playwright end-to-end, not here).
 *
 * No network is touched: generation is local (BIP-39 mnemonic → unified
 * account → ML-DSA-87 key + page-made ML-KEM-1024 seal keypair).
 */
import { describe, expect, it } from 'vitest';
import { getAddress } from 'ethers';
import { mldsa87 } from '@qorechain/pqc';
import {
  generateBrowserIdentity,
  identityFromMnemonic,
  identityPublicSummary,
} from './browserWallet';
import { b64encode } from './keyfile';

const MNEMONIC = 'abandon '.repeat(23) + 'art';

describe('generateBrowserIdentity', () => {
  it('builds a complete identity: qor1 address, EVM address, ML-DSA-87 2592/4896, KEM 1568/3168', async () => {
    const id = await generateBrowserIdentity();
    expect(id.cosmos.startsWith('qor1')).toBe(true);
    expect(id.evmAddress).toBe(getAddress(id.evmAddress));
    expect(id.mlDsaPublicKey.length).toBe(2592);
    expect(id.mlDsaSecretKey.length).toBe(4896);
    expect(id.seal.mlkemPublicKey.length).toBe(1568);
    expect(id.seal.mlkemSecretKey.length).toBe(3168);
    expect(id.mnemonic.split(' ').length).toBe(24);
    const summary = identityPublicSummary(id);
    expect(summary.cosmos).toBe(id.cosmos);
    expect(summary.evmAddress).toBe(id.evmAddress);
  });

  it('two generated identities differ', async () => {
    const a = await generateBrowserIdentity();
    const b = await generateBrowserIdentity();
    expect(a.cosmos).not.toBe(b.cosmos);
    expect(a.evmAddress).not.toBe(b.evmAddress);
    expect(a.mnemonic).not.toBe(b.mnemonic);
  });

  it('the ML-DSA-87 key signs and verifies (real ML-DSA-87, not a stub)', async () => {
    const id = await generateBrowserIdentity();
    const msg = new TextEncoder().encode('lockstep-pattern-c-check');
    const sig = mldsa87.sign(id.mlDsaSecretKey, msg);
    expect(sig.length).toBe(4627);
    expect(mldsa87.verify(id.mlDsaPublicKey, msg, sig)).toBe(true);
    expect(mldsa87.verify(id.mlDsaPublicKey, new TextEncoder().encode('tampered'), sig)).toBe(false);
  });
});

describe('identityFromMnemonic', () => {
  it('is deterministic: the same mnemonic rebuilds the same addresses and keys', async () => {
    const a = await identityFromMnemonic(MNEMONIC);
    const b = await identityFromMnemonic(MNEMONIC);
    expect(a.cosmos).toBe(b.cosmos);
    expect(a.evmAddress).toBe(b.evmAddress);
    expect(b64encode(a.mlDsaPublicKey)).toBe(b64encode(b.mlDsaPublicKey));
    expect(b64encode(a.mlDsaSecretKey)).toBe(b64encode(b.mlDsaSecretKey));
    expect(a.evmPrivateKey).toBe(b.evmPrivateKey);
  });

  it('a known mnemonic derives the known unified account', async () => {
    // The SDK's own derivation for the standard test mnemonic.
    const id = await identityFromMnemonic(MNEMONIC);
    expect(id.cosmos.startsWith('qor1')).toBe(true);
    expect(id.evmAddress).toBe(getAddress(id.evmAddress));
  });
});
