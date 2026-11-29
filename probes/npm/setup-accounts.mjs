// Lockstep test accounts — THROWAWAY testnet-only accounts.
// Generates 4 mnemonics (deployer + 3 members), derives their unified
// (Cosmos qor1 + EVM 0x) addresses and canonical ML-DSA-87 keypairs.
// Secrets go to .accounts-secrets.json (mode 0600, NEVER commit, NEVER
// push). Addresses go to accounts.json (safe to share — funding target).
// Run: node setup-accounts.mjs [--faucet-attempt]
// With --faucet-attempt it also tries the SDK requestFaucet POST against the
// dashboard faucet URL; the dashboard faucet requires sign-in, so this is
// expected to fail — the printed addresses are what a browser session must
// fund at https://dashboard.qorechain.io/faucet (100 QOR each / 24h).
import { writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import {
  generateMnemonic, deriveUnifiedAccount, derivePqcCanonical,
  createClient, fetchPqcStatus, fetchEvmWindow, getNetwork,
} from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const ROLES = ['deployer', 'member0', 'member1', 'member2'];
const SECRETS_PATH = new URL('./.accounts-secrets.json', import.meta.url);
const PUBLIC_PATH = new URL('./accounts.json', import.meta.url);

let secrets;
if (existsSync(SECRETS_PATH)) {
  secrets = JSON.parse(readFileSync(SECRETS_PATH, 'utf8'));
  console.log('loaded existing test accounts (same addresses as before)');
} else {
  secrets = { network: 'qorechain-diana', note: 'THROWAWAY TESTNET ONLY — never fund with real value, never commit this file', accounts: {} };
  for (const role of ROLES) {
    const mnemonic = generateMnemonic();
    const account = await deriveUnifiedAccount(mnemonic);
    const pqc = derivePqcCanonical(account.cosmos, mnemonic);
    secrets.accounts[role] = {
      role, mnemonic,
      cosmos: account.cosmos,
      evm: account.evm,
      pqcPublicKeyHex: Buffer.from(pqc.publicKey).toString('hex'),
      pqcSecretKeyHex: Buffer.from(pqc.secretKey).toString('hex'),
    };
  }
  writeFileSync(SECRETS_PATH, JSON.stringify(secrets, null, 2));
  chmodSync(SECRETS_PATH, 0o600);
  console.log('generated 4 throwaway test accounts; secrets in .accounts-secrets.json (0600)');
}

const pub = { network: 'qorechain-diana', evmChainId: 9800, accounts: {} };
for (const role of ROLES) {
  const a = secrets.accounts[role];
  pub.accounts[role] = { cosmos: a.cosmos, evm: a.evm, pqcPublicKeyHex: a.pqcPublicKeyHex };
}
writeFileSync(PUBLIC_PATH, JSON.stringify(pub, null, 2));
console.log(JSON.stringify(pub.accounts, null, 2));

const client = createClient({ network: 'testnet', endpoints: { rest: REST, rpc: 'https://rpc-testnet.qore.host', evmRpc: 'https://evm-testnet.qore.host' } });
for (const role of ROLES) {
  const a = secrets.accounts[role];
  const bals = await client.rest.get(`/cosmos/bank/v1beta1/balances/${a.cosmos}`).catch((e) => ({ error: String(e.message || e) }));
  const pqc = await fetchPqcStatus({ rest: REST, address: a.cosmos }).catch((e) => ({ error: String(e.message || e) }));
  const win = await fetchEvmWindow({ rest: REST, address: a.cosmos }).catch((e) => ({ error: String(e.message || e) }));
  console.log(`${role} ${a.cosmos} balances=${JSON.stringify(bals.balances ?? bals)} pqc=${JSON.stringify(pqc)} windowLive=${win.live ?? JSON.stringify(win)}`);
}
console.log('\nFUNDING NEEDED: paste each qor1 address at https://dashboard.qorechain.io/faucet (sign-in required, 100 QOR each, once/24h). Then run: node register-and-window.mjs');
