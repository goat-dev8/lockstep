// Open ONLY the deployer's UNSCOPED EVM window (contract creation is
// refused under allowedTargets, so the deploy window must be unscoped).
// Split out of register-and-window.mjs so a redeploy does not re-register
// the members' PQC keys. Same signer path (unified account +
// EthNativeSigner + StargateClient). Run BEFORE deploy.mjs when the
// deployer's window has expired (fetchEvmWindow: found false / live false).
// The deployer is the funded seed-derived owner account: its seed is read
// TRANSIENTLY from ~/workspace/user/files/env.txt (seed=) into memory
// only — never printed, never written to disk. (The throwaway "deployer"
// in .accounts-secrets.json was never funded and is NOT the deployer.)
// Run: node open-deployer-window.mjs
import { readFileSync } from 'node:fs';
import { StargateClient } from '@cosmjs/stargate';
import {
  createClient, deriveUnifiedAccount,
  EthNativeSigner, openEvmWindowMsg, fetchEvmWindow,
} from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const big = (k, v) => (typeof v === 'bigint' ? v.toString() : v);
const envTxt = readFileSync(`${process.env.HOME}/workspace/user/files/env.txt`, 'utf8');
const seed = envTxt.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!seed) throw new Error('no seed= in env.txt');

const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: 'https://evm-testnet.qore.host' } });
const transport = await StargateClient.connect(RPC);

const role = 'deployer';
const account = await deriveUnifiedAccount(seed);
const cosmos = account.cosmos;
console.log(`== open unscoped EVM window for ${role} ${cosmos} ==`);
const signer = new EthNativeSigner(account, { rest: REST });
const base = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${cosmos}`);
const res = await signer.signAndBroadcast(transport, {
  chainId: CHAIN_ID,
  accountNumber: BigInt(base.account.account_number),
  sequence: BigInt(base.account.sequence),
  messages: [openEvmWindowMsg({ sender: cosmos, blocks: 7200, maxTxs: 50, maxValue: '1000000000000' })],
  fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' },
});
console.log(`window tx: ${JSON.stringify(res, big)}`);
const win = await fetchEvmWindow({ rest: REST, address: cosmos }).catch((e) => ({ error: String(e.message || e) }));
console.log(`window now: ${JSON.stringify(win, big)}`);
await transport.disconnect();
