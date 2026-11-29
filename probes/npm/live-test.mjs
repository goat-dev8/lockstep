// Live attack tests on Diana (after deploy + member windows).
// Every write is a RAW EVM tx with explicit gas (no pre-simulation), so a
// reverted attack lands on chain with a tx hash and status 0 — the revert
// hash is the evidence. Happy-path txs must land with status 1.
// Signatures are REAL ML-DSA-87: each member signs the exact message bytes
// read from the vault's own view functions, with its canonical key.
// B4: the signed bytes are the *SignedMessage views (QoreX signArbitrary
// prefix + data) — the vault verifies prefixed bytes only.
// Run: node live-test.mjs   (writes live-test-results.json)
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, keccak256, toHex, encodeFunctionData, decodeEventLog } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mldsa87 } from '@qorechain/pqc';
import { deriveEvmAccount, derivePqcCanonical, deriveUnifiedAccount } from '@qorechain/sdk';

const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN = { id: 9800, name: 'qorechain-diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } };
const GAS = 1_000_000n;

const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
// The 'deployer' role in this probe is the funded seed-derived owner
// account (same account that deployed the vault) — it acts only as a
// NON-MEMBER attacker whose signature must fail verification. Its seed
// is read TRANSIENTLY from env.txt into memory only, never printed.
// (The throwaway "deployer" in .accounts-secrets.json was never funded
// and cannot broadcast, so it cannot play the attacker role.)
const envTxt = readFileSync(`${process.env.HOME}/workspace/user/files/env.txt`, 'utf8');
const deployerMnemonic = envTxt.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!deployerMnemonic) throw new Error('no seed= in env.txt');
const mnemonics = { deployer: deployerMnemonic, member0: secrets.accounts.member0.mnemonic, member1: secrets.accounts.member1.mnemonic, member2: secrets.accounts.member2.mnemonic };
const deployment = JSON.parse(readFileSync(new URL('./deployment.json', import.meta.url), 'utf8'));
const artifact = JSON.parse(readFileSync(new URL('../../contracts/out/LockstepVault.sol/LockstepVault.json', import.meta.url), 'utf8'));
const ABI = artifact.abi;
const VAULT = deployment.address;

