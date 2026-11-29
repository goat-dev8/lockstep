/**
 * Shared wallet module for Lockstep (QoreChain Diana, EVM chain id 9800).
 *
 * Detection order, per docs.qorechain.io/qorex/dapp-integration/:
 *   1. EIP-6963 announcement with rdns === 'network.qore.qorex' (QoreX).
 *   2. window.qorex?.evm (QoreX EIP-1193 provider, same wallet).
 *   3. window.ethereum (any other injected wallet — generic fallback).
 *
 * QoreX NEVER sets window.ethereum — code that assumes window.ethereum is
 * QoreX will silently talk to the wrong wallet (or to nothing). Never
 * assume it. A site also CANNOT switch QoreX's network: on mainnet the
 * page must show the in-QoreX switch instructions instead of calling
 * wallet_switchEthereumChain (QoreX answers 4100).
 *
 * QoreX detection uses the official @qorechain/qorex-types helpers
 * (discoverQorexEip1193 / getQorexNative). The extension can inject a few
 * moments after the page loads, so discovery polls for ~1.5s instead of
 * giving up on the first quiet moment.
 *
 * What this module never does: hold, request or derive any ML-DSA-87 key,
 * ask for any signature, or send anything on chain. This page is READ-ONLY:
 * it shows who the connected address is, whether its ML-DSA-87 key is
 * registered (pqcKeyStatus), and the vault's live state. An approval counts
 * only as an ML-DSA-87 signature checked by pqcVerify on chain — so
 * approvals are signed with the member's ML-DSA-87 key in the CLI (or
 * QoreX, where that key lives), never here. No classical signature from
 * this page is ever presented as an approval: an approval is ML-DSA-87 on
 * chain, or it is not an approval.
 *
 * No secrets in this file. No key is generated, stored or entered here.
 * All reads below are public eth_call / eth_chainId.
 */
import { useEffect, useState } from 'react';
import { Interface, getAddress } from 'ethers';
import {
  QOREX_DOWNLOAD_URLS,
  QOREX_RDNS as OFFICIAL_QOREX_RDNS,
  discoverQorexEip1193,
  getQorexNative,
  hasCapability,
} from '@qorechain/qorex-types';
import { CHAIN_ID, RPC_URL, VAULT, postRpc } from './live';

export const QOREX_RDNS = OFFICIAL_QOREX_RDNS;
export const QOREX_CHROME_DOWNLOAD_URL = QOREX_DOWNLOAD_URLS.chrome;
export const DIANA_CHAIN_ID = CHAIN_ID; // 9800
export const DIANA_CHAIN_ID_HEX = '0x2648';
export const DIANA_CHAIN_ID_STR = 'qorechain-diana';
export const PQC_KEY_STATUS_ADDRESS = '0x0000000000000000000000000000000000000a02';
export const MLDSA87_ALGORITHM_ID = 1;
export const MLDSA87_PUBKEY_LEN = 2592;
export const MLDSA87_SIG_LEN = 4627;

/* ------------------------------------------------------------------ */
/* Pattern A gate — signArbitrary (B4, PROBE-GATED)                    */
/*                                                                     */
/* The docs say signArbitrary exists from extension 0.4.0, but the    */
/* installed @qorechain/qorex-types 0.1.0 says it is "present but      */
/* refused in current builds: rejects with 'QoreX: signArbitrary not  */
/* yet supported'". Nothing in this file claims a QoreX card or       */
/* approval works until the live probe A passes (probes/day1-probe.html */
/* + ProbeVerifier 0xd54575191095b863459119E7b853Dad50E569241). Every    */
/* Pattern A action below is built defensively: a refusal is a human  */
/* message, the rest of the dashboard keeps working, and no classical */
/* signature is ever presented as an approval.                        */
/* ------------------------------------------------------------------ */

export const SIGN_ARBITRARY_GATE = 'PROBE-GATED' as const;
export const SIGN_ARBITRARY_PREFIX = 'qorechain-msg-v1|qorechain-diana|';
export const SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE =
  'QoreX refused to sign: this QoreX build does not support signArbitrary yet (“QoreX: signArbitrary not yet supported”). Nothing was signed and nothing changed. Cards and approvals through QoreX stay PROBE-GATED until the live probe passes — use the CLI with the member’s ML-DSA-87 key instead.';

export type SignArbitraryResult =
  | { status: 'signed'; signatureHex: string; supported: boolean }
  | { status: 'refused'; message: string; supported: boolean }
  | { status: 'unavailable'; message: string; supported: boolean };

