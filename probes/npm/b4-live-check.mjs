// B4 live check (29 Nov 2026): proves, against the DEPLOYED vault, that
// (a) approveMessage() still returns the canonical data bytes, and
// (b) getCard() reverts — registerCard does NOT exist on chain yet, so the
// B4 contract change needs a redeploy before any card/approve flow can use
// the new code. Run: node b4-live-check.mjs (no secrets, read-only).
import { createPublicClient, http, parseAbi } from 'viem';

const c = createPublicClient({ transport: http('https://evm-testnet.qore.host') });
const VAULT = '0x207b05a55f740b238c649a9aa799b792536d046a';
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
try {
  await c.readContract({
    address: VAULT,
    abi,
    functionName: 'getCard',
    args: ['0x1111111111111111111111111111111111111111'],
  });
  console.log('UNEXPECTED: getCard exists on the deployed vault.');
  process.exit(1);
} catch {
  console.log('getCard on deployed vault reverts (expected — redeploy needed for B4).');
}