const publicClient = createPublicClient({ chain: CHAIN, transport: http(EVM_RPC) });
const results = { vault: VAULT, chain: 'qorechain-diana', evmChainId: 9800, steps: [] };
function log(step, ok, detail) { results.steps.push({ step, ok, ...detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${step} ${JSON.stringify(detail)}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitBlock(n) { for (;;) { const b = await publicClient.getBlockNumber(); if (b >= n) return b; await sleep(2000); } }

const wallets = {};
for (const role of ['deployer', 'member0', 'member1', 'member2']) {
  const evm = await deriveEvmAccount(mnemonics[role]);
  const account = privateKeyToAccount(`0x${Buffer.from(evm.privateKey).toString('hex')}`);
  wallets[role] = createWalletClient({ chain: CHAIN, transport: http(EVM_RPC), account });
}
const addrs = {
  member0: wallets.member0.account.address,
  member1: wallets.member1.account.address,
  member2: wallets.member2.account.address,
  deployer: wallets.deployer.account.address,
  requester: wallets.member0.account.address,
};
async function mlDsa(role) {
  const u = await deriveUnifiedAccount(mnemonics[role]);
  return derivePqcCanonical(u.cosmos, mnemonics[role]);
}
const pqcKeys = {};
for (const role of ['member0', 'member1', 'member2', 'deployer']) pqcKeys[role] = await mlDsa(role);

async function send(role, functionName, args, expectRevert = false) {
  const data = encodeFunctionData({ abi: ABI, functionName, args });
  const hash = await wallets[role].sendTransaction({ to: VAULT, data, gas: GAS });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const ok = expectRevert ? receipt.status === 'reverted' : receipt.status === 'success';
  return { hash, status: receipt.status, blockNumber: receipt.blockNumber.toString(), gasUsed: receipt.gasUsed.toString(), ok };
}
async function read(functionName, args = []) {
  return publicClient.readContract({ address: VAULT, abi: ABI, functionName, args });
}
// Re-runnable: parse the sequential requestId out of the RequestOpened
// event in the request tx receipt instead of assuming 0,1,2,3 (a crashed
// run leaves requests behind, so ids shift on the next run).
async function requestIdFromTx(hash) {
  const receipt = await publicClient.getTransactionReceipt({ hash });
  for (const log of receipt.logs) {
    try {
      const d = decodeEventLog({ abi: ABI, data: log.data, topics: log.topics });
      if (d.eventName === 'RequestOpened') return d.args.requestId;
    } catch { /* not a vault log */ }
  }
  throw new Error(`no RequestOpened event in ${hash}`);
}
async function approve(role, memberIdx, requestId) {
  const msg = await read('approveSignedMessage', [requestId]);
  const sig = mldsa87.sign(pqcKeys[role].secretKey, Buffer.from(msg.slice(2), 'hex'));
  return send(role, 'approve', [requestId, memberIdx, `0x${Buffer.from(sig).toString('hex')}`]);
}
async function veto(role, memberIdx, requestId) {
  const msg = await read('vetoSignedMessage', [requestId]);
  const sig = mldsa87.sign(pqcKeys[role].secretKey, Buffer.from(msg.slice(2), 'hex'));
  return send(role, 'veto', [requestId, memberIdx, `0x${Buffer.from(sig).toString('hex')}`]);
}
async function reseal(role, memberIdx, requestId, envelopeHash) {
  const msg = await read('resealSignedMessage', [requestId, memberIdx, envelopeHash]);
  const sig = mldsa87.sign(pqcKeys[role].secretKey, Buffer.from(msg.slice(2), 'hex'));
  return send(role, 'resealCommit', [requestId, memberIdx, envelopeHash, `0x${Buffer.from(sig).toString('hex')}`]);
}

// 0. Live PoP proof: pqcKeyStatus for each member must read registered + PoP.
for (const role of ['member0', 'member1', 'member2']) {
  const st = await publicClient.readContract({
    address: '0x0000000000000000000000000000000000000a02', abi: [{ name: 'pqcKeyStatus', type: 'function', stateMutability: 'view', inputs: [{ name: 'account', type: 'address' }], outputs: [{ type: 'bool' }, { type: 'uint8' }, { type: 'bytes' }, { type: 'bool' }] }],
    functionName: 'pqcKeyStatus', args: [addrs[role]],
  });
  const [registered, algo, pk, pop] = st;
  log(`pqcKeyStatus ${role} (live precompile)`, registered && algo === 1 && pk.length === 2592 * 2 + 2 && pop, { registered, algo, pkLen: (pk.length - 2) / 2, possessionProven: pop });
}

// Fresh secret per run (re-runnable after a crash: createSecret with a
// reused secretId would revert SecretExists).
const secretId = keccak256(toHex(`lockstep-live-secret-${Date.now()}`));
results.secretId = secretId;
console.log(`secretId: ${secretId}`);
const members = [addrs.member0, addrs.member1, addrs.member2].map((a) => a.toLowerCase());
const commits = [keccak256(toHex('live-share-0')), keccak256(toHex('live-share-1')), keccak256(toHex('live-share-2'))];
const ciphertextHash = keccak256(toHex('live-ciphertext-sandbox-credential'));

// 1. createSecret (deployer)
let r = await send('deployer', 'createSecret', [secretId, members, 2, 10, commits, ciphertextHash]);
log('createSecret', r.ok, r);

// 2. request 0 (requester = member0), expiry +100 blocks
const b0 = await publicClient.getBlockNumber();
r = await send('member0', 'request', [secretId, addrs.requester, keccak256(toHex('live-reason')), b0 + 100n]);
const req0 = await requestIdFromTx(r.hash);
log('request#0', r.ok, { ...r, requestId: req0.toString() });

// 3. approve m0 + m1 (real ML-DSA) -> DELAY
r = await approve('member0', 0, req0); log('approve#0 m0', r.ok, r);
r = await approve('member1', 1, req0); log('approve#0 m1 (k reached)', r.ok, r);
let req = await read('getRequest', [req0]);
log('request#0 in DELAY', req[6] === 1, { status: req[6], releaseBlock: req[5].toString() });

// 4. ATTACK: duplicate approval by m0 -> must revert on chain
{
  const dup = await (async () => {
    const msg = await read('approveSignedMessage', [req0]);
    const sig = mldsa87.sign(pqcKeys.member0.secretKey, Buffer.from(msg.slice(2), 'hex'));
    return send('member0', 'approve', [req0, 0, `0x${Buffer.from(sig).toString('hex')}`], true);
  })();
  log('ATTACK duplicate approval reverts', dup.ok, dup);
}
// 5. ATTACK: non-member (deployer) signature as memberIdx 0 -> must revert
{
  const msg = await read('approveSignedMessage', [req0]);
  const sig = mldsa87.sign(pqcKeys.deployer.secretKey, Buffer.from(msg.slice(2), 'hex'));
  const atk = await send('deployer', 'approve', [req0, 0, `0x${Buffer.from(sig).toString('hex')}`], true);
  log('ATTACK non-member approval reverts', atk.ok, atk);
}
// 6. ATTACK: release with k-1 — new request#1, one approval only
const b1 = await publicClient.getBlockNumber();
r = await send('member0', 'request', [secretId, addrs.requester, keccak256(toHex('r2')), b1 + 100n]);
const req1 = await requestIdFromTx(r.hash);
log('request#1', r.ok, { ...r, requestId: req1.toString() });
r = await approve('member0', 0, req1); log('approve#1 m0 (k-1)', r.ok, r);
r = await send('member0', 'release', [req1], true);
log('ATTACK release with k-1 reverts', r.ok, r);

// 7. Veto in delay by m2 on req0 -> VETOED; release must revert
r = await veto('member2', 2, req0); log('veto#0 m2 in delay', r.ok, r);
req = await read('getRequest', [req0]);
log('request#0 VETOED', req[6] === 3, { status: req[6] });
r = await send('member0', 'release', [req0], true);
log('ATTACK release after veto reverts', r.ok, r);

// 8. New request#2 after veto -> approve m0+m2 -> reseal x2 -> release
const b2 = await publicClient.getBlockNumber();
r = await send('member0', 'request', [secretId, addrs.requester, keccak256(toHex('r3')), b2 + 100n]);
const req2 = await requestIdFromTx(r.hash);
log('request#2 (after veto)', r.ok, { ...r, requestId: req2.toString() });
r = await approve('member0', 0, req2); log('approve#2 m0', r.ok, r);
r = await approve('member2', 2, req2); log('approve#2 m2', r.ok, r);
req = await read('getRequest', [req2]);
const releaseBlock = req[5];
// 8a. ATTACK: release before delay -> revert
r = await send('member0', 'release', [req2], true);
log('ATTACK release before delay reverts', r.ok, r);
// 8b. ATTACK: reseal with forged sig (m0 signs m2's reseal) -> revert
{
  const env = keccak256(toHex('env-m2'));
  const msg = await read('resealSignedMessage', [req2, 2, env]);
  const sig = mldsa87.sign(pqcKeys.member0.secretKey, Buffer.from(msg.slice(2), 'hex'));
  const atk = await send('member0', 'resealCommit', [req2, 2, env, `0x${Buffer.from(sig).toString('hex')}`], true);
  log('ATTACK forged reseal reverts', atk.ok, atk);
}
// 8c. ATTACK: reseal by non-approver m1 -> revert
{
  const env = keccak256(toHex('env-m1'));
  const msg = await read('resealSignedMessage', [req2, 1, env]);
  const sig = mldsa87.sign(pqcKeys.member1.secretKey, Buffer.from(msg.slice(2), 'hex'));
  const atk = await send('member1', 'resealCommit', [req2, 1, env, `0x${Buffer.from(sig).toString('hex')}`], true);
  log('ATTACK reseal by non-approver reverts', atk.ok, atk);
}
// 8d. real reseals x2, wait for delay, release
r = await reseal('member0', 0, req2, keccak256(toHex('env-m0'))); log('reseal#2 m0', r.ok, r);
r = await reseal('member2', 2, req2, keccak256(toHex('env-m2'))); log('reseal#2 m2', r.ok, r);
await waitBlock(releaseBlock);
r = await send('member0', 'release', [req2]);
log('release#2 after delay + k reseals', r.ok, r);
req = await read('getRequest', [req2]);
log('request#2 RELEASED', req[6] === 2, { status: req[6] });
// 9. ATTACK: veto after release -> revert
{
  const msg = await read('vetoSignedMessage', [req2]);
  const sig = mldsa87.sign(pqcKeys.member1.secretKey, Buffer.from(msg.slice(2), 'hex'));
  const atk = await send('member1', 'veto', [req2, 1, `0x${Buffer.from(sig).toString('hex')}`], true);
  log('ATTACK veto after release reverts', atk.ok, atk);
}
// 10. ATTACK: expired request — open req3 with expiry block+20, wait it out
{
  const b3 = await publicClient.getBlockNumber();
  r = await send('member0', 'request', [secretId, addrs.requester, keccak256(toHex('r4')), b3 + 20n]);
  const req3 = await requestIdFromTx(r.hash);
  log('request#3 (short expiry)', r.ok, { ...r, requestId: req3.toString() });
  await waitBlock(b3 + 21n);
  const msg = await read('approveSignedMessage', [req3]);
  const sig = mldsa87.sign(pqcKeys.member0.secretKey, Buffer.from(msg.slice(2), 'hex'));
  const atk = await send('member0', 'approve', [req3, 0, `0x${Buffer.from(sig).toString('hex')}`], true);
  log('ATTACK expired request approval reverts', atk.ok, atk);
}

writeFileSync(new URL('./live-test-results.json', import.meta.url), JSON.stringify(results, null, 2));
const passed = results.steps.filter((s) => s.ok).length;
console.log(`\nLIVE RESULT: ${passed}/${results.steps.length} steps passed`);