/**
 * Ask QoreX to sign `data` with the member's ML-DSA-87 key (Pattern A).
 * QoreX applies the "qorechain-msg-v1|qorechain-diana|" prefix itself;
 * the contract verifies prefix+data. A refusal is returned as data, never
 * thrown — the caller shows the human message and the page keeps working.
 */
export async function requestSignArbitrary(signer: string, data: Uint8Array): Promise<SignArbitraryResult> {
  const native = getQorexNative();
  if (!native) {
    return { status: 'unavailable', message: 'QoreX is not installed on this page — install it to sign with your PQ wallet.', supported: false };
  }
  const supported = hasCapability(native, 'signArbitrary');
  try {
    // The installed types declare signArbitrary(): Promise<never> (refused
    // in current builds). The call is still attempted — the live probe is
    // exactly this call — and any rejection is mapped to a human message.
    const sig = (await (native as unknown as {
      signArbitrary: (chainId: string, signer: string, data: Uint8Array) => Promise<unknown>;
    }).signArbitrary(DIANA_CHAIN_ID_STR, signer, data)) as string;
    if (typeof sig !== 'string' || !sig.startsWith('0x')) {
      return { status: 'refused', message: 'QoreX returned an unexpected signature shape. Nothing was recorded.', supported };
    }
    return { status: 'signed', signatureHex: sig, supported };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/not yet supported/i.test(message)) return { status: 'refused', message: SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE, supported };
    if (/KEY_NOT_REGISTERED/i.test(message)) {
      return {
        status: 'refused',
        message: 'QoreX refused: this account has no registered ML-DSA-87 key yet (KEY_NOT_REGISTERED). Register the key in QoreX first — the account must have sent at least one QoreX transaction.',
        supported,
      };
    }
    if ((err as { code?: number })?.code === 4001 || /rejected|denied|closed/i.test(message)) {
      return { status: 'refused', message: 'You closed the QoreX prompt without signing. Nothing changed.', supported };
    }
    return { status: 'refused', message: `QoreX refused to sign: ${message}`, supported };
  }
}

/** The card data a member hands to signArbitrary (contract cardMessage format). */
export function buildCardData(vault: string, member: string, kemPubkeyHash: string): string {
  const bare = (h: string) => h.toLowerCase().replace(/^0x/, '');
  return `lockstep-card-v1|${DIANA_CHAIN_ID}|${bare(vault)}|${bare(member)}|${bare(kemPubkeyHash)}`;
}

export const REQUEST_STATUS_NAMES = ['PENDING', 'DELAY', 'RELEASED', 'VETOED'] as const;

/* ------------------------------------------------------------------ */
/* Provider types (minimal EIP-1193 / EIP-6963 surface we actually use) */
/* ------------------------------------------------------------------ */

export interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
}

export interface ProviderDetail {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: Eip1193Provider;
}

export type WalletSource = 'eip6963-qorex' | 'window.qorex' | 'window.ethereum';

export interface DetectedWallet {
  name: string;
  rdns: string | null;
  source: WalletSource;
  provider: Eip1193Provider;
  isQorex: boolean;
}

/* The @qorechain/qorex-types package types window.qorex for us; only the
   generic window.ethereum fallback needs a local declaration. */
declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

/* ------------------------------------------------------------------ */
/* QoreX native lane (official helper) — present? what can it do?      */
/*                                                                     */
/* The native lane is where an ML-DSA-87 signature could come from    */
/* (signArbitrary). Per @qorechain/qorex-types 0.1.0 that method is    */
/* NOT yet supported — it rejects before any prompt — so the page      */
/* reports it as unavailable and points at the CLI instead of         */
/* pretending the wallet can sign the approval today.                 */
/* ------------------------------------------------------------------ */

export interface NativeLaneStatus {
  present: boolean;
  capabilities: string[];
  signArbitrarySupported: boolean;
}

export function getNativeLaneStatus(): NativeLaneStatus {
  const native = getQorexNative();
  if (!native) return { present: false, capabilities: [], signArbitrarySupported: false };
  const caps = (native as unknown as { capabilities?: readonly unknown[] }).capabilities;
  const capabilities = caps ? [...caps].map(String) : [];
  return {
    present: true,
    capabilities,
    signArbitrarySupported: hasCapability(native, 'signArbitrary'),
  };
}

/**
 * Poll for QoreX for ~1.5s: the extension can inject after the page has
 * loaded. Each round uses the official EIP-6963 discovery (500ms window)
 * and also checks the native lane, so a late injection is still caught.
 */
