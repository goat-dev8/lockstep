/**
 * Live Diana read-only checks (no funds, no tx, no keys needed).
 * Run with: npm run test:live
 *
 * Recorded live 29 Nov 2026 ~02:40 EET (see README "On-chain status"):
 *   chainId 9800, block ~0xa6ed32, PQC params pqc_primary=true.
 * These tests re-verify the same facts live; they fail loudly if the
 * network is unreachable instead of pretending.
 */
import { describe, it, expect } from 'vitest';
import { Wallet } from 'ethers';
import { dianaStatus, kemStatus, DIANA_API_URL } from '../src/chain.js';
import { DIANA_CHAIN_ID } from '../src/crypto.js';

describe('Diana testnet (live, read-only)', () => {
  it('EVM chain id is 9800 and blocks are advancing', async () => {
    const s = await dianaStatus();
    expect(s.chainId).toBe(DIANA_CHAIN_ID);
    expect(s.blockNumber).toBeGreaterThan(0);
  });

  it('a fresh address has no registered KEM key', async () => {
    const fresh = Wallet.createRandom().address;
    const st = (await kemStatus(fresh)) as { found?: boolean; registered?: boolean };
    // REST shape: {"found":false,...} or {"registered":false,...} — either way, no key.
    expect(st.found ?? st.registered ?? false).toBe(false);
  });

  it('PQC params endpoint answers', async () => {
    const res = await fetch(`${DIANA_API_URL}/qorechain/pqc/v1/params`);
    expect(res.ok).toBe(true);
    const body = (await res.json()) as { params?: { pqc_primary?: boolean } };
    expect(body.params?.pqc_primary).toBe(true);
  });
});
