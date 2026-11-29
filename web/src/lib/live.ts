import { useEffect, useState } from 'react';
import snapshot from '../data/snapshot.json';

export const RPC_URL = 'https://evm-testnet.qore.host';
export const CHAIN_ID = 9800;

export type Source = 'live' | 'snapshot';

export interface ChainState {
  block: number;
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

/** Live chain height from evm-testnet (CORS-ok). Falls back to the committed snapshot, honestly labelled. */
export function useChainHeight(pollMs = 15000) {
  const [state, setState] = useState<ChainState>({
    block: snapshot.liveBlock,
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
        /* keep snapshot, honestly labelled */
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
