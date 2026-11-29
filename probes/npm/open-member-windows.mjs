// Open scoped EVM windows for the 3 members, targeting the deployed vault
// only (allowedTargets = [vault], up to 16 targets). Run AFTER deploy.mjs.
// Run: node open-member-windows.mjs
import { readFileSync } from 'node:fs';
import { StargateClient } from '@cosmjs/stargate';
import {
  createClient, deriveUnifiedAccount, derivePqcCanonical,
  EthNativeSigner, openEvmWindowMsg, fetchEvmWindow,
} from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const RPC = 'https://rpc-testnet.qore.host';
const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const deployment = JSON.parse(readFileSync(new URL('./deployment.json', import.meta.url), 'utf8'));
const big = (k, v) => (typeof v === 'bigint' ? v.toString() : v);

const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: RPC, evmRpc: 'https://evm-testnet.qore.host' } });
const transport = await StargateClient.connect(RPC);
for (const role of ['member0', 'member1', 'member2']) {
  const { mnemonic, cosmos } = secrets.accounts[role];
  console.log(`\n== window for ${role} ${cosmos} -> vault ${deployment.address} ==`);
  try {
    const account = await deriveUnifiedAccount(mnemonic);
    const signer = new EthNativeSigner(account, { rest: REST });
    const base = await client.rest.get(`/cosmos/auth/v1beta1/accounts/${cosmos}`);
    const res = await signer.signAndBroadcast(transport, {
      chainId: 'qorechain-diana',
      accountNumber: BigInt(base.account.account_number),
      sequence: BigInt(base.account.sequence),
      messages: [openEvmWindowMsg({ sender: cosmos, blocks: 7200, maxTxs: 50, maxValue: '1000000000000', allowedTargets: [deployment.address] })],
      fee: { amount: [{ denom: 'uqor', amount: '40000' }], gas: '400000' },
    });
    console.log(`window tx: ${JSON.stringify(res, big)}`);
  } catch (e) {
    console.log(`window FAILED: ${String(e.message || e).slice(0, 300)}`);
  }
  const win = await fetchEvmWindow({ rest: REST, address: cosmos }).catch((e) => ({ error: String(e.message || e) }));
  console.log(`window now: ${JSON.stringify(win, big)}`);
}
await transport.disconnect();
