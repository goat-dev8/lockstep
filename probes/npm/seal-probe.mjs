// P0.5 / P0.6 — QoreSeal probes (offline, local keys; no chain, no funds).
// P0.5: seal one 32-byte DEK to 3 recipients, open with each.
// P0.6: recipient-count limits — seal to 5, 16, 64 recipients, record size/outcome.
// The "up to 1,024 recipients" figure is NOT in the qoreseal README; this
// probe measures what the library actually does.
import { generateSealKeys, open, recipientOf, seal } from '@qorechain/qoreseal';
import { createHash, randomBytes } from 'node:crypto';

const CHAIN = 'qorechain-diana';
const PURPOSE = 'lockstep-test';

function sealTo(recipients, plaintext) {
  return seal({ chainId: CHAIN, purpose: PURPOSE, recipients, plaintext });
}

async function main() {
  // P0.5 — 3 recipients, one 32-byte DEK (random test bytes, not a real secret).
  const dek = randomBytes(32);
  const members = [generateSealKeys(), generateSealKeys(), generateSealKeys()];
  const recips = members.map((k) => recipientOf(k));
  const env3 = sealTo(recips, dek);
  const env3Bytes = Buffer.from(env3).length;
  console.log(`P0.5 seal to 3 recipients: envelope ${env3Bytes} bytes`);
  let opened = 0;
  for (let i = 0; i < 3; i++) {
    const out = open({ chainId: CHAIN, purpose: PURPOSE, envelope: env3, keys: members[i] });
    const ok = Buffer.from(out).equals(dek);
    console.log(`P0.5 open with member ${i}: ${ok ? 'OK match' : 'MISMATCH'}`);
    if (ok) opened++;
  }
  console.log(`P0.5 result: ${opened}/3 recipients opened the DEK`);

  // P0.6 — recipient-count sweep.
  for (const n of [5, 16, 64]) {
    try {
      const keys = Array.from({ length: n }, () => generateSealKeys());
      const env = sealTo(keys.map((k) => recipientOf(k)), dek);
      const size = Buffer.from(env).length;
      // Open with first and last recipient.
      const o1 = open({ chainId: CHAIN, purpose: PURPOSE, envelope: env, keys: keys[0] });
      const oN = open({ chainId: CHAIN, purpose: PURPOSE, envelope: env, keys: keys[n - 1] });
      console.log(`P0.6 seal to ${n} recipients: OK, envelope ${size} bytes, open first=${Buffer.from(o1).equals(dek)}, open last=${Buffer.from(oN).equals(dek)}`);
    } catch (e) {
      console.log(`P0.6 seal to ${n} recipients: FAILED — ${e.message}`);
    }
  }
  // 1024 recipients: try it; record outcome (may be slow/large — measure, don't assume).
  try {
    const t0 = Date.now();
    const keys = Array.from({ length: 1024 }, () => generateSealKeys());
    const env = sealTo(keys.map((k) => recipientOf(k)), dek);
    console.log(`P0.6 seal to 1024 recipients: OK, envelope ${Buffer.from(env).length} bytes, ${(Date.now() - t0) / 1000}s`);
  } catch (e) {
    console.log(`P0.6 seal to 1024 recipients: FAILED — ${e.message}`);
  }
  console.log(`P0.5 DEK sha256 (test bytes only): ${createHash('sha256').update(dek).digest('hex')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
