// Pattern C live end-to-end, Node half (B4, 29 Nov 2026).
//
// The browser half (Playwright) generates the identity IN THE PAGE and
// exports the encrypted key file. This script takes that key file and:
//   1. funds the fresh identity from member1 via a Cosmos bank MsgSend
//      (member windows are EVM-scoped to the old vault, so EVM funding
//      from a member would be refused — the Cosmos lane has no such scope);
//   2. registers the identity's ML-DSA-87 key with proof of possession
//      (the same SDK calls the page itself runs);
//   3. verifies pqcKeyStatus via eth_call (registered, alg 1, 2592 B, PoP);
//   4. opens an unscoped EVM window for member1 and deploys a THROWAWAY
//      B4 LockstepVault (the production vault is NOT redeployed here —
//      the redeploy stays pending with the user; this vault exists only
//      so the B4 prefixed signatures have a live contract to verify
//      against, and its address is recorded in the result file);
//   5. opens an EVM window for the fresh identity;
//   6. creates a 2-of-3 secret [member0, member1, fresh identity] and a
//      request from the fresh identity on the test vault.
//
// The Playwright half then approves that request FROM THE PAGE with the
// browser identity's own key, and asserts approvalCount == 1 on chain.
//
// Usage:
//   node pattern-c-live.mjs --keyfile <path> --passphrase <pw> --out <result.json>
//   node pattern-c-live.mjs --generate <keyfile-out> --passphrase <pw> --out <result.json>
//     (--generate makes a key file in exactly the page's format, for a
//     dry run without the browser; the real E2E always uses the page's file.)
// Secrets are read transiently and never printed. Testnet only.
import { readFileSync, writeFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { StargateClient } from '@cosmjs/stargate';
import { createPublicClient, createWalletClient, http, keccak256, toHex, encodeFunctionData, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  createClient, deriveUnifiedAccount, deriveEvmAccount, derivePqcCanonical,
  EthNativeSigner, buildRegisterPqcKeyMsg, signProofOfPossession,
  openEvmWindowMsg, fetchPqcStatus, generateMnemonic,
} from '@qorechain/sdk';
import { deriveSealKeys } from '@qorechain/qoreseal';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const EVM_CHAIN = { id: 9800, name: 'qorechain-diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } };
const VAULT_ABI = parseAbi([
  'function createSecret(bytes32 secretId, address[] members, uint8 k, uint16 delayBlocks, bytes32[] shareCommits, bytes32 ciphertextHash)',
  'function request(bytes32 secretId, address requester, bytes32 reasonHash, uint256 expiryBlock) returns (uint256)',
  'function getRequest(uint256 requestId) view returns (bytes32 secretId, address requester, uint256 expiryBlock, uint256 approvalCount, uint256 resealCount, uint256 releaseBlock, uint8 status)',
  'function nextRequestId() view returns (uint256)',
]);

const args = Object.fromEntries(process.argv.slice(2).map((a, i, arr) => (a.startsWith('--') ? [a.slice(2), arr[i + 1]] : [])).filter(([k]) => k));
const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const artifact = JSON.parse(readFileSync(new URL('../../contracts/out/LockstepVault.sol/LockstepVault.json', import.meta.url), 'utf8'));
const big = (k, v) => (typeof v === 'bigint' ? v.toString() : v);
const publicClient = createPublicClient({ chain: EVM_CHAIN, transport: http(EVM_RPC) });
const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: EVM_RPC } });
const transport = await StargateClient.connect(RPC);

function decryptKeyFile(text, passphrase) {
  const kf = JSON.parse(text);
  if (kf.magic !== 'lockstep-keyfile-v1') throw new Error('not a lockstep key file');
  const salt = Buffer.from(kf.encrypted.salt, 'base64');
  const iv = Buffer.from(kf.encrypted.iv, 'base64');
  const raw = Buffer.from(kf.encrypted.ciphertext, 'base64');
  const key = pbkdf2Sync(passphrase, salt, 210_000, 32, 'sha256');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  const pt = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]);
  return { kf, secrets: JSON.parse(pt.toString('utf8')) };
}

function encryptKeyFile(identity, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(passphrase, salt, 210_000, 32, 'sha256');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const pt = Buffer.from(JSON.stringify({ mnemonic: identity.mnemonic }));
  const ct = Buffer.concat([cipher.update(pt), cipher.final(), cipher.getAuthTag()]);
  const b64 = (b) => Buffer.from(b).toString('base64');
  return {
    magic: 'lockstep-keyfile-v1',
    createdAt: new Date().toISOString(),
    evmAddress: identity.evmAddress,
    mlDsaPublicKey: b64(identity.mlDsaPublicKey),
    kemPublicKey: b64(identity.seal.mlkemPublicKey),
    x25519PublicKey: b64(identity.seal.x25519PublicKey),
    encrypted: { salt: b64(salt), iv: b64(iv), ciphertext: b64(ct) },
  };
}

