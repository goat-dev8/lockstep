// Lockstep test fixtures — TEST-ONLY ML-DSA-87 keypairs.
// Generated from fixed seeds with @qorechain/pqc 0.2.3 (mldsa87, FIPS 204).
// These keys hold no value, control no funded account, and exist only so
// Foundry tests and live Diana tests sign with REAL ML-DSA-87 signatures.
// Never use them for anything except the Lockstep testnet demo.
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { mldsa87 } from '@qorechain/pqc';

const members = [];
for (let i = 0; i < 3; i++) {
  const seed = createHash('sha256').update(`lockstep-test-member-${i}`).digest();
  const kp = mldsa87.keygen(seed);
  members.push({
    index: i,
    // Test EVM addresses for the three members (Foundry test accounts).
    address: ['0x1111111111111111111111111111111111111111',
              '0x2222222222222222222222222222222222222222',
              '0x3333333333333333333333333333333333333333'][i],
    publicKeyHex: Buffer.from(kp.publicKey).toString('hex'),
    secretKeyHex: Buffer.from(kp.secretKey).toString('hex'),
    publicKeyLen: kp.publicKey.length, // expect 2592
    secretKeyLen: kp.secretKey.length,
  });
  console.log(`member ${i}: pk ${kp.publicKey.length} bytes, sk ${kp.secretKey.length} bytes`);
}

// Sanity: sign + verify one message locally.
const msg = new TextEncoder().encode('lockstep-fixture-check');
const sig = mldsa87.sign(members[0].secretKeyHex ? Buffer.from(members[0].secretKeyHex, 'hex') : new Uint8Array(0), msg);
console.log(`sig len: ${sig.length} bytes (expect 4627), verify: ${mldsa87.verify(Buffer.from(members[0].publicKeyHex, 'hex'), msg, sig)}`);

mkdirSync('fixtures', { recursive: true });
writeFileSync('fixtures/members.json', JSON.stringify({ scheme: 'ML-DSA-87', members }, null, 2));
console.log('wrote fixtures/members.json');
