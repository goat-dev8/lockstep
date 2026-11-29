/**
 * Diana (QoreChain testnet EVM, chain 9800) connectivity + LockstepVault ABI.
 *
 * The ABI below is transcribed from `contracts/LockstepVault.sol` (the
 * contract is the authority; the CLI must match it byte-for-byte, selector
 * for selector). Verified against the deployed vault
 * 0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4 (deploy tx
 * 0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf,
 * block 10952769): the deployed code IS the current source (commit
 * 93c9c7b, 9,179 runtime bytes) — verified byte-for-byte by comparing
 * eth_getCode against a fresh Foundry build (keccak256
 * 0x65ada0965f9a9caee94c9c756c25bcca820ba890ead389b5cbcb6d6e7011817c).
 * The previous vault (0x207b05a5…, block 10946013, 7,950 bytes, commit
 * ad9143c) is superseded; it is no longer the deployed vault.
 * If the contract executor redeploys the current source, only the vault
 * address changes; this ABI stays valid.
 *
 * What was WRONG before this fix (every broadcast reverted):
 * - `createSecret` carried a spurious `uint8 n` parameter.
 * - `request` was declared to return `bytes32`; the contract returns the
 *   sequential `uint256 requestId`.
 * - `approve` / `veto` were declared with FOUR parameters
 *   `(bytes32 requestId, uint8 memberIdx, uint256 deadline, bytes sig)`;
 *   the contract takes THREE `(uint256 requestId, uint8 memberIdx, bytes sig)`.
 * - `release` took `bytes32`; the contract takes `uint256`.
 * - `resealCommit` took a `bytes32 requestId`; the contract takes `uint256`.
 * - Events were mis-declared (wrong names/fields: `Requested` vs
 *   `RequestOpened`, missing `creator`/`ciphertextHash`/`expiryBlock`/
 *   `approvalCount`/`releaseBlock` fields).
 * Different selectors => every broadcast reverted on chain.
 */
import { JsonRpcProvider, Wallet, Interface, Contract, keccak256, toUtf8Bytes } from 'ethers';
import type { TransactionReceipt } from 'ethers';

export const DIANA_RPC_URL = 'https://evm-testnet.qore.host';
export const DIANA_API_URL = 'https://api-testnet.qore.host';
export const DIANA_EXPLORER_TX = 'https://explore.qore.network/tx/';

/** Deployed LockstepVault on Diana (see module docblock). */
export const DEPLOYED_VAULT_ADDRESS = '0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4';
export const DEPLOYED_VAULT_TX = '0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf';
export const DEPLOYED_VAULT_BLOCK = 10952769;

/**
 * LockstepVault interface, exactly as in contracts/LockstepVault.sol:
 * - createSecret(bytes32, address[], uint8 k, uint16 delayBlocks, bytes32[], bytes32)
 *   — NO `n` parameter; n is members.length.
 * - request(bytes32, address, bytes32, uint256 expiryBlock) returns uint256.
 * - approve / veto: (uint256 requestId, uint8 memberIdx, bytes sig).
 * - resealCommit: (uint256, uint8, bytes32, bytes).
 * - release: (uint256).
 * - approveMessage / vetoMessage / resealMessage view builders (B-HIGH-2).
 * - B4: approveSignedMessage / vetoSignedMessage / resealSignedMessage /
 *   cardMessage / cardSignedMessage — the PREFIXED bytes the vault verifies
 *   (QoreX signArbitrary form). registerCard / getCard (member KEM cards).
 * - getSecret / getRequest / hasApproved / hasResealed / nextRequestId views.
 */
export const VAULT_ABI = [
  'function createSecret(bytes32 secretId, address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
  'function request(bytes32 secretId, address requester, bytes32 reasonHash, uint256 expiryBlock) returns (uint256 requestId)',
  'function approve(uint256 requestId, uint8 memberIdx, bytes sig)',
  'function veto(uint256 requestId, uint8 memberIdx, bytes sig)',
  'function resealCommit(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash, bytes sig)',
  'function release(uint256 requestId)',
  'function approveMessage(uint256 requestId) view returns (bytes)',
  'function vetoMessage(uint256 requestId) view returns (bytes)',
  'function resealMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash) view returns (bytes)',
  'function signedMessage(bytes message) view returns (bytes)',
  'function approveSignedMessage(uint256 requestId) view returns (bytes)',
  'function vetoSignedMessage(uint256 requestId) view returns (bytes)',
  'function resealSignedMessage(uint256 requestId, uint8 memberIdx, bytes32 envelopeHash) view returns (bytes)',
  'function cardMessage(address member, bytes32 kemPubkeyHash) view returns (bytes)',
  'function cardSignedMessage(address member, bytes32 kemPubkeyHash) view returns (bytes)',
  'function registerCard(address member, bytes32 kemPubkeyHash, bytes sig)',
  'function getCard(address member) view returns (bytes32 kemPubkeyHash, uint256 registeredAt, bool exists)',
  'function getSecret(bytes32 secretId) view returns (address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
  'function getRequest(uint256 requestId) view returns (bytes32 secretId, address requester, uint256 expiryBlock, uint256 approvalCount, uint256 resealCount, uint256 releaseBlock, uint8 status)',
  'function hasApproved(uint256 requestId, uint8 memberIdx) view returns (bool)',
  'function hasResealed(uint256 requestId, uint8 memberIdx) view returns (bool)',
  'function nextRequestId() view returns (uint256)',
  'event SecretCreated(bytes32 indexed secretId, address indexed creator, uint8 k, uint8 n, uint16 delayBlocks, bytes32 ciphertextHash)',
  'event RequestOpened(uint256 indexed requestId, bytes32 indexed secretId, address indexed requester, uint256 expiryBlock)',
  'event Approved(uint256 indexed requestId, uint8 indexed memberIdx, uint256 approvalCount)',
  'event DelayStarted(uint256 indexed requestId, uint256 releaseBlock)',
  'event Vetoed(uint256 indexed requestId, uint8 indexed memberIdx)',
  'event ResealCommitted(uint256 indexed requestId, uint8 indexed memberIdx, bytes32 envelopeHash)',
  'event Released(uint256 indexed requestId, address indexed requester)',
  'event CardRegistered(address indexed member, bytes32 indexed kemPubkeyHash, uint256 registeredAt)',
] as const;

