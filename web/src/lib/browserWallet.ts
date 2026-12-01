/**
 * Pattern C — "this browser" wallet (B4).
 *
 * A teammate without QoreX can still join: the page generates a fresh
 * identity (BIP-39 mnemonic → unified account: EVM key + ML-DSA-87 key,
 * plus a page-made ML-KEM-1024 seal keypair), registers the ML-DSA-87 key
 * WITH proof of possession from the page itself (the same SDK calls the
 * CLI probe scripts use, run in the browser), opens an EVM window, and
 * then approves on chain with its own ML-DSA-87 signature.
 *
 * Nothing here touches a server: the mnemonic lives in memory until the
 * member exports it as an encrypted key file (see keyfile.ts). The page
 * never asks for an existing mnemonic and never uploads one.
 *
 * PROVEN LIVE 29 Nov 2026: the Pattern C Playwright end-to-end passed on
 * Diana with a fresh browser identity (tests/pattern-c.spec.ts) — the page
 * generated the identity, registered its ML-DSA-87 key with PoP, registered
 * its KEM card and approved request 0 on the throwaway B4 vault
 * 0xb861803a1fe257ac49d03afce64cd99522a06cc5 (same 9,179-byte source as the
 * production vault, byte-identical). The fallback is the Node half of the
 * same flow (probes/npm/pattern-c-live.mjs), which runs the same SDK calls
 * from Node with the exported key file.
 */
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { Interface, JsonRpcProvider, Wallet, getAddress, getBytes, hexlify } from 'ethers';
import { StargateClient } from '@cosmjs/stargate';
import {
  createClient,
  deriveUnifiedAccount,
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  signProofOfPossession,
  openEvmWindowMsg,
  fetchPqcStatus,
  fetchEvmWindow,
} from '@qorechain/sdk';
import type { SealKeyPair } from '@qorechain/qoreseal';
import { deriveSealKeys } from '@qorechain/qoreseal';
import { RPC_URL, postRpc } from './live';

export const PATTERN_C_GATE = 'LIVE' as const;
/* Same-origin proxies (vite.config.ts + vercel.json): the QoreChain
   endpoints send no CORS headers, so a page that fetches them directly
   gets "Failed to fetch" in the browser. The EVM reads/writes go through
   /qore-evm, the Cosmos REST reads through /qore-rest, the Tendermint
   RPC through /qore-rpc. DIRECT_RPC_URL stays as the fallback for
   non-browser callers. */
export const DIANA_REST_URL = '/qore-rest';
export const DIANA_COSMOS_RPC_URL = '/qore-rpc';
/* The Tendermint transport (StargateClient.connect) needs an ABSOLUTE URL:
   CosmJS rejects the same-origin '/qore-rpc' proxy path with "Base URL is
   missing a protocol. Expected 'ws://' or 'wss://'." — so in-page key
   registration and window-opening were dead on the live site until this
   direct URL (the same one the Node probes use). The direct host accepts
   browser WebSocket connections — verified live 1 Dec 2026 (wss://
   rpc-testnet.qore.host/websocket answers status, network qorechain-diana).
   The REST reads above stay on the same-origin proxy (CORS). */
