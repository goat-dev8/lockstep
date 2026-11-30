// Fund member1 from member0 (deployer is EMPTY — 0 uqor — so the
// deployer cannot fund; member0 holds 1.80 QOR. User-authorized 30 Nov 2026:
// fund any amount freely for testing; record every spend).
// Pattern copied from pattern-c-live.mjs cosmosBroadcast + fund-deployer.mjs.
// Secrets read transiently from .accounts-secrets.json (0600), never printed.
// Usage: node fund-m1-from-m0.mjs --amount <uqor>
//   Prints only: from, to, amount, tx hash, code. Exits non-zero on failure.
import { readFileSync } from 'node:fs';
import { StargateClient } from '@cosmjs/stargate';
import { createClient, deriveUnifiedAccount, EthNativeSigner } from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';

const args = process.argv.slice(2);
const ai = args.indexOf('--amount');
if (ai < 0 || !args[ai + 1]) { console.error('usage: node fund-m1-from-m0.mjs --amount <uqor>'); process.exit(2); }
const amount = args[ai + 1];

const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const m0 = secrets.accounts.member0;
const m1 = secrets.accounts.member1;

const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: 'https://evm-testnet.qore.host' } });
const transport = await StargateClient.connect(RPC);
const account = await deriveUnifiedAccount(m0.mnemonic);
if (account.cosmos !== m0.cosmos) throw new Error('member0 mnemonic does not derive the recorded cosmos address');
const signer = new EthNativeSigner(account, { rest: REST });
const base = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${m0.cosmos}`);
const res = await signer.signAndBroadcast(transport, {
  chainId: CHAIN_ID,
  accountNumber: BigInt(base.account.account_number),
  sequence: BigInt(base.account.sequence),
  messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { fromAddress: m0.cosmos, toAddress: m1.cosmos, amount: [{ denom: 'uqor', amount }] } }],
  fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' },
});
const hash = res?.transactionHash ?? res?.hash ?? null;
console.log(JSON.stringify({
  from: m0.cosmos, to: m1.cosmos,
  amountUqor: amount, amountQor: Number(amount) / 1e6,
  txHash: hash, code: res?.code ?? null,
  rawLog: (res?.rawLog ?? '').slice(0, 200),
}));
await transport.disconnect();
if (res?.code !== 0 && res?.code !== undefined) process.exit(1);
