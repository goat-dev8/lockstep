#!/usr/bin/env node
/**
 * Lockstep CLI — owner / member / requester flows for k-of-n break-glass.
 *
 *   lockstep member init --name alice
 *   lockstep member import --name alice --identity-file alice-import.json
 *   lockstep owner setup --secret-id demo-1 --members alice,bob,carol --k 2 --payload "DUMMY-..." --vault 0x...
 *   lockstep requester request --secret-id demo-1 --name alice --reason "admin left"
 *   lockstep member list [--name alice]
 *   lockstep member approve --name alice --request 0
 *   lockstep member veto --name bob --request 0
 *   lockstep member reseal --name alice --request 0
 *   lockstep requester status --request 0
 *   lockstep requester reconstruct --name alice --request 0 [--allow-mock-delay]
 *   lockstep chain status
 *   lockstep chain kem --address 0x...
 *   lockstep chain vault --vault 0x...
 *
 * Contract surface (contracts/LockstepVault.sol — the authority):
 *   createSecret(bytes32, address[], uint8 k, uint16 delayBlocks, bytes32[], bytes32)
 *   request(bytes32, address, bytes32, uint256 expiryBlock) -> uint256 requestId (sequential)
 *   approve(uint256, uint8, bytes) / veto(uint256, uint8, bytes)
 *   resealCommit(uint256, uint8, bytes32, bytes) / release(uint256)
 * Every one of these is BROADCAST on Diana when the vault address is known
 * (no more local-only request/veto/release). Signatures are ML-DSA-87 over
 * the EXACT bytes the vault's own approveMessage/vetoMessage/resealMessage
 * view functions return — fetched from the chain and cross-checked against
 * the local builders before signing. A reverted tx throws loudly; a
 * receipt with status 0 is never reported as success.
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
import { createIdentity, importIdentity, loadIdentity, loadPublic, recipientFromPublic, publicOf } from './keys.js';
import {
  saveVault,
  loadVault,
  listVaults,
  pendingRequests,
  stateDirDefault,
  type VaultManifest,
  type VaultRequest,
} from './state.js';
import { approveMessage, vetoMessage, resealMessage, cardMessage, withSignArbitraryPrefix, messageText, bareBytes32 } from './messages.js';
import {
  DIANA_RPC_URL,
  DIANA_API_URL,
  DEPLOYED_VAULT_ADDRESS,
  dianaStatus,
  kemStatus,
  verifyMemberKemOnChain,
  encodeCall,
  broadcast,
  secretIdBytes32,
  nextRequestIdOnChain,
  getRequestOnChain,
  getCardOnChain,
  fetchApproveSignedMessage,
  fetchVetoSignedMessage,
  fetchResealSignedMessage,
  fetchCardSignedMessage,
  requestIdFromReceipt,
} from './chain.js';
import { signMlDsa, verifyMlDsa } from './crypto.js';
import { toUtf8Bytes, JsonRpcProvider } from 'ethers';

const VERSION = '0.3.0';

function usage(): string {
  return `lockstep ${VERSION} — k-of-n break-glass CLI (Diana testnet, chain ${DIANA_CHAIN_ID})

  member init --name NAME [--state-dir DIR]
  member import --name NAME --identity-file FILE
                (FILE: {evmPrivateKey, pqSecretKey, pqPublicKey, sealSeed?} — a member whose ML-DSA-87 key is already registered on chain)
  owner setup --secret-id ID --members a,b,c --k K [--payload TEXT | --payload-file FILE]
              [--delay-blocks N] [--owner NAME] [--vault 0x...] [--rpc URL] [--verify-onchain]
  requester request --secret-id ID --name NAME --reason TEXT [--expiry-blocks N] [--vault 0x...] [--rpc URL]
  member list [--name NAME]
  member card --name NAME --vault 0x... [--rpc URL]
              (register my ML-KEM-1024 recipient card on chain — B4; needs a B4 vault)
  member approve --name NAME --request N [--secret-id ID] [--vault 0x...] [--rpc URL]
  member veto --name NAME --request N [--secret-id ID] [--vault 0x...] [--rpc URL]
  member reseal --name NAME --request N [--secret-id ID] [--vault 0x...] [--rpc URL]
  requester status --request N [--secret-id ID] [--vault 0x...] [--rpc URL]
  requester reconstruct --name NAME --request N [--secret-id ID] [--allow-mock-delay] [--vault 0x...] [--rpc URL]
  chain status [--rpc URL]
  chain kem --address 0x...
  chain vault --vault 0x... [--rpc URL]

Request ids are the contract's sequential uint256 ids (0, 1, 2, ...).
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

function parseRequestId(raw: string): number {
  if (!/^\d+$/.test(raw)) throw new Error(`request id must be a decimal uint256 (the contract's sequential id), got ${JSON.stringify(raw)}`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n)) throw new Error(`request id ${raw} is too large`);
  return n;
}

function findRequest(state: string, requestId: number, secretId?: string): { vault: VaultManifest; request: VaultRequest } {
  // Request ids are GLOBAL to the vault contract (nextRequestId is one
  // counter per contract, shared by every secret), so an id alone is only
  // unambiguous when the caller also names the secret. When --secret-id is
  // given, look only in that vault.
  if (secretId) {
    const vault = loadVault(state, secretId);
    const request = vault.requests.find((r) => r.requestId === requestId);
    if (!request) throw new Error(`request ${requestId} not found in vault ${secretId}`);
    return { vault, request };
  }
  for (const id of listVaults(state)) {
    const vault = loadVault(state, id);
    const request = vault.requests.find((r) => r.requestId === requestId);
    if (request) return { vault, request };
  }
  throw new Error(`request ${requestId} not found in any vault under ${state}`);
}

/** Next mock-mode request id: ids are global to the vault contract, so a
 *  local id must be above every id already used in ANY vault. */