export const DIANA_COSMOS_RPC_DIRECT = 'https://rpc-testnet.qore.host';
export const DIANA_CHAIN_ID_STR = 'qorechain-diana';
const REGISTER_FEE = { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' };
const WINDOW_BLOCKS = 7200;

export interface BrowserIdentity {
  mnemonic: string;
  cosmos: string;
  evmAddress: string;
  evmPrivateKey: string; // 0x hex — memory only, never logged
  mlDsaPublicKey: Uint8Array;
  mlDsaSecretKey: Uint8Array;
  seal: SealKeyPair;
}

export async function generateBrowserIdentity(): Promise<BrowserIdentity> {
  const mnemonic = generateMnemonic(wordlist, 256);
  return identityFromMnemonic(mnemonic);
}

export async function identityFromMnemonic(mnemonic: string): Promise<BrowserIdentity> {
  const acc = await deriveUnifiedAccount(mnemonic);
  const pqc = (acc as unknown as { pqc: { publicKey: Uint8Array; secretKey: Uint8Array } }).pqc;
  if (!pqc || pqc.publicKey.length !== 2592 || pqc.secretKey.length !== 4896) {
    throw new Error('Derived ML-DSA-87 key has the wrong length — refusing to build the identity.');
  }
  return {
    mnemonic,
    cosmos: acc.cosmos,
    evmAddress: getAddress(acc.evm),
    evmPrivateKey: acc.privateKey as string,
    mlDsaPublicKey: pqc.publicKey,
    mlDsaSecretKey: pqc.secretKey,
    // The seal keys derive from the same mnemonic (qoreseal spec §4), so
    // the encrypted key file needs to store only the mnemonic.
    seal: deriveSealKeys({ mnemonic }),
  };
}

export function identityPublicSummary(id: BrowserIdentity): { cosmos: string; evmAddress: string; mlDsaPublicKeyBytes: number; kemPublicKeyBytes: number } {
  return {
    cosmos: id.cosmos,
    evmAddress: id.evmAddress,
    mlDsaPublicKeyBytes: id.mlDsaPublicKey.length,
    kemPublicKeyBytes: id.seal.mlkemPublicKey.length,
  };
}

const VAULT_IFACE = new Interface([
  'function approveSignedMessage(uint256 requestId) view returns (bytes)',
  'function cardSignedMessage(address member, bytes32 kemPubkeyHash) view returns (bytes)',
  'function approve(uint256 requestId, uint8 memberIdx, bytes sig)',
  'function veto(uint256 requestId, uint8 memberIdx, bytes sig)',
  'function resealCommit(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash, bytes sig)',
  'function registerCard(address member, bytes32 kemPubkeyHash, bytes sig)',
  'function createSecret(bytes32 secretId, address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
  'function request(bytes32 secretId, address requester, bytes32 reasonHash, uint256 expiryBlock) returns (uint256)',
  'function release(uint256 requestId)',
]);

/**
 * Broadcast a vault call from the CONNECTED wallet — the in-browser
 * replacement for the old `node relay-vault.mjs …` step, which read the
 * deployer's seed from disk and no stranger could run. The vault's
 * approve / veto / resealCommit / registerCard calls are permissionless
 * broadcasts: the signature is the member's own ML-DSA-87 signature
 * (verified by pqcVerify + proof of possession on chain), so the
 * broadcaster can be anyone — it only pays the gas. The same holds for
 * createSecret / request / release, which need no PQ signature at all.
 *
 * Gas, read live 29 Nov–1 Dec 2026 (receipts on the deployed vault):
 * approve / veto / reseal / request / release receipts show 750,000 gas
 * used against a 1,500,000 limit, createSecret 1,500,000 against
 * 3,000,000 — every receipt is exactly 50% of its limit, so the chain
 * bills a 50% floor of the limit. 750,000 is that floor, not a measured
 * execution cost. At ~112.5 gwei the floor is about 0.084 QOR per
 * approve. The limit sent here (1,500,000) matches the CLI relayer.
 */
export const VAULT_TX_GAS_LIMIT = 1_500_000;
export const VAULT_TX_GAS_USED_APPROVE = 750_000;

export type VaultTxKind = 'approve' | 'veto' | 'resealCommit' | 'registerCard' | 'createSecret' | 'request' | 'release';

/** Encode one vault call (same calldata the CLI relayer sends). */
export function encodeVaultCall(kind: VaultTxKind, args: unknown[]): string {
  return VAULT_IFACE.encodeFunctionData(kind, args as never);
}

/** Random 32-byte hash (demo placeholder for a share commit / ciphertext hash). */
export function randomBytes32(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return hexlify(b);
}

export interface InjectedVaultWallet {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

/** Wait for a tx receipt through the same-origin EVM proxy (polls eth_getTransactionReceipt). */
export async function waitForVaultReceipt(txHash: string, timeoutMs = 120_000): Promise<{ status: number; blockNumber: number | null }> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const res = await postRpc({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [txHash] });
    if (res.ok) {
      const json = await res.json();
      const receipt = json.result as { status?: string; blockNumber?: string } | null;
      if (receipt) {
        if (receipt.status === '0x0') throw new Error(`Transaction ${txHash} reverted on chain`);
        return { status: parseInt(receipt.status ?? '0x1', 16), blockNumber: receipt.blockNumber ? parseInt(receipt.blockNumber, 16) : null };
      }
    }
    if (Date.now() > deadline) throw new Error(`No receipt for ${txHash} after ${Math.round(timeoutMs / 1000)}s — check the explorer.`);
    await new Promise((r) => setTimeout(r, 3000));
  }
}

/**
 * Send one vault transaction from the connected wallet (MetaMask, or QoreX
 * on an EVM-capable account). The wallet pays the gas; no key is ever typed
 * into the page. Returns the tx hash + receipt block once mined.
 */
