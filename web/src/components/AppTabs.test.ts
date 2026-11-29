import { describe, expect, it } from 'vitest';
import { APP_TABS, sectionIdForHash, tabForHash } from './AppTabs';

describe('tabForHash', () => {
  it('opens the tab its own anchor names', () => {
    expect(APP_TABS.map((t) => tabForHash(`#${t.id}`))).toEqual(['overview', 'vault', 'act', 'proof']);
  });

  it('maps every flow-stepper link to the tab holding its section', () => {
    // The step hrefs are asserted exactly in flow.test.ts; tabs must honour them.
    expect(tabForHash('#wallet')).toBe('vault');
    expect(tabForHash('#live-vault')).toBe('vault');
    expect(tabForHash('#my-membership')).toBe('vault');
    expect(tabForHash('#vault-actions')).toBe('act');
  });

  it('maps the proof and action sections to their tabs', () => {
    expect(tabForHash('#proof-band')).toBe('overview');
    expect(tabForHash('#flow-stepper')).toBe('overview');
    expect(tabForHash('#b4-keyfile')).toBe('act');
    expect(tabForHash('#b4-pattern-c')).toBe('act');
    expect(tabForHash('#audit-trail')).toBe('proof');
    expect(tabForHash('#walkthrough')).toBe('proof');
    expect(tabForHash('#registry')).toBe('proof');
  });

  it('falls back to Overview for an empty or unknown hash', () => {
    expect(tabForHash('')).toBe('overview');
    expect(tabForHash('#')).toBe('overview');
    expect(tabForHash('#mechanism')).toBe('overview');
  });
});

describe('sectionIdForHash', () => {
  it('returns the section id for section anchors', () => {
    expect(sectionIdForHash('#wallet')).toBe('wallet');
    expect(sectionIdForHash('#audit-trail')).toBe('audit-trail');
  });

  it('returns null for tab anchors and unknown hashes', () => {
    expect(sectionIdForHash('#vault')).toBeNull();
    expect(sectionIdForHash('#proof')).toBeNull();
    expect(sectionIdForHash('')).toBeNull();
    expect(sectionIdForHash('#nope')).toBeNull();
  });
});
