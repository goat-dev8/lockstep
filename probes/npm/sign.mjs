// Sign one message with a member's ML-DSA-87 test key (real signing).
// Usage: node sign.mjs <memberIndex|secretKeyHex> <messageHex>
// Prints the 4627-byte signature as hex on stdout. Used by Foundry tests
// via vm.ffi so every test signature is a real ML-DSA-87 signature.
import { readFileSync } from 'node:fs';
import { mldsa87 } from '@qorechain/pqc';

const [keyArg, msgHex] = process.argv.slice(2);
if (!keyArg || !msgHex) { console.error('usage: sign.mjs <memberIndex|secretKeyHex> <messageHex>'); process.exit(2); }
let sk;
if (/^[0-9a-f]{4,}$/i.test(keyArg) && keyArg.length > 10) {
  sk = Buffer.from(keyArg, 'hex');
} else {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/members.json', import.meta.url), 'utf8'));
  sk = Buffer.from(fx.members[Number(keyArg)].secretKeyHex, 'hex');
}
const msg = Buffer.from(msgHex, 'hex');
const sig = mldsa87.sign(sk, msg);
if (sig.length !== 4627) { console.error(`unexpected sig len ${sig.length}`); process.exit(1); }
process.stdout.write(Buffer.from(sig).toString('hex'));
