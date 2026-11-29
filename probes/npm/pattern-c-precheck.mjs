// Pattern C precheck (B4): public state only — balances, pqcKeyStatus and
// EVM windows for the four throwaway test accounts. Reads
// .accounts-secrets.json the same way deploy.mjs / register-and-window.mjs
// do, and prints NO secret (only addresses, balances, statuses).
// Run: node pattern-c-precheck.mjs
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { deriveUnifiedAccount, deriveEvmAccount, fetchPqcStatus, fetchEvmWindow } from '@qorechain/sdk';

const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const EVM_RPC = 'https://evm-testnet.qore.host';
const REST = 'https://api-testnet.qore.host';
const publicClient = createPublicClient({ transport: http(EVM_RPC) });
const big = (k, v) => (typeof v === 'bigint' ? v.toString() : v);

for (const role of ['deployer', 'member0', 'member1', 'member2']) {
  const { mnemonic, cosmos } = secrets.accounts[role];
  const acc = await deriveUnifiedAccount(mnemonic);
  const evmAcc = await deriveEvmAccount(mnemonic);
  const evm = acc.evm;
  const balance = await publicClient.getBalance({ address: evm });
  const pqc = await fetchPqcStatus({ rest: REST, address: cosmos }).catch((e) => ({ error: String(e.message || e).slice(0, 200) }));
  const win = await fetchEvmWindow({ rest: REST, address: cosmos }).catch((e) => ({ error: String(e.message || e).slice(0, 200) }));
  console.log(`\n== ${role} ==`);
  console.log(`  cosmos: ${cosmos}`);
  console.log(`  evm (unified): ${evm} | evm (deriveEvmAccount): ${evmAcc.address ?? JSON.stringify(evmAcc).slice(0, 120)}`);
  console.log(`  EVM balance: ${balance.toString()} wei (${Number(balance) / 1e18} QOR)`);
  console.log(`  pqc: ${JSON.stringify(pqc, big)}`);
  console.log(`  evm window: ${JSON.stringify(win, big)}`);
}
console.log('\nlive block:', (await publicClient.getBlockNumber()).toString());
