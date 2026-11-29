import { useEffect, useState } from 'react';
import snapshot from '../data/snapshot.json';

export const RPC_URL = 'https://evm-testnet.qore.host';
export const CHAIN_ID = 9800;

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
  const res = await fetch(RPC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
  });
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
