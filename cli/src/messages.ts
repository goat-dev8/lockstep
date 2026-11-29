/**
 * Domain-separated approval / veto messages (LOCKSTEP_PLAN.md §2 step 4).
 * Exact format: `lockstep-approve-v1|chainId|vault|secretId|requestId|requester|deadline`
 * Veto: same with `lockstep-veto-v1`. All fields are part of the signed bytes,
 * so a signature cannot be replayed across vaults, secrets, requests or deadlines.
 */
import { toUtf8Bytes } from 'ethers';
import { DIANA_CHAIN_ID } from './crypto.js';

export function approveMessage(args: {
  vault: string;
  secretId: string;
  requestId: string;
  requester: string;
  deadline: number;
}): Uint8Array {
  const s = [
    'lockstep-approve-v1',
    String(DIANA_CHAIN_ID),
    args.vault.toLowerCase(),
    args.secretId,
    args.requestId,
    args.requester.toLowerCase(),
    String(args.deadline),
  ].join('|');
  return toUtf8Bytes(s);
}

export function vetoMessage(args: {
  vault: string;
  secretId: string;
  requestId: string;
  requester: string;
  deadline: number;
}): Uint8Array {
  const s = [
    'lockstep-veto-v1',
    String(DIANA_CHAIN_ID),
    args.vault.toLowerCase(),
    args.secretId,
    args.requestId,
    args.requester.toLowerCase(),
    String(args.deadline),
  ].join('|');
  return toUtf8Bytes(s);
}

/** Human-readable form of a signed message (for logs / review-before-sign). */
export function messageText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8');
}

/**
 * Reseal-commit message (Judge B B-CRIT-2 fix): `resealCommit` must be
 * signed like approve/veto, otherwise anyone could poison the envelopes
 * with a fake hash. Format mirrors approve/veto:
 * `lockstep-reseal-v1|chainId|vault|secretId|requestId|memberIdx|envelopeHash`
 */
export function resealMessage(args: {
  vault: string;
  secretId: string;
  requestId: string;
  memberIdx: number;
  envelopeHash: string;
}): Uint8Array {
  const s = [
    'lockstep-reseal-v1',
    String(DIANA_CHAIN_ID),
    args.vault.toLowerCase(),
    args.secretId,
    args.requestId,
    String(args.memberIdx),
    args.envelopeHash.toLowerCase(),
  ].join('|');
  return toUtf8Bytes(s);
}
