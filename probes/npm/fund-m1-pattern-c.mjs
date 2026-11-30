// Top up the pattern-c funder (member1) from member2 + member0.
// Background: pattern-c-live.mjs funds its fresh identity from
// secrets.accounts.member1 (local var `m0`) — 1,000,000 uqor + 40,000 fee —
// then member1 also pays the unscoped window fee, the throwaway-vault
// deploy (~1.9M gas) and createSecret+request. Total need ≈ 1.38 QOR.
// Member1 held 0.28179 after the #15 cycle (it was 34,290 uqor before the
// #15 top-up — that is the "member0 / 34290" figure in the redesign report:
// the report names the script variable m0, which IS accounts.member1).
// Live member0 (qor1xwuh...) held 0.862678 — never drained.
//   m2 -> m1 750,000 uqor; m0 -> m1 450,000 uqor (two txs, 40,000 fee each).
// User-authorized 30 Nov 2026: funding open; record every spend.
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
  const out = { from: fromRole, fromCosmos: from.cosmos, to: toRole, toCosmos: to.cosmos, amountUqor, amountQor: amountUqor / 1e6, txHash: res?.transactionHash ?? res?.hash ?? null, code: res?.code ?? null };
  console.log(JSON.stringify(out));
  if (res?.code !== 0 && res?.code !== undefined) throw new Error(`send ${fromRole}->${toRole} failed code ${res?.code}`);
  return out;
}

await send('member2', 'member1', 750000);
await send('member0', 'member1', 450000);
await transport.disconnect();
