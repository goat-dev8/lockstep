// Deploy LockstepVault to Diana (after funding + register-and-window.mjs).
// Deploys with the deployer's EVM key via viem, explicit gas, then verifies
// with eth_getCode. Writes deployment.json (address, tx hash, block).
// Run: node deploy.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { deriveEvmAccount } from '@qorechain/sdk';

const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN = {
  id: 9800, name: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
};

const secrets = JSON.parse(readFileSync(new URL('./.accounts-secrets.json', import.meta.url), 'utf8'));
const artifact = JSON.parse(readFileSync(new URL('../../contracts/out/LockstepVault.sol/LockstepVault.json', import.meta.url), 'utf8'));
const evm = await deriveEvmAccount(secrets.accounts.deployer.mnemonic);
const account = privateKeyToAccount(`0x${Buffer.from(evm.privateKey).toString('hex')}`);
console.log(`deployer: ${account.address}`);

const publicClient = createPublicClient({ chain: CHAIN, transport: http(EVM_RPC) });
const walletClient = createWalletClient({ chain: CHAIN, transport: http(EVM_RPC), account });
const balance = await publicClient.getBalance({ address: account.address });
console.log(`balance: ${balance} wei`);
const nonce = await publicClient.getTransactionCount({ address: account.address });
console.log(`nonce: ${nonce} (read AFTER the EVM window was opened)`);

const hash = await walletClient.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode.object,
  gas: 5_000_000n, // explicit gas (Diana floors receipt gasUsed at 50% of limit)
});
console.log(`deploy tx: ${hash}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log(`deployed at block ${receipt.blockNumber}, status ${receipt.status}, gasUsed ${receipt.gasUsed}`);
const address = receipt.contractAddress;
const code = await publicClient.getBytecode({ address });
console.log(`eth_getCode length: ${code ? (code.length - 2) / 2 : 0} bytes`);
if (!code || code === '0x') throw new Error('no code at deployed address');
const out = {
  network: 'qorechain-diana', evmChainId: 9800, contract: 'LockstepVault',
  address, deployTx: hash, blockNumber: receipt.blockNumber.toString(),
  gasUsed: receipt.gasUsed.toString(), deployer: account.address,
  explorer: `https://explore.qore.network/address/${address}?network=testnet`,
};
writeFileSync(new URL('./deployment.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
