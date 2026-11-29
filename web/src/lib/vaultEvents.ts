/**
 * Live vault events — eth_getLogs, not a fixture.
 *
 * The Audit trail panel (/app) used to show staged walkthrough rows and
 * said so in the code ("this panel does not read eth_getLogs yet"). The
 * vault has real events on chain — 48 of them at first wiring, from the
 * deploy block 10952769 — so this module reads them and both the /app
 * Audit trail and the landing "latest vault events" strip render them.
 *
 * Two node limits shape the fetch:
 *  - eth_getLogs rejects a [from, to] range wider than 10,000 blocks
 *    (-32000 "maximum [from, to] blocks distance: 10000"), so the range
 *    from the deploy block is walked in 10,000-block windows.
 *  - Reads go through the same-origin proxy (/qore-evm) via postRpc,
 *    exactly like the other live reads in live.ts / wallet.ts.
 *
 * Nothing here is secret: event logs are public chain data.
 */
import { useEffect, useState } from 'react';
import { Interface } from 'ethers';
import { VAULT, postRpc } from './live';

export const EXPLORER_TX = 'https://explore.qore.network/tx/';

/** The Diana node rejects eth_getLogs ranges wider than this. */
export const LOG_RANGE_LIMIT = 10_000;

export const VAULT_EVENTS_ABI = [
  'event SecretCreated(bytes32 indexed secretId, address indexed creator, uint8 k, uint8 n, uint16 delayBlocks, bytes32 ciphertextHash)',
  'event RequestOpened(uint256 indexed requestId, bytes32 indexed secretId, address indexed requester, uint256 expiryBlock)',
  'event Approved(uint256 indexed requestId, uint8 indexed memberIdx, uint256 approvalCount)',
  'event DelayStarted(uint256 indexed requestId, uint256 releaseBlock)',
  'event Vetoed(uint256 indexed requestId, uint8 indexed memberIdx)',
  'event ResealCommitted(uint256 indexed requestId, uint8 indexed memberIdx, bytes32 envelopeHash)',
  'event Released(uint256 indexed requestId, address indexed requester)',
  'event CardRegistered(address indexed member, bytes32 indexed kemPubkeyHash, uint256 registeredAt)',
] as const;

const VAULT_IFACE = new Interface([...VAULT_EVENTS_ABI]);

