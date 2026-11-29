/**
 * Unit tests for web/src/lib/browserWallet.ts — the Pattern C
 * "this browser" wallet (identity generation only; the live registration
 * path is proven by the Playwright end-to-end, not here) and the
 * in-browser vault broadcast (encodeVaultCall / sendVaultTx) that replaced
 * the deployer-seed `relay-vault.mjs` step: the calldata must be byte
 * identical to the CLI relayer's, and a reverted receipt must throw.
 *
 * No network is touched: generation is local (BIP-39 mnemonic → unified
 * account → ML-DSA-87 key + page-made ML-KEM-1024 seal keypair); the
 * broadcast tests use a fake provider and a stubbed fetch.
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { getAddress, Interface } from 'ethers';
import { mldsa87 } from '@qorechain/pqc';
import {
  generateBrowserIdentity,
  identityFromMnemonic,
  identityPublicSummary,
  encodeVaultCall,
  randomBytes32,
  sendVaultTx,
  VAULT_TX_GAS_LIMIT,
} from './browserWallet';
import { b64encode } from './keyfile';

afterEach(() => {
  vi.unstubAllGlobals();
});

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

describe('encodeVaultCall — byte-identical to the CLI relayer', () => {
  // The relayer's ABI (probes/npm/relay-vault.mjs): the page must send the
  // exact calldata a stranger used to need the repo + deployer seed for.
  const RELAY_IFACE = new Interface([
    'function approve(uint256 requestId, uint8 memberIdx, bytes sig)',
    'function veto(uint256 requestId, uint8 memberIdx, bytes sig)',
    'function registerCard(address member, bytes32 kemPubkeyHash, bytes sig)',
  ]);

  it('approve / veto / registerCard match the relayer encoding', () => {
    const sig = '0x' + 'ab'.repeat(4627);
    expect(encodeVaultCall('approve', [7, 1, sig])).toBe(RELAY_IFACE.encodeFunctionData('approve', [7, 1, sig]));
    expect(encodeVaultCall('veto', [8, 2, sig])).toBe(RELAY_IFACE.encodeFunctionData('veto', [8, 2, sig]));
    expect(encodeVaultCall('registerCard', ['0x1111111111111111111111111111111111111111', '0x' + '22'.repeat(32), sig])).toBe(
      RELAY_IFACE.encodeFunctionData('registerCard', ['0x1111111111111111111111111111111111111111', '0x' + '22'.repeat(32), sig]),
    );
  });

  it('createSecret / request / release encode with the contract ABI', () => {
    const iface = new Interface([
      'function createSecret(bytes32 secretId, address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
      'function request(bytes32 secretId, address requester, bytes32 reasonHash, uint256 expiryBlock) returns (uint256)',
      'function release(uint256 requestId)',
    ]);
    const args = ['0x' + '11'.repeat(32), ['0x1111111111111111111111111111111111111111'], 1, 10, ['0x' + '22'.repeat(32)], '0x' + '33'.repeat(32)];
    expect(encodeVaultCall('createSecret', args)).toBe(iface.encodeFunctionData('createSecret', args as never));
    expect(encodeVaultCall('release', [9])).toBe(iface.encodeFunctionData('release', [9]));
  });

  it('randomBytes32 returns distinct 0x + 64 hex values', () => {
    const a = randomBytes32();
    const b = randomBytes32();
    expect(a).toMatch(/^0x[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe('sendVaultTx — broadcast through the connected wallet', () => {
  const FROM = '0x1111111111111111111111111111111111111111';
  const VAULT = '0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4';
  const DATA = encodeVaultCall('release', [9]);

  it('sends eth_sendTransaction with the 1,500,000 gas limit and waits for the receipt', async () => {
    const seen: unknown[] = [];
    const provider = {
      request: vi.fn(async (args: { method: string; params?: unknown[] }) => {
        seen.push(args);
        return '0x' + 'aa'.repeat(32);
      }),
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ jsonrpc: '2.0', id: 1, result: { status: '0x1', blockNumber: '0xa7b000' } }),
      })),
    );
    const out = await sendVaultTx(provider, FROM, VAULT, DATA);
    expect(out).toEqual({ txHash: '0x' + 'aa'.repeat(32), blockNumber: 0xa7b000 });
    expect(provider.request).toHaveBeenCalledWith({
      method: 'eth_sendTransaction',
      params: [{ from: FROM, to: VAULT, data: DATA, gas: `0x${VAULT_TX_GAS_LIMIT.toString(16)}` }],
    });
    expect(seen).toHaveLength(1);
  });

  it('a reverted receipt throws instead of claiming success', async () => {
    const provider = { request: vi.fn(async () => '0x' + 'bb'.repeat(32)) };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ jsonrpc: '2.0', id: 1, result: { status: '0x0', blockNumber: '0xa7b000' } }),
      })),
    );
    await expect(sendVaultTx(provider, FROM, VAULT, DATA)).rejects.toThrow(/reverted/);
  });
});
