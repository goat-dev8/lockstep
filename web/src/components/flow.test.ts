import { describe, expect, it } from 'vitest';
import { computeFlowSteps, type FlowInput } from './flow';
import { latestEvents } from './ProofBand';
import type { VaultEvent } from '../lib/vaultEvents';

const base: FlowInput = {
  connected: false,
  vaultLoaded: false,
  membershipLoaded: false,
  isMember: null,
  onDiana: false,
  lastActionTx: null,
};

describe('computeFlowSteps', () => {
  it('starts with step 1 current and the rest next', () => {
    const steps = computeFlowSteps(base);
    expect(steps.map((s) => s.state)).toEqual(['current', 'next', 'next', 'next']);
    expect(steps.map((s) => s.stateLabel)).toEqual(['Your turn', 'Next', 'Next', 'Next']);
  });

  it('keeps the exact e2e labels', () => {
    const steps = computeFlowSteps(base);
    expect(steps.map((s) => `${s.n} · ${s.label}`)).toEqual([
      '1 · Connect QoreX',
      '2 · See the live vault state',
      '3 · Check my membership',
      '4 · Do something real',
    ]);
    expect(steps.map((s) => s.href)).toEqual(['#wallet', '#live-vault', '#my-membership', '#vault-actions']);
  });

  it('marks the live vault state done without a wallet — it needs none', () => {
    const steps = computeFlowSteps({ ...base, vaultLoaded: true });
    expect(steps[0].state).toBe('current');
    expect(steps[1].state).toBe('done');
    expect(steps[2].state).toBe('next');
  });

  it('marks membership done only for a real member', () => {
    const member = computeFlowSteps({ ...base, connected: true, vaultLoaded: true, membershipLoaded: true, isMember: true });
    expect(member.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current']);
    const stranger = computeFlowSteps({ ...base, connected: true, vaultLoaded: true, membershipLoaded: true, isMember: false });
    expect(stranger[2].state).toBe('current');
    expect(stranger[2].detail).toContain('not a member');
  });

  it('marks step 4 done only after a real action tx', () => {
    const steps = computeFlowSteps({
      ...base,
      connected: true,
      vaultLoaded: true,
      membershipLoaded: true,
      isMember: true,
      onDiana: true,
      lastActionTx: '0xabcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    });
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'done']);
    expect(steps[3].detail).toContain('tx 0xabcdef12…');
  });

  it('never marks step 4 done from a connected wallet alone', () => {
    const steps = computeFlowSteps({ ...base, connected: true, vaultLoaded: true, membershipLoaded: true, isMember: true, onDiana: true });
    expect(steps[3].state).toBe('current');
  });
});

function ev(name: string, txHash: string, logIndex: number): VaultEvent {
  return { name, requestId: 1, memberIdx: null, detail: name, block: 100, txHash, logIndex };
}

describe('latestEvents', () => {
  it('returns the newest three, newest first', () => {
    const events = [ev('A', '0xaa', 0), ev('B', '0xbb', 1), ev('C', '0xcc', 2), ev('D', '0xdd', 3)];
    expect(latestEvents(events, 3).map((e) => e.name)).toEqual(['D', 'C', 'B']);
  });

  it('returns what exists when fewer than three', () => {
    expect(latestEvents([ev('A', '0xaa', 0)], 3).map((e) => e.name)).toEqual(['A']);
    expect(latestEvents([], 3)).toEqual([]);
  });
});
