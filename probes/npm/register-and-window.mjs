// Step 2 (after faucet funding): register each test account's ML-DSA-87 key
// WITH proof of possession and open the deployer's UNSCOPED EVM window
// (contract creation is refused under allowedTargets, so the deploy window
// must be unscoped). Member windows (scoped to the vault) are opened by
// open-member-windows.mjs after the deploy.
// Signer path (settled 29 Nov after two wrong turns — recorded here so nobody
// repeats them):
//  - deriveNativeAccount derives a DIFFERENT (coin-118) address than the
//    unified eth-native account. Do not use it.
//  - directSignerFromPrivateKey(EVM key, 'qor') derives a ripemd160 Cosmos
//    address, not the keccak EVM bytes. Do not use it.
//  - The unified account is ONE identity (cosmos address = bech32 of the EVM
//    address bytes) and is signed with EthNativeSigner + StargateClient,
//    exactly as in the SDK EVM guide's first example.
// Run: node register-and-window.mjs
// Expected without funding: "account does not exist on chain" — the funding
// gate (see PROBES.md P0.1). With funding: code 0 + tx hashes.
import { readFileSync } from 'node:fs';
import { StargateClient } from '@cosmjs/stargate';
import {
  createClient, deriveUnifiedAccount, derivePqcCanonical,
  EthNativeSigner, buildRegisterPqcKeyMsg, signProofOfPossession,
  openEvmWindowMsg, fetchPqcStatus, fetchEvmWindow,
} from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const big = (k, v) => (typeof v === 'bigint' ? v.toString() : v);

const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: 'https://evm-testnet.qore.host' } });
const transport = await StargateClient.connect(RPC);

async function broadcast(role, messages) {
  const { mnemonic, cosmos } = secrets.accounts[role];
  const account = await deriveUnifiedAccount(mnemonic);
  const signer = new EthNativeSigner(account, { rest: REST });
  const base = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${cosmos}`);
  const res = await signer.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(base.account.account_number),
    sequence: BigInt(base.account.sequence),
    messages,
    fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' },
  });
  return res;
}

for (const role of ['deployer', 'member0', 'member1', 'member2']) {
  const { mnemonic, cosmos } = secrets.accounts[role];
  console.log(`\n== register ${role} ${cosmos} ==`);
  try {
    const account = await deriveUnifiedAccount(mnemonic);
    const pqcKeypair = derivePqcCanonical(account.cosmos, mnemonic);
    const pop = signProofOfPossession({ chainId: CHAIN_ID, account: cosmos, keypair: pqcKeypair });
    const msg = buildRegisterPqcKeyMsg(cosmos, { pqcKeypair, proofOfPossession: pop });
    const res = await broadcast(role, [msg]);
    console.log(`register tx: ${JSON.stringify(res, big)}`);
  } catch (e) {
    console.log(`register FAILED: ${String(e.message || e).slice(0, 300)}`);
  }
  const pqc = await fetchPqcStatus({ rest: REST, address: cosmos }).catch((e) => ({ error: String(e.message || e) }));
  console.log(`pqc status now: ${JSON.stringify(pqc)}`);
}

{
  const role = 'deployer';
  const { cosmos } = secrets.accounts[role];
  console.log(`\n== open unscoped EVM window for ${role} ==`);
  try {
    const msg = openEvmWindowMsg({ sender: cosmos, blocks: 7200, maxTxs: 50, maxValue: '1000000000000' });
    const res = await broadcast(role, [msg]);
    console.log(`window tx: ${JSON.stringify(res, big)}`);
  } catch (e) {
    console.log(`window FAILED: ${String(e.message || e).slice(0, 300)}`);
  }
  const win = await fetchEvmWindow({ rest: REST, address: cosmos }).catch((e) => ({ error: String(e.message || e) }));
  console.log(`window now: ${JSON.stringify(win, big)}`);
}
await transport.disconnect();
