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
 * or send anything on chain. Approvals are ML-DSA-87 signatures checked by
 * pqcVerify on chain: they are signed with the member's ML-DSA-87 key in
 * the CLI, or through QoreX signArbitrary on this page (Pattern A, live
 * since probe A passed 29 Nov 2026) — and a relayer broadcasts them, so
 * this page itself still never sends a transaction. No classical
 * signature from this page is ever presented as an approval: an approval
 * is ML-DSA-87 on chain, or it is not an approval.
 *
 * No secrets in this file. No key is generated, stored or entered here.
 * All reads below are public eth_call / eth_chainId.
 */
import { useEffect, useState } from 'react';
import { Interface, getAddress, getBytes, hexlify } from 'ethers';
import { bech32 } from '@scure/base';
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
/* Pattern A — signArbitrary (B4, LIVE since probe A passed)           */
/*                                                                     */
/* Day-1 probe A passed live on 29 Nov 2026: QoreX opened the sheet   */
/* and returned a 4,627-byte ML-DSA-87 signature, verified three ways  */
/* including on-chain pqcVerify (see the day-1 probe report). The     */
/* installed @qorechain/qorex-types 0.1.0 still says the method is    */
/* "present but refused in current builds" — that text is stale: the   */
/* installed QoreX build signs. The gate is therefore LIVE, not       */
/* PROBE-GATED.                                                        */
/*                                                                     */
/* Two things the probe also proved, and this module enforces:         */
/*   1. The signer MUST be the connected account's bech32 address     */
/*      (qor1…), read from the native lane itself (enable + getKey).   */
/*      Passing the EVM 0x address answers "QoreX: unknown signer     */
/*      address" before any prompt — that was the L-1 failure.        */
/*   2. The returned signature is a HYBRID object, not a hex string:  */
/*      { signatureType: 'ml-dsa-87-hybrid', classical: { signature:  */
/*      <base64, 64 bytes> }, pq: { signature: <base64, 4627 bytes>   */
/*      }, signature: <base64, 64 bytes> }. The vault verifies the    */
/*      PQ half (pq.signature). The TOP-LEVEL `signature` field is    */
/*      the 64-byte classical half — that is the trap: reading it     */
/*      instead of pq.signature is what produced the T-2 "64-byte     */
/*      signature" failure. A coin-60 (MetaMask-imported) account     */
/*      CAN produce the ML-DSA-87 half: verified live 29 Nov 2026,    */
/*      its pq.signature passes on-chain pqcVerify (tampered message  */
/*      fails). The requirement is the signature itself, never the    */
/*      account's coin type — so the page never refuses a coin-60     */
/*      account, and refuses only an answer with no ML-DSA-87 half.  */
/*                                                                     */
/* Every Pattern A action below is built defensively: a refusal is a  */
/* human message, the rest of the dashboard keeps working, and no     */
/* classical signature is ever presented as an approval.              */
/* ------------------------------------------------------------------ */

export const SIGN_ARBITRARY_GATE = 'LIVE' as const;
export const SIGN_ARBITRARY_PREFIX = 'qorechain-msg-v1|qorechain-diana|';
export const SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE =
  'QoreX refused to sign: this QoreX build does not support signArbitrary yet (“QoreX: signArbitrary not yet supported”). Nothing was signed and nothing changed. Use the CLI with the member’s ML-DSA-87 key instead, or update QoreX.';
/** QoreX returned only the 64-byte classical half, with no ML-DSA-87 half for the vault to verify. */
export const SIGN_ARBITRARY_CLASSICAL_ONLY_MESSAGE =
  'QoreX returned only a 64-byte classical signature, with no ML-DSA-87 half for the vault to verify. The signature was not used. If this account has no registered ML-DSA-87 key yet, that is the likely cause — the key is registered the first time the account sends a transaction through QoreX, so send something first and try again. Otherwise sign with the CLI using the member’s ML-DSA-87 key.';

/** EVM 0x address → its qor1… bech32 form (same 20 bytes). Throws on a bad address. */
export function evmAddressToBech32(evmAddress: string): string {
  return bech32.encode('qor', bech32.toWords(getBytes(getAddress(evmAddress))));
}

