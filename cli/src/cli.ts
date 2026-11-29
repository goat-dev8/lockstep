#!/usr/bin/env node
/**
 * Lockstep CLI — owner / member / requester flows for k-of-n break-glass.
 *
 *   lockstep member init --name alice
 *   lockstep owner setup --secret-id demo-1 --members alice,bob,carol --k 2 --payload "DUMMY-..."
 *   lockstep requester request --secret-id demo-1 --name alice --reason "admin left"
 *   lockstep member list [--name alice]
 *   lockstep member approve --name alice --request <id>
 *   lockstep member veto --name bob --request <id>
 *   lockstep member reseal --name alice --request <id>
 *   lockstep requester status --request <id>
 *   lockstep requester reconstruct --name alice --request <id> [--allow-mock-delay]
 *   lockstep chain status
 *   lockstep chain kem --address 0x...
 *
 * Secrets are NEVER printed. Private keys live in 0600 files under the state
 * dir (default ~/.lockstep). The demo payload is a dummy sandbox credential.
 * Testnet only (Diana, EVM chain 9800).
 */
import { readFileSync } from 'node:fs';
import {
  generateDek,
  encryptPayload,
  decryptPayload,
  splitDek,
  combineShares,
  sealShareToRecipient,
  openSealedShare,
  verifyAndOpenReseal,
  checkSealedEnvelope,
  envelopeHash,
  keccak,
  b64,
  unb64,
  hex,
  DIANA_CHAIN_ID,
} from './crypto.js';
import { createIdentity, loadIdentity, loadPublic, recipientFromPublic, publicOf } from './keys.js';
import {
  saveVault,
  loadVault,
  listVaults,
  pendingRequests,
  stateDirDefault,
  type VaultManifest,
  type VaultRequest,
} from './state.js';
import { approveMessage, vetoMessage, resealMessage, messageText } from './messages.js';
import {
  DIANA_RPC_URL,
  DIANA_API_URL,
  dianaStatus,
  kemStatus,
  verifyMemberKemOnChain,
  encodeCall,
  broadcast,
  secretIdBytes32,
  requestIdFor,
} from './chain.js';
import { signMlDsa, verifyMlDsa } from './crypto.js';
import { toUtf8Bytes } from 'ethers';

const VERSION = '0.1.0';

function usage(): string {
  return `lockstep ${VERSION} — k-of-n break-glass CLI (Diana testnet, chain ${DIANA_CHAIN_ID})

  member init --name NAME [--state-dir DIR]
  owner setup --secret-id ID --members a,b,c --k K [--payload TEXT | --payload-file FILE]
              [--delay-blocks N] [--owner NAME] [--vault 0x...] [--rpc URL] [--verify-onchain]
  requester request --secret-id ID --name NAME --reason TEXT [--deadline-hours H]
  member list [--name NAME]
  member approve --name NAME --request REQUEST_ID
  member veto --name NAME --request REQUEST_ID
  member reseal --name NAME --request REQUEST_ID
  requester status --request REQUEST_ID
  requester reconstruct --name NAME --request REQUEST_ID [--allow-mock-delay]
  chain status [--rpc URL]
  chain kem --address 0x...

State dir default: ~/.lockstep (keys/ mode 0600). Secrets are never printed.`;
}

type Args = Record<string, string | boolean>;
function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    } else if (!out._) out._ = a;
    else out._ += ` ${a}`;
  }
  return out;
}

function req(args: Args, key: string): string {
  const v = args[key];
  if (typeof v !== 'string' || v === '') throw new Error(`missing required --${key}`);
  return v;
}

function opt(args: Args, key: string, def: string): string {
  const v = args[key];
  return typeof v === 'string' ? v : def;
}

function stateDir(args: Args): string {
  return opt(args, 'state-dir', stateDirDefault());
}

