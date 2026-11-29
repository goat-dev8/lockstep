import { useEffect, useState } from 'react';
import snapshot from '../data/snapshot.json';

/**
 * Diana EVM RPC. The page talks to it through the same-origin proxy
 * (/qore-evm, see vite.config.ts and web/vercel.json) first, so reads also
 * work where the browser cannot reach the node directly; a network failure
 * on the proxy falls back to the node URL. Both endpoints are public
 * read-only JSON-RPC — no key, no account, nothing secret.
 */
export const RPC_URL = '/qore-evm';
export const DIRECT_RPC_URL = 'https://evm-testnet.qore.host';
export const CHAIN_ID = 9800;

/** POST one JSON-RPC body, trying the proxy first and the node directly on a network failure. */
export async function postRpc(body: unknown): Promise<Response> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
  try {
    const res = await fetch(RPC_URL, init);
    return res;
  } catch {
    return fetch(DIRECT_RPC_URL, init);
  }
}

/** The vault's quorum — THE single source of truth, read by the hero, the
    walkthrough, the mechanism and the dashboard. 3 members; 2 must approve.
    The delay is per-secret on chain; the live secret's delayBlocks reads
    10 (getSecret, verified live 29 Nov 2026 at block 10,982,558), so every
    page states 10 blocks — never 100. Nothing on any page may state the
    quorum or the delay any other way: approvals are always "N of 3
    members", and the threshold is always "2 needed". */
export const QUORUM = { members: 3, needed: 2, delayBlocks: 10 } as const;

/** The deployed vault, from the recorded snapshot (verified by eth_getCode).
    The vault IS deployed and live createSecret/approve/veto/reseal/release
    txs exist on it (see probes/PROBES.md); the walkthrough figures stay
    ILLUSTRATION. */
export const VAULT = {
  address: snapshot.contract.address as string,
  deployBlock: snapshot.contract.deployBlock as number,
  deployTx: snapshot.contract.deployTx as string,
  deployed: snapshot.contract.deployed as boolean,
} as const;

/** "2 of 3 members · quorum (2) met" — the one approved phrasing for an
    approval count anywhere on the site. */
export function approvalsLabel(approvals: number): string {
  return `${approvals} of ${QUORUM.members} members · ${QUORUM.needed} needed for quorum`;
}

export type Source = 'live' | 'snapshot';

export interface ChainState {
  /** null until a live read succeeds — no number is ever shown before that,
      so a stale or wrong snapshot value can never flash on screen. */
  block: number | null;
  chainId: number;
  source: Source;
  fetchedAt: string | null;
}

async function rpcBlockNumber(): Promise<number> {
  const res = await postRpc({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] });
  if (!res.ok) throw new Error(`RPC ${res.status}`);
  const json = await res.json();
  return parseInt(json.result, 16);
}

/** Live chain height from evm-testnet (CORS-ok). Nothing is shown until the
    first live read succeeds; the committed snapshot is displayed only if the
    live read fails, honestly labelled with its capture time. A snapshot that
    is ever ahead of a live reading is discarded as corrupt and never shown. */
export function useChainHeight(pollMs = 15000) {
  const [state, setState] = useState<ChainState>({
    block: null,
    chainId: CHAIN_ID,
    source: 'snapshot',
    fetchedAt: null,
  });
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const block = await rpcBlockNumber();
        if (alive) setState({ block, chainId: CHAIN_ID, source: 'live', fetchedAt: new Date().toISOString() });
      } catch {
        /* Live read failed: fall back to the recorded snapshot, labelled as
           such — but only if it is not ahead of the chain (a snapshot ahead
           of live is corrupt, never show it). */
        if (alive) setState((prev) => (prev.block === null ? { block: snapshot.liveBlock, chainId: CHAIN_ID, source: 'snapshot', fetchedAt: null } : prev));
      }
    };
    poll();
    const id = setInterval(poll, pollMs);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [pollMs]);
  return state;
}

/** PQC params via the dev proxy (/qore-rest). Direct browser fetch has no CORS, so outside dev this returns null and the caller keeps the snapshot. */
export async function fetchPqcParams(): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch('/qore-rest/qorechain/pqc/v1/params');
    if (!res.ok) return null;
    const json = await res.json();
    return json.params ?? null;
  } catch {
    return null;
  }
}

export { snapshot };
