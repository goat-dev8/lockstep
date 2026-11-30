// Verify the pattern-c fresh identity from run 1 (keyfile in /tmp):
// decrypt, print cosmos/evm, native balance and PQC status. No secrets printed.
import { readFileSync } from 'node:fs';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { deriveUnifiedAccount, fetchPqcStatus } from '@qorechain/sdk';

const REST = 'https://api-testnet.qore.host';
const kf = JSON.parse(readFileSync('/tmp/pattern-c-rerun-keyfile.json', 'utf8'));
const salt = Buffer.from(kf.encrypted.salt, 'base64');
const iv = Buffer.from(kf.encrypted.iv, 'base64');
const raw = Buffer.from(kf.encrypted.ciphertext, 'base64');
const key = pbkdf2Sync('pattern-c-rerun-2026-11-30', salt, 210_000, 32, 'sha256');
const decipher = createDecipheriv('aes-256-gcm', key, iv);
decipher.setAuthTag(raw.subarray(raw.length - 16));
const pt = Buffer.concat([decipher.update(raw.subarray(0, raw.length - 16)), decipher.final()]);
const { mnemonic } = JSON.parse(pt.toString('utf8'));
const acc = await deriveUnifiedAccount(mnemonic);
console.log(JSON.stringify({ cosmos: acc.cosmos, evm: acc.evm, keyfileEvmMatch: kf.evmAddress.toLowerCase() === acc.evm.toLowerCase() }));
const bal = await fetch(`${REST}/cosmos/bank/v1beta1/balances/${acc.cosmos}`).then((r) => r.json());
console.log('native balance:', JSON.stringify(bal.balances));
const pqc = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
console.log('pqc:', JSON.stringify(pqc));
