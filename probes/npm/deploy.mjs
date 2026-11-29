// Deploy LockstepVault to Diana (after funding + register-and-window.mjs).
// Deploys with the deployer's EVM key via viem, explicit gas, then verifies
// with eth_getCode. Writes deployment.json (address, tx hash, block).
// The deployer is the funded seed-derived owner account (the same account
// that deployed the first vault, 0xB9c49f02...): its seed is read
// TRANSIENTLY from ~/workspace/user/files/env.txt (seed=) into memory
// only — never printed, never written to disk. The throwaway "deployer"
// in .accounts-secrets.json was never funded and is NOT the deployer.
// If a previous deployment.json exists, the derived deployer address must
// match its deployer field (same-deployer guard).
// Run: node deploy.mjs
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createPublicClient, createWalletClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { deriveEvmAccount } from '@qorechain/sdk';

const EVM_RPC = 'https://evm-testnet.qore.host';
const CHAIN = {
  id: 9800, name: 'qorechain-diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: [EVM_RPC] } },
};

const envTxt = readFileSync(`${process.env.HOME}/workspace/user/files/env.txt`, 'utf8');
const seed = envTxt.split('\n').find((l) => l.startsWith('seed='))?.slice(5).trim();
if (!seed) throw new Error('no seed= in env.txt');
const artifact = JSON.parse(readFileSync(new URL('../../contracts/out/LockstepVault.sol/LockstepVault.json', import.meta.url), 'utf8'));
const evm = await deriveEvmAccount(seed);
const account = privateKeyToAccount(`0x${Buffer.from(evm.privateKey).toString('hex')}`);
console.log(`deployer: ${account.address}`);
const prevPath = new URL('./deployment.json', import.meta.url);
if (existsSync(prevPath)) {
  const prev = JSON.parse(readFileSync(prevPath, 'utf8'));
  if (prev.deployer && prev.deployer.toLowerCase() !== account.address.toLowerCase()) {
    throw new Error(`same-deployer guard: derived ${account.address} != previous deployer ${prev.deployer}`);
  }
  console.log(`same-deployer guard OK (previous vault ${prev.address}, block ${prev.blockNumber})`);
}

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
// BYTE-EXACT match: on-chain runtime code must equal the fresh build's
// deployedBytecode, byte for byte (not just the length).
const artifactCode = artifact.deployedBytecode.object;
const codeKeccak = `0x${createHash('sha3-256').update(Buffer.from(code.slice(2), 'hex')).digest('hex')}`;
const artifactKeccak = `0x${createHash('sha3-256').update(Buffer.from(artifactCode.slice(2), 'hex')).digest('hex')}`;
console.log(`on-chain code keccak256: ${codeKeccak}`);
console.log(`artifact code keccak256: ${artifactKeccak}`);
if (code.toLowerCase() !== artifactCode.toLowerCase()) {
  throw new Error(`BYTECODE MISMATCH: on-chain ${(code.length - 2) / 2} bytes != artifact ${(artifactCode.length - 2) / 2} bytes`);
}
console.log('BYTECODE MATCH: on-chain code == fresh build, byte for byte');
let sourceCommit = 'unknown';
try {
  sourceCommit = execSync('git rev-parse --short HEAD', { cwd: new URL('../..', import.meta.url).pathname }).toString().trim();
} catch { /* keep unknown */ }
const out = {
  network: 'qorechain-diana', evmChainId: 9800, contract: 'LockstepVault',
  address, deployTx: hash, blockNumber: receipt.blockNumber.toString(),
  gasUsed: receipt.gasUsed.toString(), gasLimit: '5000000',
  codeBytes: (code.length - 2) / 2, codeKeccak256: codeKeccak, artifactKeccak256: artifactKeccak,
  sourceCommit, deployer: account.address,
  explorer: `https://explore.qore.network/tx/${hash}`,
  addressExplorer: `https://explore.qore.network/address/${address}?network=testnet`,
};
writeFileSync(new URL('./deployment.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