export async function sendVaultTx(
  provider: InjectedVaultWallet,
  from: string,
  vaultAddress: string,
  data: string,
): Promise<{ txHash: string; blockNumber: number | null }> {
  const txHash = (await provider.request({
    method: 'eth_sendTransaction',
    params: [{ from, to: vaultAddress, data, gas: `0x${VAULT_TX_GAS_LIMIT.toString(16)}` }],
  })) as string;
  if (typeof txHash !== 'string' || !txHash.startsWith('0x')) throw new Error('The wallet did not return a transaction hash.');
  const receipt = await waitForVaultReceipt(txHash);
  return { txHash, blockNumber: receipt.blockNumber };
}

/** Create a secret from the connected wallet (plain EVM tx, no PQ signature). */
export async function createSecretViaWallet(
  provider: InjectedVaultWallet,
  from: string,
  vaultAddress: string,
  input: { secretId: string; members: string[]; k: number; delayBlocks: number; shareCommits: string[]; ciphertextHash: string },
): Promise<{ txHash: string; blockNumber: number | null }> {
  const data = encodeVaultCall('createSecret', [input.secretId, input.members, input.k, input.delayBlocks, input.shareCommits, input.ciphertextHash]);
  return sendVaultTx(provider, from, vaultAddress, data);
}

/** Open a request from the connected wallet (plain EVM tx, no PQ signature). */
export async function openRequestViaWallet(
  provider: InjectedVaultWallet,
  from: string,
  vaultAddress: string,
  input: { secretId: string; requester: string; reasonHash: string; expiryBlock: number },
): Promise<{ txHash: string; blockNumber: number | null }> {
  const data = encodeVaultCall('request', [input.secretId, input.requester, input.reasonHash, input.expiryBlock]);
  return sendVaultTx(provider, from, vaultAddress, data);
}

/** Release a request from the connected wallet (permissionless once the delay passed and k reseals are in). */
export async function releaseViaWallet(
  provider: InjectedVaultWallet,
  from: string,
  vaultAddress: string,
  requestId: number,
): Promise<{ txHash: string; blockNumber: number | null }> {
  return sendVaultTx(provider, from, vaultAddress, encodeVaultCall('release', [requestId]));
}

