/**
 * Vault + request state.
 *
 * Stored under `<stateDir>/vaults/<secretId>.json` (mode 0600 — it holds
 * sealed envelopes, which are encrypted, plus hashes; no plaintext secret
 * ever lands here). This is the off-chain mirror of the on-chain vault:
 * the same fields are committed on chain (see chain.ts) and this file
 * becomes a cache of chain events.
 *
 * Request lifecycle (local names mirror the contract enum):
 *   REQUESTED (contract PENDING) -> APPROVED (contract DELAY, k approvals,
 *   veto window open until releaseBlock) -> RELEASED | VETOED (terminal
 *   for THIS request only; the secret stays usable, a new request may open).
 * A member cannot approve twice; a veto is only possible in DELAY.
 *
 * requestId is the contract's SEQUENTIAL uint256 id (0, 1, 2, ...),
 * returned by `request()` — NOT a hash. expiryBlock is a BLOCK NUMBER,
 * not a Unix timestamp (the old manifest stored a wall-clock `deadline`
 * the contract never sees).
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import type { EncryptedPayload } from './crypto.js';

export interface VaultMember {
  name: string;
  index: number;
  evmAddress: string;
  pqPublicKey: string; // base64
  mlkemPublicKey: string; // base64
  x25519PublicKey: string; // base64
  shareCommit: string; // keccak256(envelope bytes), 0x hex
  envelope: string; // qoreseal: text envelope of this member's Shamir share
}

export interface ApprovalRecord {
  member: string;
  memberIndex: number;
  signature: string; // base64 ML-DSA-87, 4,627 bytes
  message: string; // the exact signed text (must equal the vault's approveMessage)
  txHash?: string; // set when broadcast on Diana
  calldata?: string; // prepared approve() calldata when not yet broadcast
}

export interface ResealRecord {
  member: string;
  memberIndex: number;
  envelope: string; // qoreseal: envelope of the share, sealed to the requester
  envelopeHash: string; // keccak256(envelope bytes), 0x hex
  signature: string; // base64 ML-DSA-87 over lockstep-reseal-v1|...|envelopeHash (Judge B B-CRIT-2)
  signatureMessage: string; // the exact signed text
  txHash?: string;
  calldata?: string;
}

export type RequestStatus = 'REQUESTED' | 'APPROVED' | 'RELEASED' | 'VETOED' | 'EXPIRED';

export interface VaultRequest {
  requestId: number; // contract sequential uint256 id (0, 1, 2, ...)
  secretId: string;
  requester: string; // EVM address (lowercase)
  requesterName?: string;
  requesterMlkemPublicKey?: string; // base64, 1,568 bytes — reseal target
  requesterX25519PublicKey?: string; // base64, 32 bytes — reseal target
  reasonHash: string; // keccak256(reason text)
  expiryBlock: number; // block number; approvals/veto/reseal/release all revert after it
  delayBlocks: number;
  status: RequestStatus;
  approvals: ApprovalRecord[];
  veto?: { member: string; memberIndex: number; signature: string; message: string; txHash?: string };
  reseals: ResealRecord[];
  requestTxHash?: string;
  createdAtBlock?: number;
  approvedAtBlock?: number;
  releaseBlock?: number; // set from the chain (DelayStarted / getRequest)
  releasedAtBlock?: number;
  releaseTxHash?: string;
}

export interface VaultManifest {
  version: 1;
  secretId: string;
  k: number;
  n: number;
  delayBlocks: number;
  vaultAddress: string | null; // LockstepVault on Diana; null until deployed
  ciphertextHash: string; // keccak256(ciphertext bytes), 0x hex
  payload: EncryptedPayload; // AES-256-GCM ciphertext (encrypted; safe to store)
  members: VaultMember[];
  requests: VaultRequest[];
  createSecretTxHash?: string;
  createSecretCalldata?: string;
  createdAt: string; // ISO timestamp
}

export function stateDirDefault(): string {
  const home = process.env.HOME ?? process.env.USERPROFILE ?? '.';
  return join(home, '.lockstep');
}

export function vaultsDir(stateDir: string): string {
  return join(stateDir, 'vaults');
}

function vaultPath(stateDir: string, secretId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(secretId)) {
    throw new Error(`invalid secret id ${JSON.stringify(secretId)}`);
  }
  return join(vaultsDir(stateDir), `${secretId}.json`);
}

export function saveVault(stateDir: string, vault: VaultManifest): void {
  mkdirSync(vaultsDir(stateDir), { recursive: true, mode: 0o700 });
  const p = vaultPath(stateDir, vault.secretId);
  writeFileSync(p, JSON.stringify(vault, null, 2) + '\n', { mode: 0o600 });
  chmodSync(p, 0o600);
}

export function loadVault(stateDir: string, secretId: string): VaultManifest {
  const p = vaultPath(stateDir, secretId);
  if (!existsSync(p)) throw new Error(`no vault for secret ${secretId} at ${p} — run 'owner setup' first`);
  return JSON.parse(readFileSync(p, 'utf8')) as VaultManifest;
}

export function listVaults(stateDir: string): string[] {
  const d = vaultsDir(stateDir);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
}

/** All requests across all vaults that are still awaiting approvals. */
export function pendingRequests(stateDir: string): { vault: VaultManifest; request: VaultRequest }[] {
  const out: { vault: VaultManifest; request: VaultRequest }[] = [];
  for (const id of listVaults(stateDir)) {
    const vault = loadVault(stateDir, id);
    for (const r of vault.requests) {
      if (r.status === 'REQUESTED' || r.status === 'APPROVED') out.push({ vault, request: r });
    }
  }
  return out;
}