/** qor1… bech32 address → its EVM 0x form (same 20 bytes). Throws on a bad prefix or length. */
export function qorBech32ToEvmAddress(bech32Address: string): string {
  const decoded = bech32.decode(bech32Address);
  if (decoded.prefix !== 'qor') {
    throw new Error(`Expected a qor1 address, got prefix ${decoded.prefix}.`);
  }
  const bytes = bech32.fromWords(decoded.words);
  if (bytes.length !== 20) {
    throw new Error(`Expected 20 address bytes, got ${bytes.length}.`);
  }
  return getAddress(hexlify(bytes));
}

/** Why a signArbitrary attempt was refused without a usable signature. */
export type SignArbitraryRefusalReason =
  | 'unavailable'
  | 'not-supported'
  | 'not-registered'
  | 'wrong-signer'
  | 'classical-only'
  | 'unexpected-shape'
  | 'wrong-length'
  | 'user-closed'
  | 'unknown';

export type SignArbitraryResult =
  | {
      status: 'signed';
      signatureHex: string;
      signatureBytes: number;
      signerBech32: string;
      signerEvm: string;
      supported: boolean;
    }
  | { status: 'refused'; message: string; reason: SignArbitraryRefusalReason; supported: boolean }
  | { status: 'unavailable'; message: string; reason: 'unavailable'; supported: boolean };

/** Thrown by normalizeQorexSignature when the wallet's answer is not a usable ML-DSA-87 signature. */
export class QorexSignatureShapeError extends Error {
  readonly reason: 'classical-only' | 'unexpected-shape' | 'wrong-length';
  readonly signatureBytes?: number;
  constructor(reason: 'classical-only' | 'unexpected-shape' | 'wrong-length', message: string, signatureBytes?: number) {
    super(message);
    this.name = 'QorexSignatureShapeError';
    this.reason = reason;
    this.signatureBytes = signatureBytes;
  }
}

/** Decode one signature value (0x hex, base64, Uint8Array or number[]) to bytes. Throws QorexSignatureShapeError on an unrecognised shape. */
function decodeSignatureBytes(raw: unknown): Uint8Array {
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (/^0x[0-9a-fA-F]+$/.test(s)) {
      const hex = s.slice(2);
      if (hex.length % 2 !== 0) throw new QorexSignatureShapeError('unexpected-shape', 'QoreX returned a signature with an odd hex length.');
      const bytes = new Uint8Array(hex.length / 2);
      for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
      return bytes;
    }
    if (/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
      let bin: string;
      try {
        bin = atob(s);
      } catch {
        throw new QorexSignatureShapeError('unexpected-shape', 'QoreX returned a signature in a shape this page does not recognise.');
      }
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return bytes;
    }
    throw new QorexSignatureShapeError('unexpected-shape', 'QoreX returned a signature in a shape this page does not recognise.');
  }
  if (raw instanceof Uint8Array) return raw;
  if (Array.isArray(raw) && raw.every((n) => typeof n === 'number')) return new Uint8Array(raw as number[]);
  throw new QorexSignatureShapeError('unexpected-shape', 'QoreX returned a signature in a shape this page does not recognise.');
}

/**
 * Extract the ML-DSA-87 signature (4,627 bytes) from whatever a QoreX build returns from signArbitrary.
 * Live shape (day-1 probe A, native coin-118 account): the hybrid object — the vault verifies `pq.signature`
 * (base64, 4,627 bytes). The top-level `signature` is the classical half (64 bytes) and must never be read
 * as the signature — that mis-read is the T-2 trap. A coin-60 account's `pq.signature` verifies on chain
 * too (proven live 29 Nov 2026), so no account type is refused; only an answer with no ML-DSA-87 half is.
 */
export function normalizeQorexSignature(value: unknown): string {
  const obj = value != null && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  const pq = obj?.pq != null && typeof obj.pq === 'object' ? (obj.pq as Record<string, unknown>).signature : undefined;
  if (pq !== undefined) {
    const bytes = decodeSignatureBytes(pq);
    if (bytes.length !== MLDSA87_SIG_LEN) {
      throw new QorexSignatureShapeError(
        'wrong-length',
        `QoreX returned a ${bytes.length}-byte ML-DSA-87 signature, expected ${MLDSA87_SIG_LEN} bytes. The signature was not used.`,
        bytes.length,
      );
    }
    return hexlify(bytes);
  }
  const raw = obj && 'signature' in obj ? obj.signature : value;
  const bytes = decodeSignatureBytes(raw);
  if (bytes.length === MLDSA87_SIG_LEN) return hexlify(bytes);
  if (bytes.length === 64) {
    throw new QorexSignatureShapeError('classical-only', SIGN_ARBITRARY_CLASSICAL_ONLY_MESSAGE, bytes.length);
  }
  throw new QorexSignatureShapeError(
    'wrong-length',
    `QoreX returned a ${bytes.length}-byte signature, expected ${MLDSA87_SIG_LEN} bytes (ML-DSA-87). The signature was not used.`,
    bytes.length,
  );
}