function nextMockRequestId(state: string): number {
  let max = -1;
  for (const id of listVaults(state)) {
    for (const r of loadVault(state, id).requests) max = Math.max(max, r.requestId);
  }
  return max + 1;
}

function shortHash(h: string): string {
  return h.length > 18 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h;
}

/** Print a signed-approval review (never the secret, never a key). */
function printSignatureAudit(label: string, member: string, sigB64: string, message: string): void {
  console.log(`${label}: member=${member} sigBytes=${Buffer.from(sigB64, 'base64').length} msg=${JSON.stringify(message)}`);
}

/**
 * Resolve the vault address for a command: --vault overrides (and is
 * persisted into the manifest); otherwise the manifest's address; null
 * means mock mode (prepared calldata only, no broadcast).
 */
function resolveVault(vault: VaultManifest, args: Args): string | null {
  if (typeof args['vault'] === 'string') {
    const addr = (args['vault'] as string).toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(addr)) throw new Error(`--vault must be a 0x address, got ${args['vault']}`);
    vault.vaultAddress = addr;
    return addr;
  }
  return vault.vaultAddress;
}

/** Fetch the vault's own SIGNED message bytes (B4: prefix + data) and cross-check the local builder. */
async function chainCheckedMessage(
  kind: 'approve' | 'veto' | 'reseal',
  rpcUrl: string,
  vaultAddress: string,
  local: Uint8Array,
  requestId: number,
  memberIdx?: number,
  envelopeHash?: string,
): Promise<Uint8Array> {
  const fromChain =
    kind === 'approve'
      ? await fetchApproveSignedMessage(rpcUrl, vaultAddress, requestId)
      : kind === 'veto'
        ? await fetchVetoSignedMessage(rpcUrl, vaultAddress, requestId)
        : await fetchResealSignedMessage(rpcUrl, vaultAddress, requestId, memberIdx!, envelopeHash!);
  const expected = withSignArbitraryPrefix(local);
  if (Buffer.from(fromChain).toString('hex') !== Buffer.from(expected).toString('hex')) {
    throw new Error(
      `${kind} message MISMATCH: vault's ${kind}SignedMessage() != local builder + signArbitrary prefix.\n  chain: ${Buffer.from(fromChain).toString('utf8')}\n  local: ${Buffer.from(expected).toString('utf8')}\nRefusing to sign — the CLI and the contract disagree.`,
    );
  }
  return fromChain;
}

// ---------------------------------------------------------------------------
// member init / import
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
  console.log(`  NOTE: a fresh ML-DSA-87 key is NOT registered on chain — register it (with proof of possession) before approving on Diana.`);
}