async function cosmosBroadcast(mnemonic, cosmos, messages) {
  const account = await deriveUnifiedAccount(mnemonic);
  const signer = new EthNativeSigner(account, { rest: REST });
  const base = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${cosmos}`);
  return signer.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(base.account.account_number),
    sequence: BigInt(base.account.sequence),
    messages,
    fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' },
  });
}

async function evmSend(evmPrivateKey, to, data, gas) {
  const account = privateKeyToAccount(evmPrivateKey);
  const wallet = createWalletClient({ chain: EVM_CHAIN, transport: http(EVM_RPC), account });
  const hash = await wallet.sendTransaction({ to, data, gas });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`EVM tx ${hash} reverted`);
  return { hash, blockNumber: receipt.blockNumber.toString(), gasUsed: receipt.gasUsed.toString() };
}

const out = { chain: 'qorechain-diana', evmChainId: 9800, steps: {} };
let mnemonic;
let keyfilePath = args.keyfile;
if (args.generate) {
  mnemonic = generateMnemonic();
  const acc = await deriveUnifiedAccount(mnemonic);
  const seal = deriveSealKeys({ mnemonic });
  const pqc = derivePqcCanonical(acc.cosmos, mnemonic);
  const identity = { mnemonic, cosmos: acc.cosmos, evmAddress: acc.evm, mlDsaPublicKey: pqc.publicKey, seal };
  const kf = encryptKeyFile(identity, args.passphrase);
  writeFileSync(args.generate, JSON.stringify(kf, null, 2));
  console.log(`generated key file: ${args.generate} (identity ${acc.cosmos} / ${acc.evm})`);
  keyfilePath = args.generate;
}
if (!keyfilePath || !args.passphrase || !args.out) {
  console.error('usage: node pattern-c-live.mjs --keyfile <path> --passphrase <pw> --out <result.json>');
  console.error('       node pattern-c-live.mjs --generate <keyfile-out> --passphrase <pw> --out <result.json>');
  process.exit(2);
}
const { kf, secrets: kfSecrets } = decryptKeyFile(readFileSync(keyfilePath, 'utf8'), args.passphrase);
mnemonic = kfSecrets.mnemonic;
const fresh = await deriveUnifiedAccount(mnemonic);
const freshSeal = deriveSealKeys({ mnemonic });
const freshPqc = derivePqcCanonical(fresh.cosmos, mnemonic);
console.log(`fresh identity: ${fresh.cosmos} / ${fresh.evm} (key file evm matches: ${kf.evmAddress.toLowerCase() === fresh.evm.toLowerCase()})`);
out.fresh = { cosmos: fresh.cosmos, evm: fresh.evm, kemPubkeyHash: keccak256(toHex(freshSeal.mlkemPublicKey)) };

// 1. Fund from member1 via Cosmos bank MsgSend (1.0 QOR — covers the two
// Cosmos fees plus the fresh identity's EVM gas for card + approve).
// (member0's bank balance is down to ~0.8 QOR after the earlier runs.)
// Idempotent: skip when the fresh identity already holds >= 0.5 QOR.
{
  const bal = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${fresh.cosmos}`).then((r) => r.json());
  const held = Number((bal.balances ?? []).find((c) => c.denom === 'uqor')?.amount ?? 0);
  console.log(`fresh bank balance: ${held} uqor`);
  if (held < 500000) {
    const m0 = secrets.accounts.member1;
    const res = await cosmosBroadcast(m0.mnemonic, m0.cosmos, [
      { typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { fromAddress: m0.cosmos, toAddress: fresh.cosmos, amount: [{ denom: 'uqor', amount: '1000000' }] } },
    ]);
    console.log('fund tx:', JSON.stringify(res, big).slice(0, 300));
    out.steps.fund = res;
  } else {
    console.log('fresh identity already funded — skipping MsgSend.');
    out.steps.fund = { skipped: true, heldUqor: held };
  }
}
// 2. Register the fresh ML-DSA-87 key with PoP.
// Idempotent: "already registered" means a previous run did it — verify
// and continue (the chain charges no fee for the rejected duplicate).
{
  const pop = signProofOfPossession({ chainId: CHAIN_ID, account: fresh.cosmos, keypair: freshPqc });
  const msg = buildRegisterPqcKeyMsg(fresh.cosmos, { pqcKeypair: freshPqc, proofOfPossession: pop });
  let res;
  try {
    res = await cosmosBroadcast(mnemonic, fresh.cosmos, [msg]);
  } catch (e) {
    if (/already registered/i.test(String(e?.message ?? e))) {
      console.log('register: already registered on a previous run — continuing.');
      res = { skipped: true, reason: 'already registered' };
    } else throw e;
  }
  console.log('register tx:', JSON.stringify(res, big).slice(0, 300));
  out.steps.register = res;
}
// 3. Verify pqcKeyStatus via eth_call.
{
  const st = await fetchPqcStatus({ rest: REST, address: fresh.cosmos });
  console.log('pqc status:', JSON.stringify(st, big).slice(0, 200));
  out.steps.pqcStatus = st;
  if (!st.registered || st.algorithmId !== 1 || !st.possessionProven) throw new Error('fresh identity PQC key NOT registered+PoP — aborting');
  const raw = await publicClient.readContract({
    address: '0x0000000000000000000000000000000000000a02',
    abi: parseAbi(['function pqcKeyStatus(address) view returns (bool registered, uint8 algorithmId, bytes pubkey, bool possessionProven)']),
    functionName: 'pqcKeyStatus', args: [fresh.evm],
  });
  console.log('precompile pqcKeyStatus:', { registered: raw[0], algorithmId: raw[1], pubkeyBytes: (raw[2].length - 2) / 2, possessionProven: raw[3] });
  if (!raw[0] || raw[1] !== 1 || (raw[2].length - 2) / 2 !== 2592 || !raw[3]) throw new Error('precompile check failed');
}
// 4. Unscoped EVM window for member1, then deploy the throwaway B4 vault.
const m0evm = await deriveEvmAccount(secrets.accounts.member1.mnemonic);
const m0wallet = createWalletClient({ chain: EVM_CHAIN, transport: http(EVM_RPC), account: privateKeyToAccount(`0x${Buffer.from(m0evm.privateKey).toString('hex')}`) });
{
  const res = await cosmosBroadcast(secrets.accounts.member1.mnemonic, secrets.accounts.member1.cosmos, [
    openEvmWindowMsg({ sender: secrets.accounts.member1.cosmos, blocks: 7200, maxTxs: 50, maxValue: '1000000000000' }),
  ]);
  console.log('member1 unscoped window tx:', JSON.stringify(res, big).slice(0, 200));
  out.steps.member0Window = res;
}
let testVault;
{
  const hash = await m0wallet.deployContract({ abi: artifact.abi, bytecode: artifact.bytecode.object, gas: 2_500_000n }); // Diana floors gasUsed at 50% of the limit — keep the limit tight
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success' || !receipt.contractAddress) throw new Error(`test vault deploy failed: ${hash}`);
  testVault = receipt.contractAddress;
  console.log(`test vault deployed: ${testVault} (tx ${hash}, block ${receipt.blockNumber}) — THROWAWAY, not the production vault`);
  out.testVault = { address: testVault, deployTx: hash, blockNumber: receipt.blockNumber.toString() };
}
// 5. EVM window for the fresh identity.
{
  const res = await cosmosBroadcast(mnemonic, fresh.cosmos, [
    openEvmWindowMsg({ sender: fresh.cosmos, blocks: 7200, maxTxs: 50, maxValue: '1000000000000' }),
  ]);
  console.log('fresh window tx:', JSON.stringify(res, big).slice(0, 200));
  out.steps.freshWindow = res;
}
// 6. Secret (2-of-3: member0, member1, fresh) + request from the fresh identity.
// m0evm is member1 (funder/deployer); member0 joins as a member only.
const member0evm = await deriveEvmAccount(secrets.accounts.member0.mnemonic);
const freshEvm = await deriveEvmAccount(mnemonic);
const secretId = keccak256(toHex(`lockstep-pattern-c-${Date.now()}`));
const members = [member0evm.address, m0evm.address, freshEvm.address];
{
  const data = encodeFunctionData({
    abi: VAULT_ABI, functionName: 'createSecret',
    args: [secretId, members, 2, 10, [keccak256(toHex('share-0')), keccak256(toHex('share-1')), keccak256(toHex('share-2'))], keccak256(toHex('pattern-c-ciphertext'))],
  });
  const r = await evmSend(`0x${Buffer.from(m0evm.privateKey).toString('hex')}`, testVault, data, 1_500_000n);
  console.log('createSecret tx:', r.hash, 'block', r.blockNumber);
  out.steps.createSecret = { ...r, secretId, members };
}
let requestId;
{
  const block = await publicClient.getBlockNumber();
  const data = encodeFunctionData({
    abi: VAULT_ABI, functionName: 'request',
    args: [secretId, freshEvm.address, keccak256(toHex('pattern-c-reason')), block + 500n],
  });
  const r = await evmSend(`0x${Buffer.from(m0evm.privateKey).toString('hex')}`, testVault, data, 1_000_000n);
  console.log('request tx:', r.hash, 'block', r.blockNumber);
  const next = await publicClient.readContract({ address: testVault, abi: VAULT_ABI, functionName: 'nextRequestId' });
  requestId = Number(next) - 1;
  console.log('requestId:', requestId);
  out.steps.request = { ...r, requestId, requester: freshEvm.address };
}
out.secretId = secretId;
out.requestId = requestId;
out.memberIdx = 2;
out.members = members;
writeFileSync(args.out, JSON.stringify(out, big, 2));
console.log(`wrote ${args.out}`);
transport.disconnect();
