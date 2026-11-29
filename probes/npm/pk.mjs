// Print a member's ML-DSA-87 public key as hex. Usage: node pk.mjs <memberIndex>
import { readFileSync } from 'node:fs';
const fx = JSON.parse(readFileSync(new URL('./fixtures/members.json', import.meta.url), 'utf8'));
const i = Number(process.argv[2]);
process.stdout.write(fx.members[i].publicKeyHex);