export async function discoverQorexWithRetry(totalMs = 1500, stepMs = 500): Promise<{
  evm: Eip1193Provider | null;
  evmName: string;
  native: NativeLaneStatus;
}> {
  const deadline = Date.now() + totalMs;
  let evm: Eip1193Provider | null = null;
  let evmName = 'QoreX';
  let native = getNativeLaneStatus();
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    const found = await discoverQorexEip1193({ timeoutMs: Math.min(stepMs, remaining) });
    if (found) {
      // The official helper returns the QoreX EIP-1193 provider itself.
      evm = found as unknown as Eip1193Provider;
      evmName = 'QoreX';
      break;
    }
    native = getNativeLaneStatus();
    if (native.present && evm) break;
  }
  native = getNativeLaneStatus();
  return { evm, evmName, native };
}

/* ------------------------------------------------------------------ */
/* Discovery: EIP-6963 first, window.qorex second, window.ethereum last */
/* ------------------------------------------------------------------ */

function collectEip6963(timeoutMs = 1500): Promise<ProviderDetail[]> {
  if (typeof window === 'undefined') return Promise.resolve([]);
  return new Promise((resolve) => {
    const found = new Map<string, ProviderDetail>();
    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<ProviderDetail>).detail;
      if (detail?.info?.rdns) found.set(detail.info.rdns, detail);
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    // Re-ask every 500ms for the whole window: a wallet that injects late
    // still gets heard.
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    const asker = window.setInterval(() => window.dispatchEvent(new Event('eip6963:requestProvider')), 500);
    window.setTimeout(() => {
      window.clearInterval(asker);
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
      resolve([...found.values()]);
    }, timeoutMs);
  });
}

/** Pure pick: QoreX by rdns wins over every other announced wallet. */
export function pickQorexDetail(details: ProviderDetail[]): ProviderDetail | undefined {
  return details.find((d) => d.info.rdns === QOREX_RDNS);
}

/** All wallets the page can see, QoreX first. Duplicates (same provider object announced twice) are dropped.
 *  Discovery polls for ~1.5s (see discoverQorexWithRetry): the extension can inject after the page loads. */