export const vaultInterface = new Interface(VAULT_ABI);

/** Request status enum on chain (LockstepVault.RequestStatus). */
export const REQUEST_STATUS = ['PENDING', 'DELAY', 'RELEASED', 'VETOED'] as const;

export type OnChainRequest = {
  secretId: string;
  requester: string;
  expiryBlock: number;
  approvalCount: number;
  resealCount: number;
  releaseBlock: number;
  status: number; // 0 PENDING, 1 DELAY, 2 RELEASED, 3 VETOED
  statusName: (typeof REQUEST_STATUS)[number];
};

export function secretIdBytes32(secretId: string): string {
  // bytes32 id = keccak256("lockstep-secret-v1|" + secretId), stable and collision-free.
  return keccak256(toUtf8Bytes(`lockstep-secret-v1|${secretId}`));
}

export async function dianaStatus(rpcUrl = DIANA_RPC_URL): Promise<{
  chainId: number;
  blockNumber: number;
  rpcUrl: string;
}> {
  const provider = new JsonRpcProvider(rpcUrl);
  const [network, blockNumber] = await Promise.all([provider.getNetwork(), provider.getBlockNumber()]);
  return { chainId: Number(network.chainId), blockNumber, rpcUrl };
}

/** Read-only KEM registry check for an address (REST, no funds needed). */
export async function kemStatus(address: string, apiUrl = DIANA_API_URL): Promise<unknown> {
  const res = await fetch(`${apiUrl}/qorechain/pqc/v1/kem/${address}`);
  if (!res.ok) throw new Error(`KEM lookup failed: HTTP ${res.status}`);
  return (await res.json()) as unknown;
}

/**
 * Verify a member's published KEM key on chain matches the key in their
 * shared .pub.json (check the recipient's key against the chain before
 * sealing to it). Throws on mismatch / unregistered key.
 * Opt-in (`owner setup --verify-onchain`): fresh test members have no
 * on-chain registration yet, so the default setup path does not require it.
 */
export async function verifyMemberKemOnChain(args: {
  address: string;
  expectedMlkemPublicKey: Uint8Array;
  apiUrl?: string;
}): Promise<void> {
  const { fetchKemKey } = await import('@qorechain/qoreseal/network');
  const st = await fetchKemKey({ rest: args.apiUrl ?? DIANA_API_URL, address: args.address });
  if (!st.registered || !st.publicKey) {
    throw new Error(`KEM key NOT registered on chain for ${args.address} — member must register via CLI/QoreX first`);
  }
  const got = st.publicKey;
  if (got.length !== args.expectedMlkemPublicKey.length || !got.every((b, i) => b === args.expectedMlkemPublicKey[i])) {
    throw new Error(`KEM key mismatch for ${args.address}: .pub.json key differs from the on-chain registered key — refusing to seal`);
  }
}

// ---- on-chain reads (the vault's view functions are the source of truth) ----

export function vaultContract(rpcUrl: string, vaultAddress: string): Contract {
  return new Contract(vaultAddress, VAULT_ABI, new JsonRpcProvider(rpcUrl));
}

export async function nextRequestIdOnChain(rpcUrl: string, vaultAddress: string): Promise<number> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return Number(await c.nextRequestId());
}

export async function getRequestOnChain(rpcUrl: string, vaultAddress: string, requestId: number): Promise<OnChainRequest> {
  const c = vaultContract(rpcUrl, vaultAddress);
  const r = await c.getRequest(requestId);
  const status = Number(r.status);
  return {
    secretId: String(r.secretId),
    requester: String(r.requester),
    expiryBlock: Number(r.expiryBlock),
    approvalCount: Number(r.approvalCount),
    resealCount: Number(r.resealCount),
    releaseBlock: Number(r.releaseBlock),
    status,
    statusName: REQUEST_STATUS[status] ?? 'UNKNOWN',
  };
}

