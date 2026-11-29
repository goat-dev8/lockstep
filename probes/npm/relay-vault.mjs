// Relayer for B4 Pattern A (29 Nov 2026): submits a member's ML-DSA-87
// signature to the LockstepVault from the funded relayer EVM account, so a
// QoreX signArbitrary signature ends in an on-chain tx hash + event.
//
// The relayer can censor but never forge: the vault verifies the member's
// own signature (pqcVerify + PoP) over the prefixed bytes. The member
// signs in QoreX (or the CLI); this script only broadcasts.
//
// Usage (from ~/workspace/qorechain-friend/lockstep/probes/npm):
//   node relay-vault.mjs approve <vault0x> <requestId> <memberIdx> <sigHex0x>
//   node relay-vault.mjs veto <vault0x> <requestId> <memberIdx> <sigHex0x>
//   node relay-vault.mjs registerCard <vault0x> <member0x> <kemHash0x> <sigHex0x>
// The relayer key is read transiently from ~/workspace/user/files/env.txt
// (seed=) and never printed. Testnet only (qorechain-diana). Exit 0 only
// when the receipt status is success.
import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, parseAbi } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';

const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN = { id: 9800, name: 'qorechain-diana', nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 }, rpcUrls: { default: { http: [EVM_RPC] } } };
const ABI = parseAbi([
  'function approve(uint256 requestId, uint8 memberIdx, bytes sig)',
  'function veto(uint256 requestId, uint8 memberIdx, bytes sig)',
  'function registerCard(address member, bytes32 kemPubkeyHash, bytes sig)',
  'event Approved(uint256 indexed requestId, uint8 indexed memberIdx, uint256 approvalCount)',
  'event Vetoed(uint256 indexed requestId, uint8 indexed memberIdx)',
  'event CardRegistered(address indexed member, bytes32 indexed kemPubkeyHash, uint256 registeredAt)',
]);

const [cmd, vault, a, b, c, d] = process.argv.slice(2);
if (!['approve', 'veto', 'registerCard'].includes(cmd) || !vault || !a || !b || !c || (cmd === 'registerCard' && !d)) {
  console.error('usage: node relay-vault.mjs approve <vault> <requestId> <memberIdx> <sigHex>');
  console.error('       node relay-vault.mjs veto <vault> <requestId> <memberIdx> <sigHex>');
  console.error('       node relay-vault.mjs registerCard <vault> <member> <kemHash> <sigHex>');
  process.exit(2);
}

const env = readFileSync(process.env.HOME + '/workspace/user/files/env.txt', 'utf8');
const seed = env.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!seed) throw new Error('no seed= in env.txt');
const account = mnemonicToAccount(seed);
const publicClient = createPublicClient({ chain: CHAIN, transport: http(EVM_RPC) });
const walletClient = createWalletClient({ chain: CHAIN, transport: http(EVM_RPC), account });

console.log('relayer:', account.address, 'vault:', vault, 'cmd:', cmd);
let hash;
if (cmd === 'approve') {
  hash = await walletClient.writeContract({ address: vault, abi: ABI, functionName: 'approve', args: [BigInt(a), Number(b), c], gas: 1_500_000n });
} else if (cmd === 'veto') {
  hash = await walletClient.writeContract({ address: vault, abi: ABI, functionName: 'veto', args: [BigInt(a), Number(b), c], gas: 1_500_000n });
} else {
  hash = await walletClient.writeContract({ address: vault, abi: ABI, functionName: 'registerCard', args: [a, b, d], gas: 1_500_000n });
}
console.log('txHash:', hash);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log('status:', receipt.status, 'block:', receipt.blockNumber);
console.log('logs:', receipt.logs.length);
process.exit(receipt.status === 'success' ? 0 : 1);