async function ethCall(to: string, data: string): Promise<string> {
  // Same-origin proxy first (/qore-evm), direct node as fallback — see live.ts postRpc.
  const res = await postRpc({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] });
  if (!res.ok) throw new Error(`Diana EVM read failed: HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`Diana EVM read failed: ${json.error.message ?? 'unknown RPC error'}`);
  return json.result as string;
}

/** Absolute same-origin EVM URL for ethers (it rejects relative URLs). */
function pageEvmRpcUrl(): string {
  return `${window.location.origin}${RPC_URL}`;
}

async function cosmosBroadcast(identity: BrowserIdentity, messages: unknown[]): Promise<unknown> {
  const client = createClient({
    network: 'testnet',
    endpoints: { rest: DIANA_REST_URL, rpc: DIANA_COSMOS_RPC_URL, evmRpc: RPC_URL },
  });
  const transport = await StargateClient.connect(DIANA_COSMOS_RPC_DIRECT);
  try {
    const account = await deriveUnifiedAccount(identity.mnemonic);
    const signer = new EthNativeSigner(account, { rest: DIANA_REST_URL });
    const base = (await client.rest.get(`/cosmos/auth/v1beta1/accounts/${identity.cosmos}`)) as {
      account: { account_number: string; sequence: string };
    };
    return await signer.signAndBroadcast(transport, {
      chainId: DIANA_CHAIN_ID_STR,
      accountNumber: BigInt(base.account.account_number),
      sequence: BigInt(base.account.sequence),
      // The SDK's EncodeObject[]; our messages come from its own builders.
      messages: messages as unknown as readonly never[],
      fee: REGISTER_FEE,
    });
  } finally {
    try {
      transport.disconnect();
    } catch {
      /* ignore */
    }
  }
}

/** Register this identity's ML-DSA-87 key with proof of possession. The account must already be funded (faucet) or the chain answers "account does not exist". */
export async function registerBrowserIdentity(identity: BrowserIdentity): Promise<{ tx: unknown; pqcStatus: unknown }> {
  const pqcKeypair = { publicKey: identity.mlDsaPublicKey, secretKey: identity.mlDsaSecretKey };
  const pop = signProofOfPossession({ chainId: DIANA_CHAIN_ID_STR, account: identity.cosmos, keypair: pqcKeypair });
  const msg = buildRegisterPqcKeyMsg(identity.cosmos, { pqcKeypair, proofOfPossession: pop });
  const tx = await cosmosBroadcast(identity, [msg]);
  const pqcStatus = await fetchPqcStatus({ rest: DIANA_REST_URL, address: identity.cosmos }).catch((e: unknown) => ({
    error: e instanceof Error ? e.message : String(e),
  }));
  return { tx, pqcStatus };
}

/** Open the EVM window this identity needs before any EVM tx (approve / registerCard). */
export async function openBrowserIdentityWindow(identity: BrowserIdentity): Promise<{ tx: unknown; window: unknown }> {
  const msg = openEvmWindowMsg({ sender: identity.cosmos, blocks: WINDOW_BLOCKS, maxTxs: 50, maxValue: '1000000000000' });
  const tx = await cosmosBroadcast(identity, [msg]);
  const window = await fetchEvmWindow({ rest: DIANA_REST_URL, address: identity.cosmos }).catch((e: unknown) => ({
    error: e instanceof Error ? e.message : String(e),
  }));
  return { tx, window };
}

export async function readPqcStatus(identity: BrowserIdentity): Promise<unknown> {
  return fetchPqcStatus({ rest: DIANA_REST_URL, address: identity.cosmos });
}

/** Approve a vault request with this identity's own ML-DSA-87 key (signs the vault's *SignedMessage bytes, broadcasts the EVM tx). */
export async function approveWithBrowserIdentity(
  identity: BrowserIdentity,
  vaultAddress: string,
  requestId: number,
  memberIdx: number,
): Promise<{ txHash: string; blockNumber: number | null }> {
  const { mldsa87 } = await import('@qorechain/pqc');
  const raw = await ethCall(vaultAddress, VAULT_IFACE.encodeFunctionData('approveSignedMessage', [requestId]));
  const [message] = VAULT_IFACE.decodeFunctionResult('approveSignedMessage', raw) as unknown as [string];
  const sig = mldsa87.sign(identity.mlDsaSecretKey, getBytes(message));
  if (sig.length !== 4627) throw new Error(`unexpected ML-DSA-87 signature length ${sig.length}`);
  const provider = new JsonRpcProvider(pageEvmRpcUrl());
  const wallet = new Wallet(identity.evmPrivateKey, provider);
  const data = VAULT_IFACE.encodeFunctionData('approve', [requestId, memberIdx, hexlify(sig)]);
  const tx = await wallet.sendTransaction({ to: vaultAddress, data, gasLimit: 1_500_000 });
  const receipt = await tx.wait();
  if (!receipt || receipt.status === 0) throw new Error(`approve tx ${tx.hash} reverted on chain`);
  return { txHash: tx.hash, blockNumber: receipt.blockNumber };
}

/** Register this identity's KEM card on chain (same ML-DSA signature, relayer-free: the identity broadcasts its own EVM tx). */
export async function registerCardWithBrowserIdentity(
  identity: BrowserIdentity,
  vaultAddress: string,
  kemPubkeyHash: string,
): Promise<{ txHash: string; blockNumber: number | null }> {
  const { mldsa87 } = await import('@qorechain/pqc');
  const { keccak256 } = await import('ethers');
  const hash = kemPubkeyHash.startsWith('0x') ? kemPubkeyHash : keccak256(identity.seal.mlkemPublicKey);
  const raw = await ethCall(vaultAddress, VAULT_IFACE.encodeFunctionData('cardSignedMessage', [identity.evmAddress, hash]));
  const [message] = VAULT_IFACE.decodeFunctionResult('cardSignedMessage', raw) as unknown as [string];
  const sig = mldsa87.sign(identity.mlDsaSecretKey, getBytes(message));
  const provider = new JsonRpcProvider(pageEvmRpcUrl());
  const wallet = new Wallet(identity.evmPrivateKey, provider);
  const data = VAULT_IFACE.encodeFunctionData('registerCard', [identity.evmAddress, hash, hexlify(sig)]);
  const tx = await wallet.sendTransaction({ to: vaultAddress, data, gasLimit: 1_500_000 });
  const receipt = await tx.wait();
  if (!receipt || receipt.status === 0) throw new Error(`registerCard tx ${tx.hash} reverted on chain`);
  return { txHash: tx.hash, blockNumber: receipt.blockNumber };
}