export function shortAddr(address: string): string {
  if (address.length < 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export interface VaultEvent {
  name: string;
  /** Request id for request-scoped events; null for SecretCreated / CardRegistered. */
  requestId: number | null;
  /** 0-based member index for member-scoped events; null otherwise. */
  memberIdx: number | null;
  detail: string;
  block: number;
  txHash: string;
  logIndex: number;
}

export interface RawLog {
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  logIndex: string;
}

function eventDetail(name: string, a: Record<string, unknown>): { detail: string; requestId: number | null; memberIdx: number | null } {
  const n = (v: unknown) => Number(v);
  switch (name) {
    case 'SecretCreated':
      return {
        detail: `secret ${String(a.secretId).slice(0, 10)}… · ${a.k} of ${a.n} members · delay ${a.delayBlocks} blocks · creator ${shortAddr(String(a.creator))}`,
        requestId: null,
        memberIdx: null,
      };
    case 'RequestOpened':
      return {
        detail: `req-${a.requestId} opened by ${shortAddr(String(a.requester))} · expires block ${a.expiryBlock}`,
        requestId: n(a.requestId),
        memberIdx: null,
      };
    case 'Approved':
      return {
        detail: `req-${a.requestId} · member ${n(a.memberIdx) + 1} approved · ${a.approvalCount} of 3`,
        requestId: n(a.requestId),
        memberIdx: n(a.memberIdx),
      };
    case 'DelayStarted':
      return {
        detail: `req-${a.requestId} · delay started · release at block ${a.releaseBlock}`,
        requestId: n(a.requestId),
        memberIdx: null,
      };
    case 'Vetoed':
      return {
        detail: `req-${a.requestId} · member ${n(a.memberIdx) + 1} vetoed — request ended`,
        requestId: n(a.requestId),
        memberIdx: n(a.memberIdx),
      };
    case 'ResealCommitted':
      return {
        detail: `req-${a.requestId} · member ${n(a.memberIdx) + 1} re-sealed · envelope ${String(a.envelopeHash).slice(0, 10)}…`,
        requestId: n(a.requestId),
        memberIdx: n(a.memberIdx),
      };
    case 'Released':
      return {
        detail: `req-${a.requestId} · released to ${shortAddr(String(a.requester))}`,
        requestId: n(a.requestId),
        memberIdx: null,
      };
    case 'CardRegistered':
      return {
        detail: `member ${shortAddr(String(a.member))} registered a key · block ${a.registeredAt}`,
        requestId: null,
        memberIdx: null,
      };
    default:
      return { detail: name, requestId: null, memberIdx: null };
  }
}

/** Decode one raw eth_getLogs entry into a VaultEvent, or null if it is
    not a LockstepVault event (unknown topic). Pure — unit-tested. */
export function decodeVaultLog(log: RawLog): VaultEvent | null {
  let parsed;
  try {
    parsed = VAULT_IFACE.parseLog({ topics: log.topics as [string, ...string[]], data: log.data });
  } catch {
    return null;
  }
  if (!parsed) return null;
  /* ethers v6 Result enumerates only numeric indices via Object.entries,
     so read each input by its fragment name — the names are what
     eventDetail looks up. */
  const args: Record<string, unknown> = {};
  parsed.fragment.inputs.forEach((input, i) => {
    const v = parsed.args[i];
    args[input.name] = typeof v === 'bigint' ? v.toString() : String(v);
  });
  const { detail, requestId, memberIdx } = eventDetail(parsed.name, args);
  return {
    name: parsed.name,
    requestId,
    memberIdx,
    detail,
    block: parseInt(log.blockNumber, 16),
    txHash: log.transactionHash,
    logIndex: parseInt(log.logIndex, 16),
  };
}

async function rpcResult(method: string, params: unknown[]): Promise<unknown> {
  const res = await postRpc({ jsonrpc: '2.0', id: 1, method, params });
  if (!res.ok) throw new Error(`Vault events read failed: RPC ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Vault events read failed: ${json.error.message ?? 'unknown RPC error'}`);
  return json.result;
}

/** All vault events from the deploy block to the latest block, oldest
    first. Walks the range in LOG_RANGE_LIMIT windows — the node rejects
    wider ranges. */
export async function fetchVaultEvents(): Promise<{ events: VaultEvent[]; latestBlock: number }> {
  const latestBlock = parseInt(String(await rpcResult('eth_blockNumber', [])), 16);
  const events: VaultEvent[] = [];
  let from = VAULT.deployBlock;
  while (from <= latestBlock) {
    const to = Math.min(from + LOG_RANGE_LIMIT - 1, latestBlock);
    const logs = (await rpcResult('eth_getLogs', [
      {
        address: VAULT.address,
        fromBlock: `0x${from.toString(16)}`,
        toBlock: `0x${to.toString(16)}`,
      },
    ])) as RawLog[];
    for (const log of logs) {
      const ev = decodeVaultLog(log);
      if (ev) events.push(ev);
    }
    from = to + 1;
  }
  events.sort((a, b) => a.block - b.block || a.logIndex - b.logIndex);
  return { events, latestBlock };
}

export interface VaultEventsState {
  events: VaultEvent[];
  status: 'loading' | 'live' | 'error';
  fetchedAt: string | null;
  error: string | null;
}

/** Live vault events, polled. A failed poll keeps the last good events
    on screen (the panel says when they were fetched); the error state
    only shows when no events have ever loaded. */
export function useVaultEvents(pollMs = 30000): VaultEventsState {
  const [state, setState] = useState<VaultEventsState>({ events: [], status: 'loading', fetchedAt: null, error: null });
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const { events } = await fetchVaultEvents();
        if (alive) setState({ events, status: 'live', fetchedAt: new Date().toISOString(), error: null });
      } catch (e) {
        if (alive) {
          setState((prev) =>
            prev.events.length > 0
              ? { ...prev, error: e instanceof Error ? e.message : 'Vault events read failed' }
              : { events: [], status: 'error', fetchedAt: null, error: e instanceof Error ? e.message : 'Vault events read failed' },
          );
        }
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
