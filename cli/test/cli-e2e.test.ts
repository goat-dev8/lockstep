/**
 * CLI end-to-end (mock-chain mode — see README "On-chain status").
 *
 * The LockstepVault contract is NOT deployed yet, so no real tx is broadcast
 * in this test: every on-chain action is ABI-encoded, stored in the vault
 * manifest as prepared calldata, and labelled NOT broadcast. What IS real
 * here: DEK generation, AES-256-GCM, Shamir split/combine, QoreSeal
 * seal/open, ML-DSA-87 approve/veto/reseal signatures, and the full
 * request lifecycle (including veto-then-new-request, Judge A F-3).
 *
 * The demo payload is a DUMMY sandbox credential in every step.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, statSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
let STATE = '';

function run(args: string[]): { code: number; out: string } {
  const r = spawnSync('node', [CLI, ...args, '--state-dir', STATE], { encoding: 'utf8' });
  return { code: r.status ?? -1, out: (r.stdout ?? '') + (r.stderr ?? '') };
}
function must(args: string[]): string {
  const r = run(args);
  expect(r.code, `command failed: ${args.join(' ')}\n${r.out}`).toBe(0);
  return r.out;
}
function extractRequestId(out: string): string {
  const m = out.match(/request (0x[0-9a-f]{64}) opened/);
  expect(m, `no request id in: ${out}`).not.toBeNull();
  return m![1];
}

describe('lockstep CLI end-to-end (mock chain)', () => {
  beforeAll(() => {
    STATE = mkdtempSync(join(tmpdir(), 'lockstep-e2e-'));
  });
  afterAll(() => {
    try {
      rmSync(STATE, { recursive: true, force: true });
    } catch {
      /* temp dir cleanup is best-effort */
    }
  });

  it('full flow: init 3 members -> setup 2-of-3 -> request -> 2 approvals -> 2 reseals -> reconstruct', () => {
    for (const name of ['alice', 'bob', 'carol']) {
      const out = must(['member', 'init', '--name', name]);
      expect(out).toContain(`member ${name} created`);
      expect(out).toContain('2,592 bytes');
      expect(out).toContain('1,568 bytes');
    }
    // Key files are mode 0600 (Judge B B-CLI-3).
    const mode = statSync(join(STATE, 'keys', 'alice.key.json')).mode & 0o777;
    expect(mode).toBe(0o600);

    const setup = must([
      'owner', 'setup',
      '--secret-id', 'demo-1',
      '--members', 'alice,bob,carol',
      '--k', '2',
      '--delay-blocks', '0', // 0 = test-only; production default is 10 (see README)
    ]);
    expect(setup).toContain('vault demo-1 created: 2-of-3');
    expect(setup).toContain('NOT broadcast');

    const reqOut = must(['requester', 'request', '--secret-id', 'demo-1', '--name', 'alice', '--reason', 'DUMMY test: admin left']);
    const reqId = extractRequestId(reqOut);

    const list = must(['member', 'list', '--name', 'alice']);
    expect(list).toContain(reqId);
    expect(list).toContain('approvals=0/2');

    must(['member', 'approve', '--name', 'alice', '--request', reqId]);
    const after1 = must(['requester', 'status', '--request', reqId]);
    expect(after1).toContain('approvals: alice (1/2)');
    const a2 = must(['member', 'approve', '--name', 'bob', '--request', reqId]);
    expect(a2).toMatch(/quorum reached \(2\/2\)/);

    // Duplicate approval is refused.
    expect(run(['member', 'approve', '--name', 'alice', '--request', reqId]).code).not.toBe(0);
    // A non-member cannot approve.
    must(['member', 'init', '--name', 'dave']);
    expect(run(['member', 'approve', '--name', 'dave', '--request', reqId]).code).not.toBe(0);

    must(['member', 'reseal', '--name', 'alice', '--request', reqId]);
    must(['member', 'reseal', '--name', 'bob', '--request', reqId]);
    const status = must(['requester', 'status', '--request', reqId]);
    expect(status).toContain('reseals: alice, bob (2/2)');

    const recon = must(['requester', 'reconstruct', '--name', 'alice', '--request', reqId]);
    expect(recon).toContain('RELEASED');
    expect(recon).toContain('DUMMY-SANDBOX-CREDENTIAL lockstep-demo (DUMMY');
  });

  it('veto is terminal for the request only; a new request can still release (Judge A F-3)', () => {
    const reqOut = must(['requester', 'request', '--secret-id', 'demo-1', '--name', 'alice', '--reason', 'DUMMY test 2']);
    const reqId = extractRequestId(reqOut);
    must(['member', 'approve', '--name', 'alice', '--request', reqId]);
    const veto = must(['member', 'veto', '--name', 'carol', '--request', reqId]);
    expect(veto).toContain('VETO is terminal');
    const status = must(['requester', 'status', '--request', reqId]);
    expect(status).toContain('status: VETOED');
    expect(status).toContain('vetoed by: carol');
    // Reconstruct and further approvals are refused after a veto.
    expect(run(['requester', 'reconstruct', '--name', 'alice', '--request', reqId]).code).not.toBe(0);
    expect(run(['member', 'approve', '--name', 'bob', '--request', reqId]).code).not.toBe(0);

    // A NEW request for the same secret still works.
    const req2 = extractRequestId(
      must(['requester', 'request', '--secret-id', 'demo-1', '--name', 'alice', '--reason', 'DUMMY test 3']),
    );
    must(['member', 'approve', '--name', 'alice', '--request', req2]);
    must(['member', 'approve', '--name', 'bob', '--request', req2]);
    must(['member', 'reseal', '--name', 'alice', '--request', req2]);
    must(['member', 'reseal', '--name', 'bob', '--request', req2]);
    const recon = must(['requester', 'reconstruct', '--name', 'alice', '--request', req2]);
    expect(recon).toContain('RELEASED');
  });

  it('k-1 approvals cannot reseal or release (liveness: request stays REQUESTED)', () => {
    const reqId = extractRequestId(
      must(['requester', 'request', '--secret-id', 'demo-1', '--name', 'alice', '--reason', 'DUMMY test 4']),
    );
    must(['member', 'approve', '--name', 'alice', '--request', reqId]);
    // Reseal requires APPROVED status (k approvals) — refused with 1/2.
    expect(run(['member', 'reseal', '--name', 'alice', '--request', reqId]).code).not.toBe(0);
    expect(run(['requester', 'reconstruct', '--name', 'alice', '--request', reqId]).code).not.toBe(0);
    const status = must(['requester', 'status', '--request', reqId]);
    expect(status).toContain('status: REQUESTED');
    expect(status).toContain('approvals: alice (1/2)');
  });

  it('a non-DUMMY payload is refused', () => {
    const r = run([
      'owner', 'setup',
      '--secret-id', 'demo-real',
      '--members', 'alice,bob,carol',
      '--k', '2',
      '--payload', 'my real production password hunter2',
    ]);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/DUMMY/);
  });

  it('a key file with loose permissions is refused (Judge B B-CLI-3)', () => {
    const reqId = extractRequestId(
      must(['requester', 'request', '--secret-id', 'demo-1', '--name', 'alice', '--reason', 'DUMMY test 5']),
    );
    const keyPath = join(STATE, 'keys', 'bob.key.json');
    chmodSync(keyPath, 0o777);
    try {
      const r = run(['member', 'approve', '--name', 'bob', '--request', reqId]);
      expect(r.code).not.toBe(0);
      expect(r.out).toMatch(/permissions are 777, expected 600/);
    } finally {
      chmodSync(keyPath, 0o600);
    }
  });

  it('delay is enforced against live Diana blocks when known', () => {
    // Fresh vault with a huge delay: reconstruct must refuse even after quorum.
    must([
      'owner', 'setup',
      '--secret-id', 'demo-delay',
      '--members', 'alice,bob,carol',
      '--k', '2',
      '--delay-blocks', '100000',
    ]);
    const reqId = extractRequestId(
      must(['requester', 'request', '--secret-id', 'demo-delay', '--name', 'alice', '--reason', 'DUMMY delay test']),
    );
    must(['member', 'approve', '--name', 'alice', '--request', reqId]);
    must(['member', 'approve', '--name', 'bob', '--request', reqId]);
    must(['member', 'reseal', '--name', 'alice', '--request', reqId]);
    must(['member', 'reseal', '--name', 'bob', '--request', reqId]);
    const r = run(['requester', 'reconstruct', '--name', 'alice', '--request', reqId]);
    expect(r.code).not.toBe(0);
    expect(r.out).toMatch(/delay not over/);
  });
});