/**
 * Ask QoreX to sign `data` with the connected account's ML-DSA-87 key (Pattern A).
 * QoreX applies the "qorechain-msg-v1|qorechain-diana|" prefix itself;
 * the contract verifies prefix+data. A refusal is returned as data, never
 * thrown — the caller shows the human message and the page keeps working.
 *
 * The signer is resolved from the native lane itself, never from the
 * caller's EVM address: enable + getKey return the ACTIVE QoreX account's
 * qor1… address, and that is what signArbitrary is called with. If the
 * active account is not the connected account, no signature is attempted —
 * the page tells the user to switch accounts in QoreX instead.
 */
export async function requestSignArbitrary(expectedEvmAddress: string, data: Uint8Array): Promise<SignArbitraryResult> {
  const native = getQorexNative();
  if (!native) {
    return {
      status: 'unavailable',
      reason: 'unavailable',
      message: 'QoreX is not installed on this page — install it to sign with your PQ wallet.',
      supported: false,
    };
  }
  const supported = hasCapability(native, 'signArbitrary');
  // Resolve the signer from the native lane: the active account's qor1…
  // address. The EVM 0x form is NOT a valid native signer (L-1).
  let signerBech32: string;
  try {
    await native.enable(DIANA_CHAIN_ID_STR);
    const key = await native.getKey(DIANA_CHAIN_ID_STR);
    signerBech32 = key.bech32Address;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if ((err as { code?: number })?.code === 4001 || /rejected|denied|closed/i.test(message)) {
      return { status: 'refused', reason: 'user-closed', message: 'You closed the QoreX prompt without signing. Nothing changed.', supported };
    }
    if (/unsupported chain|wrong network|not on .*testnet|chain.*mismatch/i.test(message)) {
      return {
        status: 'refused',
        reason: 'unknown',
        message: 'QoreX is not on the Diana testnet, so it will not sign for this vault. Switch to the Diana testnet in QoreX itself (a site cannot switch it for you), then try again.',
        supported,
      };
    }
    return { status: 'refused', reason: 'unknown', message: `QoreX refused to sign: ${message}`, supported };
  }
  let signerEvm: string;
  try {
    signerEvm = qorBech32ToEvmAddress(signerBech32);
  } catch {
    return {
      status: 'refused',
      reason: 'unexpected-shape',
      message: `QoreX returned an account address this page cannot read (${signerBech32}). Reconnect QoreX and try again. Nothing was signed.`,
      supported,
    };
  }
  if (getAddress(signerEvm) !== getAddress(expectedEvmAddress)) {
    return {
      status: 'refused',
      reason: 'wrong-signer',
      message: `QoreX’s active account is ${signerEvm} (${signerBech32}), but this page is connected as ${expectedEvmAddress}. A card or approval must be signed by the connected account — switch to ${shortAddress(expectedEvmAddress)} in QoreX (or reconnect with the right account) and try again. Nothing was signed.`,
      supported,
    };
  }
  try {
    const res = (await (native as unknown as {
      signArbitrary: (chainId: string, signer: string, data: Uint8Array) => Promise<unknown>;
    }).signArbitrary(DIANA_CHAIN_ID_STR, signerBech32, data)) as unknown;
    const signatureHex = normalizeQorexSignature(res);
    return { status: 'signed', signatureHex, signatureBytes: MLDSA87_SIG_LEN, signerBech32, signerEvm, supported };
  } catch (err) {
    if (err instanceof QorexSignatureShapeError) {
      if (err.reason === 'classical-only') {
        return { status: 'refused', reason: 'classical-only', message: SIGN_ARBITRARY_CLASSICAL_ONLY_MESSAGE, supported };
      }
      return { status: 'refused', reason: err.reason, message: err.message, supported };
    }
    const message = err instanceof Error ? err.message : String(err);
    if (/not yet supported/i.test(message)) return { status: 'refused', reason: 'not-supported', message: SIGN_ARBITRARY_NOT_SUPPORTED_MESSAGE, supported };
    if (/KEY_NOT_REGISTERED/i.test(message)) {
      return {
        status: 'refused',
        reason: 'not-registered',
        message: 'QoreX refused: this account has no registered ML-DSA-87 key yet (KEY_NOT_REGISTERED). The key is registered the first time the account sends a transaction through QoreX — send something first, then try again.',
        supported,
      };
    }
    if (/unknown signer address/i.test(message)) {
      return {
        status: 'refused',
        reason: 'wrong-signer',
        message: `QoreX does not recognise this signer address (${signerBech32}). The page passes the connected account’s qor1… address — if you still see this, reconnect QoreX and try again. Nothing was signed.`,
        supported,
      };
    }
    if ((err as { code?: number })?.code === 4001 || /rejected|denied|closed/i.test(message)) {
      return { status: 'refused', reason: 'user-closed', message: 'You closed the QoreX prompt without signing. Nothing changed.', supported };
    }
    return { status: 'refused', reason: 'unknown', message: `QoreX refused to sign: ${message}`, supported };
  }
}