export async function detectWallets(timeoutMs = 1500): Promise<DetectedWallet[]> {
  const out: DetectedWallet[] = [];
  const seen = new Set<Eip1193Provider>();
  const push = (w: DetectedWallet) => {
    if (!seen.has(w.provider)) {
      seen.add(w.provider);
      out.push(w);
    }
  };
  // Official QoreX discovery and the generic announcement sweep run together.
  const [qorexRetry, announced] = await Promise.all([discoverQorexWithRetry(timeoutMs), collectEip6963(timeoutMs)]);
  if (qorexRetry.evm) {
    push({ name: qorexRetry.evmName, rdns: QOREX_RDNS, source: 'eip6963-qorex', provider: qorexRetry.evm, isQorex: true });
  } else {
    const qorex = pickQorexDetail(announced);
    if (qorex) {
      push({ name: qorex.info.name || 'QoreX', rdns: qorex.info.rdns, source: 'eip6963-qorex', provider: qorex.provider, isQorex: true });
    }
  }
  if (typeof window !== 'undefined') {
    if (window.qorex?.evm) {
      push({ name: 'QoreX', rdns: QOREX_RDNS, source: 'window.qorex', provider: window.qorex.evm as unknown as Eip1193Provider, isQorex: true });
    }
    if (window.ethereum) {
      const name = window.ethereum.isMetaMask ? 'MetaMask' : 'Injected EVM wallet';
      push({ name, rdns: null, source: 'window.ethereum', provider: window.ethereum, isQorex: false });
    }
    // Any other announced wallet (not QoreX) is a generic fallback, listed after QoreX.
    for (const d of announced) {
      if (d.info.rdns !== QOREX_RDNS) {
        push({ name: d.info.name || 'Injected EVM wallet', rdns: d.info.rdns, source: 'window.ethereum', provider: d.provider, isQorex: false });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Connect / chain                                                     */
/* ------------------------------------------------------------------ */

export function shortAddress(address: string): string {
  if (address.length < 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export async function readChainId(provider: Eip1193Provider): Promise<number> {
  const hex = (await provider.request({ method: 'eth_chainId' })) as string;
  return parseInt(hex, 16);
}

/** eth_requestAccounts — opens the wallet approval once per site. Returns the checksummed account. */
export async function connectWallet(provider: Eip1193Provider): Promise<string> {
  const accounts = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
  if (!accounts || accounts.length === 0) throw new Error('No account was returned. Approve the connection in the wallet and try again.');
  return getAddress(accounts[0]);
}

/**
 * Switch a GENERIC wallet to Diana. Never call this for QoreX: a dApp cannot
 * switch QoreX's network (it answers 4100 — "switch the network in QoreX
 * itself"). For QoreX on the wrong network, show QOREX_TESTNET_STEPS.
 */
export async function switchToDiana(provider: Eip1193Provider): Promise<void> {
  await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: DIANA_CHAIN_ID_HEX }] });
}

export const QOREX_TESTNET_STEPS = {
  extension: 'In QoreX (extension): turn on Developer mode — tap the version number at the bottom of the popup seven times — then choose “Switch to testnet (diana)”.',
  app: 'In the QoreX app: Settings → “Use testnet (developers)”.',
} as const;

/** Human-readable form of a wallet/provider error (EIP-1193 codes).
 *  A refusal (4001) is the user's own choice — say so plainly, in words,
 *  not a code. Anything else reports the reason the wallet gave. */
export function walletErrorMessage(err: unknown): string {
  const e = err as { code?: number; message?: string };
  if (e?.code === 4001) return 'You closed the wallet without connecting. Nothing changed.';
  if (e?.code === 4100) return 'Not authorised (4100): the wallet refused — for QoreX this also means “switch the network in QoreX itself”, a site cannot do it.';
  if (e?.code === 4902) return 'Unknown chain (4902): this wallet does not know Diana (9800) yet — add it in the wallet first, then switch.';
  if (e?.code === 4200) return 'Not supported by this wallet (4200).';
  if (e?.message) return `Connection failed: ${String(e.message)}`;
  return 'Connection failed for an unknown reason. Try again.';
}

/* ------------------------------------------------------------------ */
/* Remembered connection — auto-reconnect without a prompt             */
/*                                                                     */
/* Only the KIND of connection is stored (never an address list, never */
/* a key): on the next visit the page silently re-checks eth_accounts   */
/* for a QoreX connection. Nothing here can unlock anything on its own.*/
/* ------------------------------------------------------------------ */

export type SavedConnection = { type: 'qorex'; rdns: string | null };

const CONNECTION_KEY = 'lockstep.wallet.connection.v1';

export function saveConnection(c: SavedConnection): void {
  try {
    localStorage.setItem(CONNECTION_KEY, JSON.stringify(c));
  } catch {
    /* Private mode / storage off — reconnect simply will not persist. */
  }
}

export function loadConnection(): SavedConnection | null {
  try {
    const raw = localStorage.getItem(CONNECTION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedConnection;
    if (parsed?.type === 'qorex') return parsed;
    return null;
  } catch {
    return null;
  }
}

export function clearConnection(): void {
  try {
    localStorage.removeItem(CONNECTION_KEY);
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ */
/* pqcKeyStatus — live read of the connected address from precompile 0x…0a02 */
/* ------------------------------------------------------------------ */

const PQC_STATUS_IFACE = new Interface([
  'function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)',
]);

export interface PqcKeyStatus {
  registered: boolean;
  algorithmId: number;
  algorithmName: string;
  pubkeyHex: string;
  pubkeyBytes: number;
  possessionProven: boolean;
  /** True only when the address could actually approve on chain: registered ML-DSA-87 key, 2,592-byte pubkey, possession proven. */
  eligible: boolean;
  source: 'live';
}

export async function readPqcKeyStatus(address: string, rpcUrl: string = RPC_URL): Promise<PqcKeyStatus> {
  const data = PQC_STATUS_IFACE.encodeFunctionData('pqcKeyStatus', [getAddress(address)]);
  // postRpc tries the same-origin proxy first, then the node directly.
  // rpcUrl is kept as an override for tests; the default path uses postRpc.
  const res =
    rpcUrl === RPC_URL
      ? await postRpc({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: PQC_KEY_STATUS_ADDRESS, data }, 'latest'] })
      : await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: PQC_KEY_STATUS_ADDRESS, data }, 'latest'] }),
        });
  if (!res.ok) throw new Error(`PQC precompile read failed: RPC ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`PQC precompile read failed: ${json.error.message ?? 'unknown RPC error'}`);
  if (typeof json.result !== 'string' || json.result === '0x') throw new Error('PQC precompile returned no data.');
  const [registered, algorithmIdRaw, pubkey, possessionProven] = PQC_STATUS_IFACE.decodeFunctionResult('pqcKeyStatus', json.result) as unknown as [
    boolean,
    bigint,
    string,
    boolean,
  ];
  const algorithmId = Number(algorithmIdRaw);
  const pubkeyBytes = (pubkey.length - 2) / 2;
  return {
    registered,
    algorithmId,
    algorithmName: algorithmId === MLDSA87_ALGORITHM_ID ? 'ML-DSA-87' : `unknown algorithm ${algorithmId}`,
    pubkeyHex: pubkey,
    pubkeyBytes,
    possessionProven,
    eligible: registered && algorithmId === MLDSA87_ALGORITHM_ID && pubkeyBytes === MLDSA87_PUBKEY_LEN && possessionProven,
    source: 'live',
  };
}

/* ------------------------------------------------------------------ */
/* Vault reads — live eth_call against the deployed LockstepVault       */
/* ------------------------------------------------------------------ */

const VAULT_IFACE = new Interface([
  'function nextRequestId() view returns (uint256)',
  'function getRequest(uint256 requestId) view returns (bytes32 secretId, address requester, uint256 expiryBlock, uint256 approvalCount, uint256 resealCount, uint256 releaseBlock, uint8 status)',
  'function getSecret(bytes32 secretId) view returns (address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
  'function hasApproved(uint256 requestId, uint8 memberIdx) view returns (bool)',
  'function approveMessage(uint256 requestId) view returns (bytes)',
  'function approveSignedMessage(uint256 requestId) view returns (bytes)',
  'function cardMessage(address member, bytes32 kemPubkeyHash) view returns (bytes)',
  'function cardSignedMessage(address member, bytes32 kemPubkeyHash) view returns (bytes)',
  'function getCard(address member) view returns (bytes32 kemPubkeyHash, uint256 registeredAt, bool exists)',
]);

async function ethCall(rpcUrl: string, to: string, data: string): Promise<string> {
  const res =
    rpcUrl === RPC_URL
      ? await postRpc({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] })
      : await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
        });
  if (!res.ok) throw new Error(`Vault read failed: RPC ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Vault read failed: ${json.error.message ?? 'unknown RPC error'}`);
  if (typeof json.result !== 'string') throw new Error('Vault read failed: no result.');
  return json.result;
}

export interface LiveRequest {
  id: number;
  secretId: string;
  requester: string;
  expiryBlock: number;
  approvalCount: number;
  resealCount: number;
  releaseBlock: number;
  status: number;
  statusName: (typeof REQUEST_STATUS_NAMES)[number];
}

export interface LiveSecret {
  members: string[];
  k: number;
  delayBlocks: number;
  ciphertextHash: string;
}

export interface MemberCard {
  kemPubkeyHash: string;
  registeredAt: number;
  exists: boolean;
  source: 'live';
}

/** The exact data bytes QoreX would sign for an approval (vault's approveMessage view). */
export async function fetchApproveMessageData(requestId: number, rpcUrl: string = RPC_URL): Promise<string> {
  const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('approveMessage', [requestId]));
  const [bytes] = VAULT_IFACE.decodeFunctionResult('approveMessage', raw) as unknown as [string];
  return bytes;
}

/** The exact data bytes QoreX would sign for a member card (vault's cardMessage view). */
export async function fetchCardMessageData(member: string, kemPubkeyHash: string, rpcUrl: string = RPC_URL): Promise<string> {
  const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('cardMessage', [getAddress(member), kemPubkeyHash]));
  const [bytes] = VAULT_IFACE.decodeFunctionResult('cardMessage', raw) as unknown as [string];
  return bytes;
}

/** A member's on-chain card, if the (redeployed B4) vault has one. Reverts on the deployed vault — callers must catch and report "redeploy pending". */
export async function fetchMyCard(member: string, rpcUrl: string = RPC_URL): Promise<MemberCard> {
  const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('getCard', [getAddress(member)]));
  const [kemPubkeyHash, registeredAtRaw, exists] = VAULT_IFACE.decodeFunctionResult('getCard', raw) as unknown as [string, bigint, boolean];
  return { kemPubkeyHash, registeredAt: Number(registeredAtRaw), exists, source: 'live' };
}

export interface VaultState {
  requestCount: number;
  requests: LiveRequest[];
  secrets: Record<string, LiveSecret>;
  fetchedAt: string;
  source: 'live';
}

/** nextRequestId + getRequest(i) for every request + getSecret per secret. Pure RPC, no wallet needed. */
export async function fetchVaultState(rpcUrl: string = RPC_URL): Promise<VaultState> {
  const vault = VAULT.address;
  const nextRaw = await ethCall(rpcUrl, vault, VAULT_IFACE.encodeFunctionData('nextRequestId', []));
  const [next] = VAULT_IFACE.decodeFunctionResult('nextRequestId', nextRaw) as unknown as [bigint];
  const count = Number(next);
  const requests: LiveRequest[] = [];
  const secrets: Record<string, LiveSecret> = {};
  for (let i = 0; i < count; i++) {
    const raw = await ethCall(rpcUrl, vault, VAULT_IFACE.encodeFunctionData('getRequest', [i]));
    const [secretId, requester, expiryBlock, approvalCount, resealCount, releaseBlock, statusRaw] = VAULT_IFACE.decodeFunctionResult(
      'getRequest',
      raw,
    ) as unknown as [string, string, bigint, bigint, bigint, bigint, bigint];
    const status = Number(statusRaw);
    requests.push({
      id: i,
      secretId,
      requester,
      expiryBlock: Number(expiryBlock),
      approvalCount: Number(approvalCount),
      resealCount: Number(resealCount),
      releaseBlock: Number(releaseBlock),
      status,
      statusName: REQUEST_STATUS_NAMES[status] ?? 'PENDING',
    });
    if (!secrets[secretId]) {
      const sRaw = await ethCall(rpcUrl, vault, VAULT_IFACE.encodeFunctionData('getSecret', [secretId]));
      const [members, kRaw, delayBlocksRaw, , ciphertextHash] = VAULT_IFACE.decodeFunctionResult('getSecret', sRaw) as unknown as [
        string[],
        bigint,
        bigint,
        string[],
        string,
      ];
      secrets[secretId] = { members, k: Number(kRaw), delayBlocks: Number(delayBlocksRaw), ciphertextHash };
    }
  }
  return { requestCount: count, requests, secrets, fetchedAt: new Date().toISOString(), source: 'live' };
}

export function useVaultState(pollMs = 30000) {
  const [state, setState] = useState<{ data: VaultState | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const data = await fetchVaultState();
        if (alive) setState({ data, error: null });
      } catch (e) {
        if (alive) setState((prev) => ({ data: prev.data, error: e instanceof Error ? e.message : 'Vault read failed.' }));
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

/* ------------------------------------------------------------------ */
/* My membership — is the connected address a member, and has it       */
/* approved the pending requests? All reads, no wallet call.           */
/* ------------------------------------------------------------------ */

export interface MyPendingRequest {
  id: number;
  secretId: string;
  statusName: (typeof REQUEST_STATUS_NAMES)[number];
  approvalCount: number;
  expiryBlock: number;
  releaseBlock: number;
  requestedByMe: boolean;
  hasApproved: boolean | null; // null when I am not a member of this secret
}

export interface MyMembership {
  secretId: string;
  isMember: boolean;
  memberIndex: number | null; // 0-based, as the contract counts it
  k: number;
  delayBlocks: number;
  members: string[];
  pending: MyPendingRequest[];
}

/** For each live secret: my member index (if any) and, for every pending request, whether I already approved on chain. */
export async function fetchMyMembership(address: string, vaultState: VaultState, rpcUrl: string = RPC_URL): Promise<MyMembership[]> {
  const me = getAddress(address).toLowerCase();
  const out: MyMembership[] = [];
  for (const [secretId, secret] of Object.entries(vaultState.secrets)) {
    const memberIndex = secret.members.findIndex((m) => m.toLowerCase() === me);
    const pending: MyPendingRequest[] = [];
    for (const r of vaultState.requests.filter((req) => req.secretId === secretId && req.statusName === 'PENDING')) {
      let hasApproved: boolean | null = null;
      if (memberIndex >= 0) {
        const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('hasApproved', [r.id, memberIndex]));
        [hasApproved] = VAULT_IFACE.decodeFunctionResult('hasApproved', raw) as unknown as [boolean];
      }
      pending.push({
        id: r.id,
        secretId,
        statusName: r.statusName,
        approvalCount: r.approvalCount,
        expiryBlock: r.expiryBlock,
        releaseBlock: r.releaseBlock,
        requestedByMe: r.requester.toLowerCase() === me,
        hasApproved,
      });
    }
    out.push({ secretId, isMember: memberIndex >= 0, memberIndex: memberIndex >= 0 ? memberIndex : null, k: secret.k, delayBlocks: secret.delayBlocks, members: secret.members, pending });
  }
  return out;
}