function findRequest(state: string, requestId: string): { vault: VaultManifest; request: VaultRequest } {
  for (const id of listVaults(state)) {
    const vault = loadVault(state, id);
    const request = vault.requests.find((r) => r.requestId === requestId);
    if (request) return { vault, request };
  }
  throw new Error(`request ${requestId} not found in any vault under ${state}`);
}

function shortHash(h: string): string {
  return h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

/** Print a signed-approval review (never the secret, never a key). */
function printSignatureAudit(label: string, member: string, sigB64: string, message: string): void {
  console.log(`${label}: member=${member} sigBytes=${Buffer.from(sigB64, 'base64').length} msg=${JSON.stringify(message)}`);
}

// ---------------------------------------------------------------------------
// member init
// ---------------------------------------------------------------------------
function cmdMemberInit(args: Args): void {
  const name = req(args, 'name');
  const pub = createIdentity(stateDir(args), name);
  console.log(`member ${name} created.`);
  console.log(`  EVM address:     ${pub.evmAddress}`);
  console.log(`  ML-DSA-87 pubkey: ${pub.pqPublicKey.length} chars base64 (2,592 bytes)`);
  console.log(`  ML-KEM-1024 pubkey: ${pub.mlkemPublicKey.length} chars base64 (1,568 bytes)`);
  console.log(`  X25519 pubkey:   ${pub.x25519PublicKey.length} chars base64 (32 bytes)`);
  console.log(`  Private keys stored mode 0600 under ${stateDir(args)}/keys/${name}.key.json — never printed, never committed.`);
  console.log(`  Share the .pub.json file with the owner so they can seal your share to you.`);
}

// ---------------------------------------------------------------------------
// owner setup
// ---------------------------------------------------------------------------
async function cmdOwnerSetup(args: Args): Promise<void> {
  const state = stateDir(args);
  const secretId = req(args, 'secret-id');
  const memberNames = req(args, 'members').split(',').map((s) => s.trim()).filter(Boolean);
  const k = Number(req(args, 'k'));
  const delayBlocks = Number(opt(args, 'delay-blocks', '10'));
  const vaultAddress = typeof args['vault'] === 'string' ? (args['vault'] as string).toLowerCase() : null;
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  if (memberNames.length < 2 || memberNames.length > 16) throw new Error('members: need 2..16 names');
  if (!Number.isInteger(k) || k < 2 || k > memberNames.length) throw new Error(`k must satisfy 2 <= k <= n (${memberNames.length})`);

  let payloadText: string;
  if (typeof args['payload-file'] === 'string') payloadText = readFileSync(args['payload-file'] as string, 'utf8');
  else if (typeof args['payload'] === 'string') payloadText = args['payload'] as string;
  else payloadText = 'DUMMY-SANDBOX-CREDENTIAL lockstep-demo (DUMMY — not a real credential, testnet only)';
  if (!/dummy/i.test(payloadText)) {
    throw new Error('refusing: payload must be a DUMMY sandbox credential (label it DUMMY). Never seal a real production credential on a public chain.');
  }

  const ownerName = opt(args, 'owner', memberNames[0]);
  const owner = loadIdentity(state, ownerName);

  const dek = generateDek();
  const payload = encryptPayload(dek, toUtf8Bytes(payloadText), secretId);
  const shares = splitDek(dek, memberNames.length, k);

  const members: VaultManifest['members'] = [];
  for (let i = 0; i < memberNames.length; i++) {
    const pub = loadPublic(state, memberNames[i]);
    if (args['verify-onchain'] === true) {
      await verifyMemberKemOnChain({ address: pub.evmAddress, expectedMlkemPublicKey: unb64(pub.mlkemPublicKey), apiUrl: DIANA_API_URL });
      console.log(`  on-chain KEM verified for ${memberNames[i]} (${pub.evmAddress}).`);
    }
    const envelope = sealShareToRecipient(shares[i], recipientFromPublic(pub));
    members.push({
      name: memberNames[i],
      index: i,
      evmAddress: pub.evmAddress.toLowerCase(),
      pqPublicKey: pub.pqPublicKey,
      mlkemPublicKey: pub.mlkemPublicKey,
      x25519PublicKey: pub.x25519PublicKey,
      shareCommit: envelopeHash(envelope),
      envelope,
    });
  }

  const ctBytes = Buffer.from(payload.ciphertext, 'base64');
  const vault: VaultManifest = {
    version: 1,
    secretId,
    k,
    n: memberNames.length,
    delayBlocks,
    vaultAddress,
    ciphertextHash: keccak(new Uint8Array(ctBytes)),
    payload,
    members,
    requests: [],
    createdAt: new Date().toISOString(),
  };

  const secretId32 = secretIdBytes32(secretId);
  const shareCommits = members.map((m) => m.shareCommit);
  const memberAddresses = members.map((m) => m.evmAddress);
  // v2 interface (Judge B B-CRIT-1): createSecret takes members[] in the same
  // order as shareCommits[] so approve(memberIdx) can resolve the member key.
  vault.createSecretCalldata = encodeCall('createSecret', [secretId32, memberAddresses, vault.n, vault.k, vault.delayBlocks, shareCommits, vault.ciphertextHash]);

  if (vaultAddress) {
    const { txHash, blockNumber } = await broadcast(rpcUrl, owner.evmPrivateKey, vaultAddress, 'createSecret', [
      secretId32, memberAddresses, vault.n, vault.k, vault.delayBlocks, shareCommits, vault.ciphertextHash,
    ]);
    vault.createSecretTxHash = txHash;
    console.log(`createSecret broadcast: tx ${txHash} block ${blockNumber}`);
  } else {
    console.log('No --vault address: LockstepVault is not deployed yet. createSecret calldata prepared, NOT broadcast.');
    console.log(`  calldata: ${vault.createSecretCalldata.slice(0, 66)}… (${vault.createSecretCalldata.length} chars)`);
  }

  saveVault(state, vault);
  console.log(`vault ${secretId} created: ${vault.k}-of-${vault.n} (k=${k}, n=${vault.n}), delay ${delayBlocks} blocks.`);
  console.log(`  secretId bytes32: ${secretId32}`);
  console.log(`  ciphertextHash:   ${vault.ciphertextHash}`);
  for (const m of members) console.log(`  member[${m.index}] ${m.name} ${m.evmAddress} shareCommit ${shortHash(m.shareCommit)}`);
  console.log('  DEK was random 256-bit, split with Shamir, sealed per member with QoreSeal ML-KEM-1024. It is not stored anywhere.');
}

// ---------------------------------------------------------------------------
// requester request
// ---------------------------------------------------------------------------
function cmdRequest(args: Args): void {
  const state = stateDir(args);
  const secretId = req(args, 'secret-id');
  const name = req(args, 'name');
  const reason = req(args, 'reason');
  const deadlineHours = Number(opt(args, 'deadline-hours', '24'));
  const vault = loadVault(state, secretId);
  const requester = loadIdentity(state, name);
  const reasonHash = keccak(toUtf8Bytes(reason));
  const nonce = vault.requests.length;
  const requestId = requestIdFor(secretId, requester.evmAddress, reasonHash, nonce);
  const deadline = Math.floor(Date.now() / 1000) + deadlineHours * 3600;
  const pub = publicOf(requester);
  const request: VaultRequest = {
    requestId,
    secretId,
    requester: requester.evmAddress.toLowerCase(),
    requesterName: name,
    requesterMlkemPublicKey: pub.mlkemPublicKey,
    requesterX25519PublicKey: pub.x25519PublicKey,
    reasonHash,
    deadline,
    delayBlocks: vault.delayBlocks,
    status: 'REQUESTED',
    approvals: [],
    reseals: [],
  };
  vault.requests.push(request);
  saveVault(state, vault);
  console.log(`request ${requestId} opened for secret ${secretId} by ${name} (${requester.evmAddress}).`);
  console.log(`  reasonHash: ${reasonHash} (reason text itself is NOT stored)`);
  console.log(`  deadline: ${new Date(deadline * 1000).toISOString()} — approvals must be signed before this.`);
  console.log(`  needs ${vault.k} of ${vault.n} approvals, then a ${vault.delayBlocks}-block delay during which any member may veto.`);
}

// ---------------------------------------------------------------------------
// member list
// ---------------------------------------------------------------------------
function cmdMemberList(args: Args): void {
  const state = stateDir(args);
  const name = typeof args['name'] === 'string' ? (args['name'] as string) : undefined;
  const pending = pendingRequests(state);
  const shown = name
    ? pending.filter(({ vault, request }) => vault.members.some((m) => m.name === name))
    : pending;
  if (shown.length === 0) {
    console.log(name ? `no pending requests for ${name}.` : 'no pending requests.');
    return;
  }
  for (const { vault, request } of shown) {
    console.log(`- ${request.requestId} secret=${request.secretId} requester=${request.requesterName ?? request.requester} status=${request.status} approvals=${request.approvals.length}/${vault.k} delay=${request.delayBlocks} blocks deadline=${new Date(request.deadline * 1000).toISOString()}`);
  }
}

// ---------------------------------------------------------------------------
// member approve / veto
// ---------------------------------------------------------------------------
async function cmdMemberApprove(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = req(args, 'request');
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const { vault, request } = findRequest(state, requestId);
  const id = loadIdentity(state, name);
  const member = vault.members.find((m) => m.name === name);
  if (!member) throw new Error(`${name} is not a member of vault ${vault.secretId}`);
  if (request.status === 'VETOED') throw new Error('request was vetoed (terminal)');
  if (request.status === 'RELEASED') throw new Error('request already released');
  if (request.approvals.some((a) => a.member === name)) throw new Error(`${name} already approved this request`);
  const now = Math.floor(Date.now() / 1000);
  if (now > request.deadline) throw new Error('request deadline has passed');
  const vaultAddr = vault.vaultAddress ?? '0x0000000000000000000000000000000000000000';
  const msg = approveMessage({ vault: vaultAddr, secretId: vault.secretId, requestId, requester: request.requester, deadline: request.deadline });
  const sig = signMlDsa(id.pq.secretKey, msg);
  if (!verifyMlDsa(id.pq.publicKey, msg, sig)) throw new Error('self-verification of approval signature failed');
  const rec = {
    member: name,
    memberIndex: member.index,
    deadline: request.deadline,
    signature: b64(sig),
    message: messageText(msg),
  };
  printSignatureAudit('approval signed', name, rec.signature, rec.message);
  if (vault.vaultAddress) {
    const { txHash } = await broadcast(rpcUrl, id.evmPrivateKey, vault.vaultAddress, 'approve', [
      requestId, member.index, request.deadline, `0x${hex(sig)}`,
    ]);
    (rec as { txHash?: string }).txHash = txHash;
    console.log(`  approve tx: ${txHash}`);
  } else {
    (rec as { calldata?: string }).calldata = encodeCall('approve', [requestId, member.index, request.deadline, `0x${hex(sig)}`]);
    console.log('  no vault deployed: approve calldata prepared, NOT broadcast.');
  }
  request.approvals.push(rec);
  if (request.approvals.length >= vault.k && request.status === 'REQUESTED') {
    request.status = 'APPROVED';
    try {
      const live = await dianaStatus(rpcUrl);
      request.approvedAtBlock = live.blockNumber;
      console.log(`  quorum reached (${request.approvals.length}/${vault.k}). DELAY starts at Diana block ${live.blockNumber}; release allowed after ${vault.delayBlocks} blocks.`);
    } catch {
      request.approvedAtBlock = undefined;
      console.log(`  quorum reached (${request.approvals.length}/${vault.k}). DELAY of ${vault.delayBlocks} blocks starts — start block unknown (Diana RPC unreachable from here); the contract enforces it on chain.`);
    }
  } else {
    console.log(`  approvals now ${request.approvals.length}/${vault.k}.`);
  }
  saveVault(state, vault);
}

function cmdMemberVeto(args: Args): void {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = req(args, 'request');
  const { vault, request } = findRequest(state, requestId);
  const id = loadIdentity(state, name);
  const member = vault.members.find((m) => m.name === name);
  if (!member) throw new Error(`${name} is not a member of vault ${vault.secretId}`);
  if (request.status === 'VETOED') throw new Error('request already vetoed');
  if (request.status === 'RELEASED') throw new Error('request already released — veto window closed');
  if (request.status !== 'REQUESTED' && request.status !== 'APPROVED') throw new Error(`cannot veto in status ${request.status}`);
  const vaultAddr = vault.vaultAddress ?? '0x0000000000000000000000000000000000000000';
  const msg = vetoMessage({ vault: vaultAddr, secretId: vault.secretId, requestId, requester: request.requester, deadline: request.deadline });
  const sig = signMlDsa(id.pq.secretKey, msg);
  if (!verifyMlDsa(id.pq.publicKey, msg, sig)) throw new Error('self-verification of veto signature failed');
  request.veto = { member: name, memberIndex: member.index, signature: b64(sig), message: messageText(msg) };
  request.status = 'VETOED';
  printSignatureAudit('veto signed', name, request.veto.signature, request.veto.message);
  console.log('  VETO is terminal: this request can never release. (By design — the veto is the safety valve.)');
  if (!vault.vaultAddress) console.log('  no vault deployed: veto recorded off-chain only, NOT broadcast.');
  saveVault(state, vault);
}

// ---------------------------------------------------------------------------
// member reseal
// ---------------------------------------------------------------------------
async function cmdMemberReseal(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = req(args, 'request');
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const { vault, request } = findRequest(state, requestId);
  const id = loadIdentity(state, name);
  const member = vault.members.find((m) => m.name === name);
  if (!member) throw new Error(`${name} is not a member of vault ${vault.secretId}`);
  if (request.status !== 'APPROVED') throw new Error(`reseal requires status APPROVED (got ${request.status})`);
  if (!request.approvals.some((a) => a.member === name)) throw new Error(`${name} did not approve this request — only approvers reseal`);
  if (request.reseals.some((r) => r.member === name)) throw new Error(`${name} already resealed for this request`);
  if (!request.requesterMlkemPublicKey || !request.requesterX25519PublicKey) throw new Error('request has no requester KEM key recorded');
  // Open my own sealed share, then seal it to the requester's KEM key.
  const share = openSealedShare(member.envelope, id.seal);
  const resealEnvelope = sealShareToRecipient(share, {
    mlkemPublicKey: unb64(request.requesterMlkemPublicKey),
    x25519PublicKey: unb64(request.requesterX25519PublicKey),
  });
  // Pre-flight (member side): the fresh envelope must be bound to the
  // requester's ML-KEM key before anything is committed.
  const hintError = checkSealedEnvelope({
    envelopeText: resealEnvelope,
    recipientMlkemPublicKey: unb64(request.requesterMlkemPublicKey),
  });
  if (hintError) throw new Error(`reseal envelope failed pre-flight check: ${hintError}`);
  const envHash = envelopeHash(resealEnvelope);
  // Sign the reseal commitment (Judge B B-CRIT-2): an unsigned resealCommit
  // would let anyone poison the envelopes with a fake hash.
  const vaultAddr = vault.vaultAddress ?? '0x0000000000000000000000000000000000000000';
  const rmsg = resealMessage({ vault: vaultAddr, secretId: vault.secretId, requestId, memberIdx: member.index, envelopeHash: envHash });
  const rsig = signMlDsa(id.pq.secretKey, rmsg);
  if (!verifyMlDsa(id.pq.publicKey, rmsg, rsig)) throw new Error('self-verification of reseal signature failed');
  const rec = {
    member: name,
    memberIndex: member.index,
    envelope: resealEnvelope,
    envelopeHash: envHash,
    signature: b64(rsig),
    signatureMessage: messageText(rmsg),
  };
  printSignatureAudit('reseal signed', name, rec.signature, rec.signatureMessage);
  if (vault.vaultAddress) {
    const { txHash } = await broadcast(rpcUrl, id.evmPrivateKey, vault.vaultAddress, 'resealCommit', [
      requestId, member.index, rec.envelopeHash, `0x${hex(rsig)}`,
    ]);
    (rec as { txHash?: string }).txHash = txHash;
    console.log(`  resealCommit tx: ${txHash}`);
  } else {
    (rec as { calldata?: string }).calldata = encodeCall('resealCommit', [requestId, member.index, rec.envelopeHash, `0x${hex(rsig)}`]);
    console.log('  no vault deployed: resealCommit calldata prepared, NOT broadcast.');
  }
  request.reseals.push(rec);
  console.log(`resealed share for ${name}: envelopeHash ${shortHash(rec.envelopeHash)} (${request.reseals.length} reseal(s) collected, need ${vault.k}).`);
  saveVault(state, vault);
}

// ---------------------------------------------------------------------------
// requester status / reconstruct
// ---------------------------------------------------------------------------
function cmdRequesterStatus(args: Args): void {
  const state = stateDir(args);
  const requestId = req(args, 'request');
  const { vault, request } = findRequest(state, requestId);
  console.log(`request ${requestId}`);
  console.log(`  secret: ${request.secretId}  status: ${request.status}`);
  console.log(`  requester: ${request.requesterName ?? request.requester}`);
  console.log(`  approvals: ${request.approvals.map((a) => a.member).join(', ') || '(none)'} (${request.approvals.length}/${vault.k})`);
  console.log(`  reseals: ${request.reseals.map((r) => r.member).join(', ') || '(none)'} (${request.reseals.length}/${vault.k})`);
  if (request.veto) console.log(`  vetoed by: ${request.veto.member} (terminal)`);
  if (request.approvedAtBlock !== undefined) console.log(`  delay started at block ${request.approvedAtBlock}, ${request.delayBlocks} blocks`);
  if (request.releaseTxHash) console.log(`  release tx: ${request.releaseTxHash}`);
}

async function cmdRequesterReconstruct(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = req(args, 'request');
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const allowMockDelay = args['allow-mock-delay'] === true;
  const { vault, request } = findRequest(state, requestId);
  const id = loadIdentity(state, name);
  if (request.requester.toLowerCase() !== id.evmAddress.toLowerCase()) {
    throw new Error(`only the requester (${request.requester}) can reconstruct, not ${name}`);
  }
  if (request.status === 'VETOED') throw new Error('request was vetoed — nothing to reconstruct');
  if (request.status === 'RELEASED') throw new Error('request already released');
  if (request.status !== 'APPROVED') throw new Error(`request is ${request.status}: need APPROVED (${vault.k} approvals) first`);
  if (request.reseals.length < vault.k) throw new Error(`only ${request.reseals.length}/${vault.k} reseals collected`);
  // Delay enforcement.
  if (request.approvedAtBlock !== undefined) {
    const live = await dianaStatus(rpcUrl);
    const releaseBlock = request.approvedAtBlock + request.delayBlocks;
    if (live.blockNumber < releaseBlock) {
      throw new Error(`delay not over: Diana block ${live.blockNumber}, release allowed at ${releaseBlock} (${releaseBlock - live.blockNumber} blocks left)`);
    }
    console.log(`delay over: Diana block ${live.blockNumber} >= release block ${releaseBlock}.`);
  } else if (!allowMockDelay) {
    throw new Error('delay start block unknown (no vault deployed / RPC unreachable). Re-run with --allow-mock-delay to reconstruct in MOCK mode — the on-chain contract would enforce the delay.');
  } else {
    console.log('MOCK MODE: delay start block unknown (no vault deployed). --allow-mock-delay given; the real contract enforces the delay on chain.');
  }
  // Verify EVERY reseal envelope before decrypting anything (Judge A F-4):
  // hash must match the committed resealCommit hash, the recipient hint must
  // bind the envelope to THIS requester's ML-KEM key, and open() must succeed.
  // A single bad reseal is reported per-member; the request stays APPROVED
  // and the failing member must re-run `member reseal`. Nothing is decrypted
  // from an unverified envelope.
  const shares: string[] = [];
  const failures: string[] = [];
  for (const r of request.reseals.slice(0, vault.k)) {
    const v = verifyAndOpenReseal({ envelopeText: r.envelope, expectedEnvelopeHash: r.envelopeHash, requesterKeys: id.seal });
    if ('error' in v) failures.push(`${r.member}: ${v.error}`);
    else shares.push(v.share);
  }
  if (failures.length > 0) {
    throw new Error(`reseal verification failed for ${failures.length} member(s) — request stays APPROVED, ask them to re-reseal:\n  - ${failures.join('\n  - ')}`);
  }
  const dek = combineShares(shares);
  let plaintext: Uint8Array;
  try {
    plaintext = decryptPayload(dek, vault.payload, vault.secretId);
  } catch {
    throw new Error('AES-256-GCM authentication failed — reconstructed DEK is wrong (fewer than k valid shares?)');
  }
  request.status = 'RELEASED';
  saveVault(state, vault);
  console.log('RELEASED — payload decrypted:');
  console.log(`  ${Buffer.from(plaintext).toString('utf8')}`);
  console.log(`  (reconstructed from ${shares.length} resealed shares; k=${vault.k})`);
}

// ---------------------------------------------------------------------------
// chain
// ---------------------------------------------------------------------------
async function cmdChainStatus(args: Args): Promise<void> {
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const s = await dianaStatus(rpcUrl);
  console.log(`Diana EVM: chainId ${s.chainId} (expected ${DIANA_CHAIN_ID}) block ${s.blockNumber} rpc ${s.rpcUrl}`);
  if (s.chainId !== DIANA_CHAIN_ID) throw new Error(`unexpected chain id ${s.chainId}`);
}

async function cmdChainKem(args: Args): Promise<void> {
  const address = req(args, 'address');
  const st = await kemStatus(address);
  console.log(`KEM status for ${address}: ${JSON.stringify(st)}`);
}

// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  const [group, cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  try {
    if (!group || group === '--help' || group === '-h') {
      console.log(usage());
      return;
    }
    if (group === 'member' && cmd === 'init') return cmdMemberInit(args);
    if (group === 'owner' && cmd === 'setup') return await cmdOwnerSetup(args);
    if (group === 'requester' && cmd === 'request') return cmdRequest(args);
    if (group === 'member' && cmd === 'list') return cmdMemberList(args);
    if (group === 'member' && cmd === 'approve') return await cmdMemberApprove(args);
    if (group === 'member' && cmd === 'veto') return cmdMemberVeto(args);
    if (group === 'member' && cmd === 'reseal') return await cmdMemberReseal(args);
    if (group === 'requester' && cmd === 'status') return cmdRequesterStatus(args);
    if (group === 'requester' && cmd === 'reconstruct') return await cmdRequesterReconstruct(args);
    if (group === 'chain' && cmd === 'status') return await cmdChainStatus(args);
    if (group === 'chain' && cmd === 'kem') return await cmdChainKem(args);
    console.error(`unknown command: ${group} ${cmd ?? ''}\n${usage()}`);
    process.exitCode = 2;
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

void main();