/** Plain words for why a pqcKeyStatus is not eligible to approve — mirrors the vault's _verifyMemberSignature checks. */
export function describePqcIneligibility(pqc: PqcKeyStatus): string {
  const problems: string[] = [];
  if (!pqc.registered) problems.push('no post-quantum key registered for this address on Diana yet');
  if (pqc.registered && pqc.algorithmId !== MLDSA87_ALGORITHM_ID) problems.push(`registered key uses algorithm ${pqc.algorithmId} (${pqc.algorithmName}), not ML-DSA-87`);
  if (pqc.registered && pqc.pubkeyBytes !== MLDSA87_PUBKEY_LEN) problems.push(`registered pubkey is ${pqc.pubkeyBytes} bytes, not ${MLDSA87_PUBKEY_LEN}`);
  if (pqc.registered && !pqc.possessionProven) problems.push('registered ML-DSA-87 key, possession NOT proven');
  return problems.length > 0 ? problems.join('; ') : 'key status is eligible';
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
/* The native lane is where an ML-DSA-87 signature comes from
   (signArbitrary). Per @qorechain/qorex-types 0.1.0 that method is
   declared "NOT yet supported" — the declaration is stale: day-1 probe A
   passed live on 29 Nov 2026 against the installed QoreX build, so the
   page attempts the call and reports the real outcome.             */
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
  'function hasResealed(uint256 requestId, uint8 memberIdx) view returns (bool)',
  'function approveMessage(uint256 requestId) view returns (bytes)',
  'function approveSignedMessage(uint256 requestId) view returns (bytes)',
  'function vetoMessage(uint256 requestId) view returns (bytes)',
  'function vetoSignedMessage(uint256 requestId) view returns (bytes)',
  'function resealMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash) view returns (bytes)',
  'function resealSignedMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash) view returns (bytes)',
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
  /** The three share commits, as read by getSecret. Two secrets with the
      same ciphertext hash AND the same share commits are the same payload
      re-sealed — not two distinct secrets (see duplicateSecretGroups). */
  shareCommits: string[];
}

/** A PENDING request whose expiry block has passed: the contract has no
    EXPIRED state, so it still reads PENDING on chain — but _liveRequest
    reverts RequestExpired() for any approve / veto / re-seal on it
    (block.number > expiryBlock). The dashboard must never present it as
    actionable. */
export function isRequestExpired(expiryBlock: number, block: number | null): boolean {
  return block !== null && block > expiryBlock;
}

/** Groups of secret ids that are the same payload re-sealed: identical
    ciphertext hash and identical share commits. Each group of size n holds
    n − 1 duplicate secrets. */
export function duplicateSecretGroups(secrets: Record<string, LiveSecret>): string[][] {
  const byPayload = new Map<string, string[]>();
  for (const [id, s] of Object.entries(secrets)) {
    const key = `${s.ciphertextHash}|${s.shareCommits.join(',')}`;
    const group = byPayload.get(key) ?? [];
    group.push(id);
    byPayload.set(key, group);
  }
  return [...byPayload.values()].filter((g) => g.length > 1);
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

/** The exact data bytes QoreX would sign for a veto (vault's vetoMessage view). A veto only counts while the request is in DELAY. */
export async function fetchVetoMessageData(requestId: number, rpcUrl: string = RPC_URL): Promise<string> {
  const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('vetoMessage', [requestId]));
  const [bytes] = VAULT_IFACE.decodeFunctionResult('vetoMessage', raw) as unknown as [string];
  return bytes;
}