/** Fetch the EXACT message bytes the vault will verify (B-HIGH-2). */
export async function fetchApproveMessage(rpcUrl: string, vaultAddress: string, requestId: number): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.approveMessage(requestId)).slice(2), 'hex'));
}

/** B4: the PREFIXED bytes the vault verifies (what must be signed). */
export async function fetchApproveSignedMessage(rpcUrl: string, vaultAddress: string, requestId: number): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.approveSignedMessage(requestId)).slice(2), 'hex'));
}

export async function fetchVetoSignedMessage(rpcUrl: string, vaultAddress: string, requestId: number): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.vetoSignedMessage(requestId)).slice(2), 'hex'));
}

export async function fetchResealSignedMessage(
  rpcUrl: string,
  vaultAddress: string,
  requestId: number,
  memberIdx: number,
  envelopeHash: string,
): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.resealSignedMessage(requestId, memberIdx, envelopeHash)).slice(2), 'hex'));
}

export async function fetchCardMessage(rpcUrl: string, vaultAddress: string, member: string, kemPubkeyHash: string): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.cardMessage(member, kemPubkeyHash)).slice(2), 'hex'));
}

export async function fetchCardSignedMessage(
  rpcUrl: string,
  vaultAddress: string,
  member: string,
  kemPubkeyHash: string,
): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.cardSignedMessage(member, kemPubkeyHash)).slice(2), 'hex'));
}

export async function getCardOnChain(
  rpcUrl: string,
  vaultAddress: string,
  member: string,
): Promise<{ kemPubkeyHash: string; registeredAt: number; exists: boolean }> {
  const c = vaultContract(rpcUrl, vaultAddress);
  const r = await c.getCard(member);
  return { kemPubkeyHash: String(r[0]), registeredAt: Number(r[1]), exists: Boolean(r[2]) };
}

export async function fetchVetoMessage(rpcUrl: string, vaultAddress: string, requestId: number): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.vetoMessage(requestId)).slice(2), 'hex'));
}

export async function fetchResealMessage(
  rpcUrl: string,
  vaultAddress: string,
  requestId: number,
  memberIdx: number,
  envelopeHash: string,
): Promise<Uint8Array> {
  const c = vaultContract(rpcUrl, vaultAddress);
  return new Uint8Array(Buffer.from(String(await c.resealMessage(requestId, memberIdx, envelopeHash)).slice(2), 'hex'));
}

/** Parse the requestId out of a `request` receipt (RequestOpened event). */
export function requestIdFromReceipt(receipt: { logs: readonly { topics: readonly string[]; data: string }[] }): number | null {
  for (const log of receipt.logs) {
    try {
      const parsed = vaultInterface.parseLog(log as never);
      if (parsed?.name === 'RequestOpened') return Number(parsed.args[0]);
    } catch {
      // Not a vault log — skip.
    }
  }
  return null;
}

// ---- broadcasts ----

/**
 * Explicit gas limits (Diana: receipt gasUsed is floored at 50% of the
 * limit; the plan says set explicit gas, never rely on estimation alone
 * for the 4,627-byte-signature calls).
 */
export const VAULT_GAS_LIMITS = {
  createSecret: 3_000_000,
  request: 1_500_000,
  approve: 1_500_000,
  veto: 1_500_000,
  resealCommit: 1_500_000,
  release: 1_500_000,
  registerCard: 1_500_000,
} as const;

/**
 * Broadcast a vault call. Returns the real tx hash, block and receipt.
 * THROWS if the receipt status is 0 (reverted) — a reverted tx is never
 * reported as success.
 */
export async function broadcast(
  rpcUrl: string,
  evmPrivateKey: string,
  vaultAddress: string,
  functionName: string,
  args: unknown[],
): Promise<{ txHash: string; blockNumber: number | null; gasUsed: bigint; receipt: TransactionReceipt }> {
  const provider = new JsonRpcProvider(rpcUrl);
  const wallet = new Wallet(evmPrivateKey, provider);
  const data = vaultInterface.encodeFunctionData(functionName as never, args as never);
  const gasLimit = (VAULT_GAS_LIMITS as Record<string, number>)[functionName] ?? 1_500_000;
  const tx = await wallet.sendTransaction({ to: vaultAddress, data, gasLimit });
  const receipt = await tx.wait();
  if (!receipt) throw new Error(`no receipt for tx ${tx.hash}`);
  if (receipt.status === 0) {
    throw new Error(`tx ${tx.hash} REVERTED on chain (block ${receipt.blockNumber}) — ${functionName} did not execute`);
  }
  return { txHash: tx.hash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed, receipt };
}

/** Encode a vault call without broadcasting (prepared-calldata mode). */
export function encodeCall(functionName: string, args: unknown[]): string {
  return vaultInterface.encodeFunctionData(functionName as never, args as never);
}
