/**
 * Domain-separated approval / veto / reseal messages.
 *
 * Canonical encoding — the SINGLE source of truth is the vault itself
 * (`LockstepVault.approveMessage / vetoMessage / resealMessage`, B-HIGH-2):
 *
 *   approve: `lockstep-approve-v1|<EVM chainId decimal>|<vault 40-char lowercase hex, no 0x>|<secretId 64-char lowercase hex>|<requestId decimal>|<requester 40-char lowercase hex, no 0x>|<expiryBlock decimal>`
 *   veto:    same fields with prefix `lockstep-veto-v1`
 *   reseal:  `lockstep-reseal-v1|<chainId>|<vault>|<secretId>|<requestId>|<memberIdx decimal>|<envelopeHash 64-char lowercase hex>`
 *
 * Fields are joined by a single ASCII "|" (0x7c), no trailing separator.
 * `chainId` is the EVM chain id (9800 on Diana), NOT the Cosmos chain id
 * string. `requestId` is the contract's SEQUENTIAL uint256 id (0, 1, 2, ...),
 * NOT a hash. `expiryBlock` is a BLOCK NUMBER, not a Unix timestamp —
 * the old CLI signed a wall-clock `deadline`, which the contract never
 * sees; those signatures could never verify on chain.
 *
 * When a vault address is known the CLI fetches the message bytes from the
 * vault's own view functions and cross-checks them against these builders
 * (see chain.ts `fetch*Message`); a mismatch aborts before signing.
 *
 * B4 (Part B, 29 Nov 2026): what the vault verifies — and what must be
 * signed — is the QoreX signArbitrary form: the prefix
 * "qorechain-msg-v1|qorechain-diana|" + the data below. QoreX applies the
 * prefix itself when a page hands it the data; the CLI applies it with
 * `withSignArbitraryPrefix` and cross-checks against the vault's
 * `*SignedMessage` views. Signing the raw data no longer verifies on a
 * B4 vault (the deployed vault still verifies raw data until redeploy).
 */
import { toUtf8Bytes } from 'ethers';
import { DIANA_CHAIN_ID } from './crypto.js';

/** The prefix QoreX signArbitrary applies (ADR-36-style, chain-bound). */
export const SIGN_ARBITRARY_PREFIX = 'qorechain-msg-v1|qorechain-diana|';

/** The exact bytes the vault verifies: prefix + data. */
export function withSignArbitraryPrefix(data: Uint8Array): Uint8Array {
  return toUtf8Bytes(SIGN_ARBITRARY_PREFIX + Buffer.from(data).toString('utf8'));
}

/** Strip a 0x prefix and lowercase. Throws on non-hex input. */
export function bareHex(value: string, expectedChars: number, field: string): string {
  const bare = value.startsWith('0x') || value.startsWith('0X') ? value.slice(2) : value;
  const lower = bare.toLowerCase();
  if (lower.length !== expectedChars || !/^[0-9a-f]+$/.test(lower)) {
    throw new Error(
      `${field} must be ${expectedChars} lowercase hex chars (0x prefix allowed), got ${JSON.stringify(value)}`,
    );
  }
  return lower;
}

export function bareAddress(value: string): string {
  return bareHex(value, 40, 'address');
}

export function bareBytes32(value: string): string {
  return bareHex(value, 64, 'bytes32');
}

export function approveMessage(args: {
  vault: string;
  secretId: string;
  requestId: number | bigint;
  requester: string;
  expiryBlock: number | bigint;
}): Uint8Array {
  const s = [
    'lockstep-approve-v1',
    String(DIANA_CHAIN_ID),
    bareAddress(args.vault),
    bareBytes32(args.secretId),
    BigInt(args.requestId).toString(10),
    bareAddress(args.requester),
    BigInt(args.expiryBlock).toString(10),
  ].join('|');
  return toUtf8Bytes(s);
}

export function vetoMessage(args: {
  vault: string;
  secretId: string;
  requestId: number | bigint;
  requester: string;
  expiryBlock: number | bigint;
}): Uint8Array {
  const s = [
    'lockstep-veto-v1',
    String(DIANA_CHAIN_ID),
    bareAddress(args.vault),
    bareBytes32(args.secretId),
    BigInt(args.requestId).toString(10),
    bareAddress(args.requester),
    BigInt(args.expiryBlock).toString(10),
  ].join('|');
  return toUtf8Bytes(s);
}

/**
 * Reseal-commit message: `lockstep-reseal-v1|chainId|vault|secretId|requestId|memberIdx|envelopeHash`
 * (resealCommit is ML-DSA-signed, B-CRIT-2).
 */
export function resealMessage(args: {
  vault: string;
  secretId: string;
  requestId: number | bigint;
  memberIdx: number;
  envelopeHash: string;
}): Uint8Array {
  const s = [
    'lockstep-reseal-v1',
    String(DIANA_CHAIN_ID),
    bareAddress(args.vault),
    bareBytes32(args.secretId),
    BigInt(args.requestId).toString(10),
    String(args.memberIdx),
    bareBytes32(args.envelopeHash),
  ].join('|');
  return toUtf8Bytes(s);
}

/**
 * Member-card message (B4): `lockstep-card-v1|chainId|vault|member|kemPubkeyHash`
 * — binds a page-made ML-KEM-1024 public key (by its keccak256 hash) to the
 * member's PQ identity. Signed over the prefixed bytes (see above).
 */
export function cardMessage(args: { vault: string; member: string; kemPubkeyHash: string }): Uint8Array {
  const s = [
    'lockstep-card-v1',
    String(DIANA_CHAIN_ID),
    bareAddress(args.vault),
    bareAddress(args.member),
    bareBytes32(args.kemPubkeyHash),
  ].join('|');
  return toUtf8Bytes(s);
}

/** Human-readable form of a signed message (for logs / review-before-sign). */
export function messageText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8');
}
