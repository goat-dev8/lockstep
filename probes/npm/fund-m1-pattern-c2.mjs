// Round-2 top-up for the pattern-c re-run (member1 pays the throwaway
// deploy + createSecret + request; Diana checks balance against the GAS
// LIMIT x gasPrice, so headroom must cover a spike to ~200 gwei).
//   m0 -> m1 200,000 uqor; m2 -> m1 200,000 uqor (two txs, 40,000 fee each).
// m1: 0.40179 -> 0.80179. User-authorized 30 Nov 2026; record every spend.
// Secrets read transiently from .accounts-secrets.json (0600), never printed.
import { readFileSync } from 'node:fs';
import { StargateClient } from '@cosmjs/stargate';
import { createClient, deriveUnifiedAccount, EthNativeSigner } from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';

const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: 'https://evm-testnet.qore.host' } });
const transport = await StargateClient.connect(RPC);

async function send(fromRole, toRole, amountUqor) {
  const from = secrets.accounts[fromRole];
  const to = secrets.accounts[toRole];
  const account = await deriveUnifiedAccount(from.mnemonic);
  if (account.cosmos !== from.cosmos) throw new Error(`${fromRole} mnemonic does not derive the recorded cosmos address`);
  const signer = new EthNativeSigner(account, { rest: REST });
  const base = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${from.cosmos}`);
  const res = await signer.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(base.account.account_number),
    sequence: BigInt(base.account.sequence),
    messages: [{ typeUrl: '/cosmos.bank.v1beta1.MsgSend', value: { fromAddress: from.cosmos, toAddress: to.cosmos, amount: [{ denom: 'uqor', amount: String(amountUqor) }] } }],
    fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' },
  });
  console.log(JSON.stringify({ from: fromRole, to: toRole, amountUqor, amountQor: amountUqor / 1e6, txHash: res?.transactionHash ?? res?.hash ?? null, code: res?.code ?? null }));
  if (res?.code !== 0 && res?.code !== undefined) throw new Error(`send ${fromRole}->${toRole} failed code ${res?.code}`);
}

await send('member0', 'member1', 200000);
await send('member2', 'member1', 200000);
await transport.disconnect();
