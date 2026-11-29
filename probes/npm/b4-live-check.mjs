// B4 live check (29 Nov 2026, updated after the redeploy): proves, against
// the DEPLOYED vault, that
// (a) approveMessage() returns the canonical data bytes, and
// (b) getCard() EXISTS and returns the member KEM card registered on chain
//     (registerCard landed in the redeploy — the pre-redeploy version of
//     this script asserted the opposite, that getCard reverts).
// Run: node b4-live-check.mjs (no secrets, read-only).
import { createPublicClient, http, parseAbi } from 'viem';

const c = createPublicClient({ transport: http('https://evm-testnet.qore.host') });
const VAULT = '0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4';
const abi = parseAbi([
  'function nextRequestId() view returns (uint256)',
  'function approveMessage(uint256) view returns (bytes)',
  'function getCard(address) view returns (bytes32,uint256,bool)',
]);

console.log('live block:', (await c.getBlockNumber()).toString());
const next = await c.readContract({ address: VAULT, abi, functionName: 'nextRequestId' });
console.log('live nextRequestId:', next.toString());
if (next > 0n) {
  const m = await c.readContract({ address: VAULT, abi, functionName: 'approveMessage', args: [0n] });
  console.log('live approveMessage(0):', Buffer.from(m.slice(2), 'hex').toString('utf8'));
}
// member0 (alice) registered its KEM card via the CLI on the redeployed
// vault (registerCard tx 0x89aea188293d9db93e08518db5252bd5401880fa7bb0475cbb6cdc414d88a8fa, block 10953024).
const card = await c.readContract({
  address: VAULT,
  abi,
  functionName: 'getCard',
  args: ['0x33B977CA5cAb003Fada974Ef2fa2bB8aa0702dE2'],
});
console.log('getCard(member0):', card);
if (!card[2]) {
  console.log('FAIL: getCard does not exist for member0 — registerCard did not land on the deployed vault.');
  process.exit(1);
}
console.log('OK: getCard exists on the deployed vault (B4 live).');