function cmdMemberImport(args: Args): void {
  const name = req(args, 'name');
  const file = req(args, 'identity-file');
  const raw = JSON.parse(readFileSync(file, 'utf8')) as {
    evmPrivateKey: string;
    pqSecretKey: string;
    pqPublicKey: string;
    sealSeed?: string;
  };
  if (!raw.evmPrivateKey || !raw.pqSecretKey || !raw.pqPublicKey) {
    throw new Error(`identity file ${file} must contain evmPrivateKey, pqSecretKey and pqPublicKey (sealSeed optional)`);
  }
  const pub = importIdentity(stateDir(args), name, raw);
  console.log(`member ${name} imported (ML-DSA-87 key already registered on chain — the chain verifies it).`);
  console.log(`  EVM address:     ${pub.evmAddress}`);
  console.log(`  ML-DSA-87 pubkey: ${pub.pqPublicKey.length} chars base64 (2,592 bytes)`);
  console.log(`  ML-KEM-1024 pubkey: ${pub.mlkemPublicKey.length} chars base64 (1,568 bytes)`);
  console.log(`  Private keys stored mode 0600 under ${stateDir(args)}/keys/${name}.key.json — never printed, never committed.`);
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
  if (!Number.isInteger(delayBlocks) || delayBlocks < 1 || delayBlocks > 17280) {
    throw new Error(`delay-blocks must satisfy 1 <= delay <= 17280 (contract MAX_DELAY_BLOCKS), got ${delayBlocks}`);
  }
  if (vaultAddress && !/^0x[0-9a-f]{40}$/.test(vaultAddress)) throw new Error(`--vault must be a 0x address, got ${vaultAddress}`);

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
  // Contract signature (no `n` — n is members.length):
  // createSecret(bytes32, address[], uint8 k, uint16 delayBlocks, bytes32[], bytes32)
  const createArgs: unknown[] = [secretId32, memberAddresses, vault.k, vault.delayBlocks, shareCommits, vault.ciphertextHash];
  vault.createSecretCalldata = encodeCall('createSecret', createArgs);

  if (vaultAddress) {
    const { txHash, blockNumber } = await broadcast(rpcUrl, owner.evmPrivateKey, vaultAddress, 'createSecret', createArgs);
    vault.createSecretTxHash = txHash;
    console.log(`createSecret broadcast: tx ${txHash} block ${blockNumber}`);
    console.log(`  explorer: https://explore.qore.network/tx/${txHash}`);
  } else {
    console.log('No --vault address: createSecret calldata prepared, NOT broadcast.');
    console.log(`  known deployed vault: ${DEPLOYED_VAULT_ADDRESS} (pass --vault to broadcast against it)`);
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
// requester request (BROADCASTS request() on chain when a vault is known)
// ---------------------------------------------------------------------------
async function cmdRequest(args: Args): Promise<void> {
  const state = stateDir(args);
  const secretId = req(args, 'secret-id');
  const name = req(args, 'name');
  const reason = req(args, 'reason');
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const vault = loadVault(state, secretId);
  const vaultAddress = resolveVault(vault, args);
  const requester = loadIdentity(state, name);
  const reasonHash = keccak(toUtf8Bytes(reason));
  const pub = publicOf(requester);

  let requestId: number;
  let expiryBlock: number;
  let requestTxHash: string | undefined;
  let createdAtBlock: number | undefined;
  if (vaultAddress) {
    // Contract: expiryBlock must satisfy block.number + delayBlocks <
    // expiryBlock <= block.number + 17280 (MAX_EXPIRY_BLOCKS).
    const live = await dianaStatus(rpcUrl);
    createdAtBlock = live.blockNumber;
    const expiryBlocks = Number(opt(args, 'expiry-blocks', String(vault.delayBlocks + 100)));
    if (!Number.isInteger(expiryBlocks) || expiryBlocks <= vault.delayBlocks || expiryBlocks > 17280) {
      throw new Error(`expiry-blocks must satisfy delayBlocks (${vault.delayBlocks}) < expiry <= 17280, got ${expiryBlocks}`);
    }
    expiryBlock = live.blockNumber + expiryBlocks;
    const expectedId = await nextRequestIdOnChain(rpcUrl, vaultAddress);
    const { txHash, blockNumber, receipt } = await broadcast(rpcUrl, requester.evmPrivateKey, vaultAddress, 'request', [
      secretIdBytes32(secretId), requester.evmAddress.toLowerCase(), reasonHash, expiryBlock,
    ]);
    requestTxHash = txHash;
    const fromReceipt = requestIdFromReceipt(receipt);
    requestId = fromReceipt ?? expectedId;
    if (fromReceipt !== null && fromReceipt !== expectedId) {
      console.log(`  note: request id from receipt (${fromReceipt}) differs from pre-read nextRequestId (${expectedId}) — trusting the receipt.`);
    }
    console.log(`request() broadcast: tx ${txHash} block ${blockNumber}`);
  } else {
    // Mock mode (no vault): local sequential id, GLOBAL across vaults
    // (on chain, nextRequestId is one counter per contract, not per secret).
    requestId = nextMockRequestId(state);
    expiryBlock = vault.delayBlocks + 100;
    console.log('No --vault address: request recorded off-chain only, NOT broadcast.');
  }

  const request: VaultRequest = {
    requestId,
    secretId,
    requester: requester.evmAddress.toLowerCase(),
    requesterName: name,
    requesterMlkemPublicKey: pub.mlkemPublicKey,
    requesterX25519PublicKey: pub.x25519PublicKey,
    reasonHash,
    expiryBlock,
    delayBlocks: vault.delayBlocks,
    status: 'REQUESTED',
    approvals: [],
    reseals: [],
    requestTxHash,
    createdAtBlock,
  };
  vault.requests.push(request);
  saveVault(state, vault);
  console.log(`request ${requestId} opened for secret ${secretId} by ${name} (${requester.evmAddress}).`);
  console.log(`  reasonHash: ${reasonHash} (reason text itself is NOT stored)`);
  console.log(`  expiryBlock: ${expiryBlock} — approvals/veto/reseal/release all revert after this block.`);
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
    console.log(`- ${request.requestId} secret=${request.secretId} requester=${request.requesterName ?? request.requester} status=${request.status} approvals=${request.approvals.length}/${vault.k} delay=${request.delayBlocks} blocks expiryBlock=${request.expiryBlock}`);
  }
}

// ---------------------------------------------------------------------------
// member card (B4) — register my ML-KEM-1024 recipient card on chain
// ---------------------------------------------------------------------------
async function cmdMemberCard(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const vaultAddress = req(args, 'vault');
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const id = loadIdentity(state, name);
  // The card stores keccak256 of the 1,568-byte ML-KEM-1024 public key —
  // the key itself never goes on chain.
  const kemHash = keccak(id.seal.mlkemPublicKey);
  const local = cardMessage({ vault: vaultAddress, member: id.evmAddress, kemPubkeyHash: kemHash });
  const signed = await fetchCardSignedMessage(rpcUrl, vaultAddress, id.evmAddress, kemHash);
  if (Buffer.from(signed).toString('hex') !== Buffer.from(withSignArbitraryPrefix(local)).toString('hex')) {
    throw new Error(
      `card message MISMATCH: vault's cardSignedMessage() != local builder + signArbitrary prefix.\n  chain: ${Buffer.from(signed).toString('utf8')}\n  local: ${Buffer.from(withSignArbitraryPrefix(local)).toString('utf8')}\nRefusing to sign — the CLI and the contract disagree.`,
    );
  }
  const sig = signMlDsa(id.pq.secretKey, signed);
  if (!verifyMlDsa(id.pq.publicKey, signed, sig)) throw new Error('self-verification of card signature failed');
  printSignatureAudit('card signed', name, b64(sig), messageText(signed));
  const { txHash, blockNumber } = await broadcast(rpcUrl, id.evmPrivateKey, vaultAddress, 'registerCard', [
    id.evmAddress,
    kemHash,
    `0x${hex(sig)}`,
  ]);
  console.log(`  card registered for ${name} (${id.evmAddress})`);
  console.log(`  KEM pubkey hash: ${kemHash}`);
  console.log(`  registerCard tx: ${txHash} block ${blockNumber}`);
  const onChain = await getCardOnChain(rpcUrl, vaultAddress, id.evmAddress);
  if (!onChain.exists || onChain.kemPubkeyHash.toLowerCase() !== kemHash.toLowerCase()) {
    throw new Error('card NOT on chain after broadcast — getCard does not match');
  }
  console.log(`  verified on chain: getCard exists, registeredAt block ${onChain.registeredAt}`);
}

// ---------------------------------------------------------------------------
// member approve / veto
// ---------------------------------------------------------------------------
async function cmdMemberApprove(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = parseRequestId(req(args, 'request'));
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const { vault, request } = findRequest(state, requestId, typeof args['secret-id'] === 'string' ? (args['secret-id'] as string) : undefined);
  const vaultAddress = resolveVault(vault, args);
  const id = loadIdentity(state, name);
  const member = vault.members.find((m) => m.name === name);
  if (!member) throw new Error(`${name} is not a member of vault ${vault.secretId}`);
  if (request.status === 'VETOED') throw new Error('request was vetoed (terminal for this request)');
  if (request.status === 'RELEASED') throw new Error('request already released');
  if (request.status !== 'REQUESTED') throw new Error(`cannot approve in status ${request.status} — approvals are only accepted while PENDING`);
  if (request.approvals.some((a) => a.member === name)) throw new Error(`${name} already approved this request`);

  const secretId32 = secretIdBytes32(vault.secretId);
  let msg: Uint8Array;
  if (vaultAddress) {
    const live = await dianaStatus(rpcUrl);
    if (live.blockNumber > request.expiryBlock) throw new Error(`request expired: Diana block ${live.blockNumber} > expiryBlock ${request.expiryBlock}`);
    const local = approveMessage({ vault: vaultAddress, secretId: secretId32, requestId, requester: request.requester, expiryBlock: request.expiryBlock });
    msg = await chainCheckedMessage('approve', rpcUrl, vaultAddress, local, requestId);
    // On-chain duplicate check (local list could be stale).
    const onChain = await getRequestOnChain(rpcUrl, vaultAddress, requestId);
    if (onChain.statusName !== 'PENDING') throw new Error(`on-chain status is ${onChain.statusName}, not PENDING — cannot approve`);
  } else {
    // No vault to cross-check: sign the prefixed form anyway — that is
    // what a B4 vault verifies (the raw form no longer verifies).
    msg = withSignArbitraryPrefix(
      approveMessage({ vault: '0x0000000000000000000000000000000000000000', secretId: secretId32, requestId, requester: request.requester, expiryBlock: request.expiryBlock }),
    );
  }
  const sig = signMlDsa(id.pq.secretKey, msg);
  if (!verifyMlDsa(id.pq.publicKey, msg, sig)) throw new Error('self-verification of approval signature failed');
  const rec = {
    member: name,
    memberIndex: member.index,
    signature: b64(sig),
    message: messageText(msg),
  };
  printSignatureAudit('approval signed', name, rec.signature, rec.message);
  if (vaultAddress) {
    const { txHash, blockNumber } = await broadcast(rpcUrl, id.evmPrivateKey, vaultAddress, 'approve', [
      requestId, member.index, `0x${hex(sig)}`,
    ]);
    (rec as { txHash?: string }).txHash = txHash;
    console.log(`  approve tx: ${txHash} block ${blockNumber}`);
    request.approvedAtBlock = blockNumber ?? undefined;
  } else {
    (rec as { calldata?: string }).calldata = encodeCall('approve', [requestId, member.index, `0x${hex(sig)}`]);
    console.log('  no vault deployed: approve calldata prepared, NOT broadcast.');
    try {
      request.approvedAtBlock = (await dianaStatus(rpcUrl)).blockNumber;
    } catch {
      request.approvedAtBlock = undefined;
    }
  }
  request.approvals.push(rec);
  if (request.approvals.length >= vault.k && request.status === 'REQUESTED') {
    request.status = 'APPROVED';
    if (vaultAddress) {
      const onChain = await getRequestOnChain(rpcUrl, vaultAddress, requestId);
      request.releaseBlock = onChain.releaseBlock;
      console.log(`  quorum reached (${request.approvals.length}/${vault.k}). DELAY started — release allowed at block ${onChain.releaseBlock} (on-chain).`);
    } else if (request.approvedAtBlock !== undefined) {
      request.releaseBlock = request.approvedAtBlock + vault.delayBlocks;
      console.log(`  quorum reached (${request.approvals.length}/${vault.k}). DELAY starts at Diana block ${request.approvedAtBlock}; release allowed after ${vault.delayBlocks} blocks (mock mode — no vault enforces this).`);
    } else {
      console.log(`  quorum reached (${request.approvals.length}/${vault.k}). DELAY of ${vault.delayBlocks} blocks starts — start block unknown (Diana RPC unreachable from here); the contract enforces it on chain.`);
    }
  } else {
    console.log(`  approvals now ${request.approvals.length}/${vault.k}.`);
  }
  saveVault(state, vault);
}

async function cmdMemberVeto(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = parseRequestId(req(args, 'request'));
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const { vault, request } = findRequest(state, requestId, typeof args['secret-id'] === 'string' ? (args['secret-id'] as string) : undefined);
  const vaultAddress = resolveVault(vault, args);
  const id = loadIdentity(state, name);
  const member = vault.members.find((m) => m.name === name);
  if (!member) throw new Error(`${name} is not a member of vault ${vault.secretId}`);
  if (request.status === 'VETOED') throw new Error('request already vetoed');
  if (request.status === 'RELEASED') throw new Error('request already released — veto window closed');
  // Contract rule (B-HIGH-4): veto is only possible in DELAY — i.e. after
  // k approvals, while the release is waiting out the delay.
  if (request.status !== 'APPROVED') throw new Error(`cannot veto in status ${request.status} — veto is only allowed during the DELAY window (after ${vault.k} approvals)`);
  const secretId32 = secretIdBytes32(vault.secretId);
  let msg: Uint8Array;
  if (vaultAddress) {
    const live = await dianaStatus(rpcUrl);
    if (live.blockNumber > request.expiryBlock) throw new Error(`request expired: Diana block ${live.blockNumber} > expiryBlock ${request.expiryBlock}`);
    const local = vetoMessage({ vault: vaultAddress, secretId: secretId32, requestId, requester: request.requester, expiryBlock: request.expiryBlock });
    msg = await chainCheckedMessage('veto', rpcUrl, vaultAddress, local, requestId);
  } else {
    msg = withSignArbitraryPrefix(
      vetoMessage({ vault: '0x0000000000000000000000000000000000000000', secretId: secretId32, requestId, requester: request.requester, expiryBlock: request.expiryBlock }),
    );
  }
  const sig = signMlDsa(id.pq.secretKey, msg);
  if (!verifyMlDsa(id.pq.publicKey, msg, sig)) throw new Error('self-verification of veto signature failed');
  request.veto = { member: name, memberIndex: member.index, signature: b64(sig), message: messageText(msg) };
  printSignatureAudit('veto signed', name, request.veto.signature, request.veto.message);
  if (vaultAddress) {
    const { txHash, blockNumber } = await broadcast(rpcUrl, id.evmPrivateKey, vaultAddress, 'veto', [
      requestId, member.index, `0x${hex(sig)}`,
    ]);
    request.veto.txHash = txHash;
    console.log(`  veto tx: ${txHash} block ${blockNumber}`);
  } else {
    console.log('  no vault deployed: veto recorded off-chain only, NOT broadcast.');
  }
  request.status = 'VETOED';
  console.log('  VETO is terminal for THIS request only: it can never release. The secret stays usable — a new request may be opened.');
  saveVault(state, vault);
}

// ---------------------------------------------------------------------------
// member reseal
// ---------------------------------------------------------------------------
async function cmdMemberReseal(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = parseRequestId(req(args, 'request'));
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const { vault, request } = findRequest(state, requestId, typeof args['secret-id'] === 'string' ? (args['secret-id'] as string) : undefined);
  const vaultAddress = resolveVault(vault, args);
  const id = loadIdentity(state, name);
  const member = vault.members.find((m) => m.name === name);
  if (!member) throw new Error(`${name} is not a member of vault ${vault.secretId}`);
  if (request.status !== 'APPROVED') throw new Error(`reseal requires status APPROVED (DELAY window, got ${request.status})`);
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
  const secretId32 = secretIdBytes32(vault.secretId);
  let rmsg: Uint8Array;
  if (vaultAddress) {
    const live = await dianaStatus(rpcUrl);
    if (live.blockNumber > request.expiryBlock) throw new Error(`request expired: Diana block ${live.blockNumber} > expiryBlock ${request.expiryBlock}`);
    const local = resealMessage({ vault: vaultAddress, secretId: secretId32, requestId, memberIdx: member.index, envelopeHash: envHash });
    rmsg = await chainCheckedMessage('reseal', rpcUrl, vaultAddress, local, requestId, member.index, envHash);
  } else {
    rmsg = withSignArbitraryPrefix(
      resealMessage({ vault: '0x0000000000000000000000000000000000000000', secretId: secretId32, requestId, memberIdx: member.index, envelopeHash: envHash }),
    );
  }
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
  if (vaultAddress) {
    const { txHash, blockNumber } = await broadcast(rpcUrl, id.evmPrivateKey, vaultAddress, 'resealCommit', [
      requestId, member.index, rec.envelopeHash, `0x${hex(rsig)}`,
    ]);
    (rec as { txHash?: string }).txHash = txHash;
    console.log(`  resealCommit tx: ${txHash} block ${blockNumber}`);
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
async function cmdRequesterStatus(args: Args): Promise<void> {
  const state = stateDir(args);
  const requestId = parseRequestId(req(args, 'request'));
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const { vault, request } = findRequest(state, requestId, typeof args['secret-id'] === 'string' ? (args['secret-id'] as string) : undefined);
  const vaultAddress = resolveVault(vault, args);
  saveVault(state, vault); // persist a --vault override, if given
  console.log(`request ${requestId}`);
  console.log(`  secret: ${request.secretId}  status: ${request.status}`);
  console.log(`  requester: ${request.requesterName ?? request.requester}`);
  console.log(`  expiryBlock: ${request.expiryBlock}`);
  console.log(`  approvals: ${request.approvals.map((a) => a.member).join(', ') || '(none)'} (${request.approvals.length}/${vault.k})`);
  console.log(`  reseals: ${request.reseals.map((r) => r.member).join(', ') || '(none)'} (${request.reseals.length}/${vault.k})`);
  if (request.veto) console.log(`  vetoed by: ${request.veto.member} (terminal for this request)`);
  if (request.approvedAtBlock !== undefined) console.log(`  delay started at block ${request.approvedAtBlock}, ${request.delayBlocks} blocks`);
  if (request.releaseBlock !== undefined) console.log(`  release allowed at block ${request.releaseBlock}`);
  if (request.requestTxHash) console.log(`  request tx: ${request.requestTxHash}`);
  if (request.releaseTxHash) console.log(`  release tx: ${request.releaseTxHash}`);
  if (vaultAddress) {
    const onChain = await getRequestOnChain(rpcUrl, vaultAddress, requestId);
    console.log(`  on-chain: status=${onChain.statusName} approvals=${onChain.approvalCount} reseals=${onChain.resealCount} releaseBlock=${onChain.releaseBlock || '(not in DELAY)'} expiryBlock=${onChain.expiryBlock}`);
    if (onChain.secretId !== '0x' + bareBytes32(secretIdBytes32(vault.secretId))) {
      console.log(`  WARNING: on-chain secretId differs from the local vault's secretId`);
    }
  }
}

async function cmdRequesterReconstruct(args: Args): Promise<void> {
  const state = stateDir(args);
  const name = req(args, 'name');
  const requestId = parseRequestId(req(args, 'request'));
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const allowMockDelay = args['allow-mock-delay'] === true;
  const { vault, request } = findRequest(state, requestId, typeof args['secret-id'] === 'string' ? (args['secret-id'] as string) : undefined);
  const vaultAddress = resolveVault(vault, args);
  const id = loadIdentity(state, name);
  if (request.requester.toLowerCase() !== id.evmAddress.toLowerCase()) {
    throw new Error(`only the requester (${request.requester}) can reconstruct, not ${name}`);
  }
  if (request.status === 'VETOED') throw new Error('request was vetoed — nothing to reconstruct');
  if (request.status === 'RELEASED') throw new Error('request already released');
  if (request.status !== 'APPROVED') throw new Error(`request is ${request.status}: need APPROVED (${vault.k} approvals) first`);
  if (request.reseals.length < vault.k) throw new Error(`only ${request.reseals.length}/${vault.k} reseals collected`);
  if (allowMockDelay && vaultAddress) {
    throw new Error('--allow-mock-delay is refused when a vault is set: the contract enforces the delay on chain and the CLI will not bypass it');
  }
  // Delay enforcement + on-chain release.
  if (vaultAddress) {
    const live = await dianaStatus(rpcUrl);
    const onChain = await getRequestOnChain(rpcUrl, vaultAddress, requestId);
    if (onChain.statusName !== 'DELAY') throw new Error(`on-chain status is ${onChain.statusName}, expected DELAY`);
    if (onChain.resealCount < vault.k) throw new Error(`on-chain reseals ${onChain.resealCount}/${vault.k} — not enough to release`);
    if (live.blockNumber < onChain.releaseBlock) {
      throw new Error(`delay not over: Diana block ${live.blockNumber}, release allowed at ${onChain.releaseBlock} (${onChain.releaseBlock - live.blockNumber} blocks left)`);
    }
    console.log(`delay over: Diana block ${live.blockNumber} >= release block ${onChain.releaseBlock}. Broadcasting release()...`);
    const { txHash, blockNumber } = await broadcast(rpcUrl, id.evmPrivateKey, vaultAddress, 'release', [requestId]);
    request.releaseTxHash = txHash;
    request.releasedAtBlock = blockNumber ?? undefined;
    console.log(`  release tx: ${txHash} block ${blockNumber}`);
    const after = await getRequestOnChain(rpcUrl, vaultAddress, requestId);
    if (after.statusName !== 'RELEASED') throw new Error(`release tx landed but on-chain status is ${after.statusName}, not RELEASED`);
  } else if (request.approvedAtBlock !== undefined && !allowMockDelay) {
    const live = await dianaStatus(rpcUrl);
    const releaseBlock = request.approvedAtBlock + request.delayBlocks;
    if (live.blockNumber < releaseBlock) {
      throw new Error(`delay not over: Diana block ${live.blockNumber}, release allowed at ${releaseBlock} (${releaseBlock - live.blockNumber} blocks left)`);
    }
    console.log(`delay over: Diana block ${live.blockNumber} >= release block ${releaseBlock}.`);
  } else if (!allowMockDelay) {
    throw new Error('delay start block unknown (no vault deployed / RPC unreachable). Re-run with --allow-mock-delay to reconstruct in MOCK mode — the on-chain contract would enforce the delay.');
  } else {
    console.log('MOCK MODE: --allow-mock-delay given and no vault is set; the real contract enforces the delay on chain.');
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

async function cmdChainVault(args: Args): Promise<void> {
  const rpcUrl = opt(args, 'rpc', DIANA_RPC_URL);
  const vaultAddress = req(args, 'vault');
  const provider = new JsonRpcProvider(rpcUrl);
  const code = await provider.getCode(vaultAddress);
  const next = await nextRequestIdOnChain(rpcUrl, vaultAddress);
  console.log(`vault ${vaultAddress}`);
  console.log(`  code: ${code === '0x' ? 'NONE — no contract at this address' : `${(code.length - 2) / 2} runtime bytes`}`);
  console.log(`  nextRequestId: ${next}`);
  if (code === '0x') throw new Error('no contract code at the vault address');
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
    if (group === 'member' && cmd === 'import') return cmdMemberImport(args);
    if (group === 'owner' && cmd === 'setup') return await cmdOwnerSetup(args);
    if (group === 'requester' && cmd === 'request') return await cmdRequest(args);
    if (group === 'member' && cmd === 'list') return cmdMemberList(args);
    if (group === 'member' && cmd === 'card') return await cmdMemberCard(args);
    if (group === 'member' && cmd === 'approve') return await cmdMemberApprove(args);
    if (group === 'member' && cmd === 'veto') return await cmdMemberVeto(args);
    if (group === 'member' && cmd === 'reseal') return await cmdMemberReseal(args);
    if (group === 'requester' && cmd === 'status') return await cmdRequesterStatus(args);
    if (group === 'requester' && cmd === 'reconstruct') return await cmdRequesterReconstruct(args);
    if (group === 'chain' && cmd === 'status') return await cmdChainStatus(args);
    if (group === 'chain' && cmd === 'kem') return await cmdChainKem(args);
    if (group === 'chain' && cmd === 'vault') return await cmdChainVault(args);
    console.error(`unknown command: ${group} ${cmd ?? ''}\n${usage()}`);
    process.exitCode = 2;
  } catch (err) {
    console.error(`error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}

void main();