/** The exact data bytes QoreX would sign for a re-seal (vault's resealMessage view). Only an approver of this request may reseal, and only once. */
export async function fetchResealMessageData(requestId: number, memberIdx: number, envelopeHash: string, rpcUrl: string = RPC_URL): Promise<string> {
  const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('resealMessage', [requestId, memberIdx, envelopeHash]));
  const [bytes] = VAULT_IFACE.decodeFunctionResult('resealMessage', raw) as unknown as [string];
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
      const [members, kRaw, delayBlocksRaw, shareCommits, ciphertextHash] = VAULT_IFACE.decodeFunctionResult('getSecret', sRaw) as unknown as [
        string[],
        bigint,
        bigint,
        string[],
        string,
      ];
      secrets[secretId] = { members, k: Number(kRaw), delayBlocks: Number(delayBlocksRaw), shareCommits, ciphertextHash };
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
  hasResealed?: boolean | null; // only read for requests in DELAY
  /** True when the live block at read time is past expiryBlock: the vault
      still reports PENDING (no EXPIRED state) but refuses any action on
      it with RequestExpired(). Null when no live block was supplied. */
  expired: boolean | null;
}

export interface MyMembership {
  secretId: string;
  isMember: boolean;
  memberIndex: number | null; // 0-based, as the contract counts it
  k: number;
  delayBlocks: number;
  members: string[];
  pending: MyPendingRequest[];
  /** Requests in DELAY for this secret — the veto / re-seal window. A veto
      only counts here; approvals only count in `pending`. */
  inDelay: MyPendingRequest[];
}

/** For each live secret: my member index (if any) and, for every pending request, whether I already approved on chain.
    blockNumber is the live Diana height at read time (null when unknown);
    it is only used to flag requests that are already expired. */
export async function fetchMyMembership(address: string, vaultState: VaultState, rpcUrl: string = RPC_URL, blockNumber: number | null = null): Promise<MyMembership[]> {
  const me = getAddress(address).toLowerCase();
  const out: MyMembership[] = [];
  for (const [secretId, secret] of Object.entries(vaultState.secrets)) {
    const memberIndex = secret.members.findIndex((m) => m.toLowerCase() === me);
    const pending: MyPendingRequest[] = [];
    const inDelay: MyPendingRequest[] = [];
    for (const r of vaultState.requests.filter((req) => req.secretId === secretId && (req.statusName === 'PENDING' || req.statusName === 'DELAY'))) {
      let hasApproved: boolean | null = null;
      let hasResealed: boolean | null = null;
      if (memberIndex >= 0) {
        const raw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('hasApproved', [r.id, memberIndex]));
        [hasApproved] = VAULT_IFACE.decodeFunctionResult('hasApproved', raw) as unknown as [boolean];
        if (r.statusName === 'DELAY') {
          const rRaw = await ethCall(rpcUrl, VAULT.address, VAULT_IFACE.encodeFunctionData('hasResealed', [r.id, memberIndex]));
          [hasResealed] = VAULT_IFACE.decodeFunctionResult('hasResealed', rRaw) as unknown as [boolean];
        }
      }
      const entry: MyPendingRequest = {
        id: r.id,
        secretId,
        statusName: r.statusName,
        approvalCount: r.approvalCount,
        expiryBlock: r.expiryBlock,
        releaseBlock: r.releaseBlock,
        requestedByMe: r.requester.toLowerCase() === me,
        hasApproved,
        hasResealed,
        expired: blockNumber === null ? null : isRequestExpired(r.expiryBlock, blockNumber),
      };
      if (r.statusName === 'PENDING') pending.push(entry);
      else inDelay.push(entry);
    }
    out.push({ secretId, isMember: memberIndex >= 0, memberIndex: memberIndex >= 0 ? memberIndex : null, k: secret.k, delayBlocks: secret.delayBlocks, members: secret.members, pending, inDelay });
  }
  return out;
}
