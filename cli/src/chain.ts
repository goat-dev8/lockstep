/**
 * Diana (QoreChain testnet EVM, chain 9800) connectivity + LockstepVault ABI.
 *
 * The LockstepVault contract (LOCKSTEP_PLAN.md Phase 1) is NOT deployed yet —
 * `contracts/` is empty and no vault address exists. Until the contract
 * executor deploys it, this module runs in **prepared-calldata mode**:
 * every on-chain action is ABI-encoded exactly as the contract expects,
 * hashed, stored in the vault manifest, and reported as "prepared, not
 * broadcast". Nothing here pretends a prepared call is a real tx.
 *
 * When `vaultAddress` is set AND the caller holds a funded key, `broadcast()`
 * sends the real transaction and returns its hash.
 *
 * Live read-only checks (no funds needed): chain id 9800, block number,
 * and the PQC REST endpoints for KEM / multisig status.
 */
import { JsonRpcProvider, Wallet, Interface, keccak256, toUtf8Bytes } from 'ethers';

export const DIANA_RPC_URL = 'https://evm-testnet.qore.host';
export const DIANA_API_URL = 'https://api-testnet.qore.host';
export const DIANA_EXPLORER_TX = 'https://explore.qore.network/tx/';

/**
 * Expected LockstepVault interface — v2 (Judge B fixes applied).
 *
 * Changes vs the plan's Phase 1 draft:
 * - B-CRIT-1: `createSecret` now takes `members[]` (EVM addresses, lowercase,
 *   same order as `shareCommits[]`) so `approve(memberIdx)` can resolve the
 *   member's key. Requires members.length == shareCommits.length == n,
 *   0 < k <= n <= 16, no zero/duplicate member, fresh secretId.
 * - B-CRIT-2: `resealCommit` now takes a ML-DSA-87 `sig` over
 *   `lockstep-reseal-v1|chainId|vault|secretId|requestId|memberIdx|envelopeHash`,
 *   verified like approve/veto, first-write-wins per memberIdx.
 * - B-HIGH-1: `request` now takes `expiryBlock`; approve/veto must be
 *   refused after it. (The CLI also keeps a wall-clock `deadline` per
 *   request in its local manifest; the chain value is authoritative.)
 * - B-HIGH-3: `release` requires `resealCount >= k` (distinct signed
 *   reseals) before emitting Released.
 *
 * The contract is NOT deployed yet — if the contract executor ships a
 * different signature, this ABI and the encodings in cli.ts must change
 * together. Nothing here has been broadcast.
 */
export const VAULT_ABI = [
  'function createSecret(bytes32 secretId, address[] members, uint8 n, uint8 k, uint256 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
  'function request(bytes32 secretId, address requester, bytes32 reasonHash, uint256 expiryBlock) returns (bytes32 requestId)',
  'function approve(bytes32 requestId, uint8 memberIdx, uint256 deadline, bytes sig)',
  'function veto(bytes32 requestId, uint8 memberIdx, uint256 deadline, bytes sig)',
  'function release(bytes32 requestId)',
  'function resealCommit(bytes32 requestId, uint8 memberIdx, bytes32 envelopeHash, bytes sig)',
  'event SecretCreated(bytes32 indexed secretId, uint8 n, uint8 k, uint256 delayBlocks)',
  'event Requested(bytes32 indexed requestId, bytes32 indexed secretId, address requester)',
  'event Approved(bytes32 indexed requestId, uint8 indexed memberIdx)',
  'event Vetoed(bytes32 indexed requestId, uint8 indexed memberIdx)',
  'event Released(bytes32 indexed requestId, address requester)',
  'event ResealCommitted(bytes32 indexed requestId, uint8 indexed memberIdx, bytes32 envelopeHash)',
] as const;

export const vaultInterface = new Interface(VAULT_ABI);

export function secretIdBytes32(secretId: string): string {
  // bytes32 id = keccak256("lockstep-secret-v1|" + secretId), stable and collision-free.
  return keccak256(toUtf8Bytes(`lockstep-secret-v1|${secretId}`));
}

export function requestIdFor(secretId: string, requester: string, reasonHash: string, nonce: number): string {
  return keccak256(toUtf8Bytes(`lockstep-request-v1|${secretId}|${requester.toLowerCase()}|${reasonHash}|${nonce}`));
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
 * shared .pub.json (Judge B B-CLI-6: check the recipient's key against the
 * chain before sealing to it). Throws on mismatch / unregistered key.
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

/** Broadcast a prepared vault call. Returns the real tx hash. */
export async function broadcast(
  rpcUrl: string,
  evmPrivateKey: string,
  vaultAddress: string,
  functionName: string,
  args: unknown[],
): Promise<{ txHash: string; blockNumber: number | null }> {
  const provider = new JsonRpcProvider(rpcUrl);
  const wallet = new Wallet(evmPrivateKey, provider);
  const contract = vaultAddress; // low-level call: no ABI binding needed beyond calldata
  const data = vaultInterface.encodeFunctionData(functionName as never, args as never);
  const tx = await wallet.sendTransaction({ to: contract, data });
  const receipt = await tx.wait();
  return { txHash: tx.hash, blockNumber: receipt?.blockNumber ?? null };
}

/** Encode a vault call without broadcasting (prepared-calldata mode). */
export function encodeCall(functionName: string, args: unknown[]): string {
  return vaultInterface.encodeFunctionData(functionName as never, args as never);
}
