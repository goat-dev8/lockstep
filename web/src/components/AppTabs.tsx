/**
 * Dashboard tabs for /app (30 Nov 2026): one flow per tab, deep-linkable.
 *
 * The four tabs mirror the page's real flows — Overview (the one-minute
 * check + proof band), Vault (wallet + live vault state + membership),
 * Actions (vault actions + member card / key file / no-QoreX member) and
 * Proof (audit trail + staged walkthrough + registry). Each tab has its
 * own #anchor; every in-page section anchor maps to the tab that holds it,
 * so a flow-stepper link (#wallet, #live-vault, #my-membership,
 * #vault-actions) opens the right tab instead of pointing at a hidden
 * section. Pure functions — unit-tested in AppTabs.test.ts.
 */

export type AppTabId = 'overview' | 'vault' | 'act' | 'proof';

export interface AppTab {
  id: AppTabId;
  label: string;
  /** One short descriptor under the label in the sidebar nav. */
  blurb: string;
}

export const APP_TABS: readonly AppTab[] = [
  { id: 'overview', label: 'Overview', blurb: 'One-minute check' },
  { id: 'vault', label: 'Vault', blurb: 'Wallet + live state' },
  { id: 'act', label: 'Actions', blurb: 'Create · request · release' },
  { id: 'proof', label: 'Proof', blurb: 'Audit trail + registry' },
];

/** Every section id on /app, and the tab that shows it. */
export const SECTION_TO_TAB: Readonly<Record<string, AppTabId>> = {
  'flow-stepper': 'overview',
  'proof-band': 'overview',
  wallet: 'vault',
  'live-vault': 'vault',
  'my-membership': 'vault',
  'vault-actions': 'act',
  'b4-pattern-a': 'act',
  'b4-keyfile': 'act',
  'b4-pattern-c': 'act',
  'audit-trail': 'proof',
  walkthrough: 'proof',
  registry: 'proof',
};

/** Which tab a URL hash opens. A tab anchor opens its tab; a section
    anchor opens the tab that holds the section; anything else (or no
    hash) opens Overview, the default tab. */
export function tabForHash(hash: string): AppTabId {
  const id = hash.replace(/^#/, '');
  if (APP_TABS.some((t) => t.id === id)) return id as AppTabId;
  return SECTION_TO_TAB[id] ?? 'overview';
}

/** The three action cards on the Actions tab (round 3): create a secret,
    open a request (and release it), or approve · veto · re-seal with
    QoreX. The selected card is AppPage state — the view-head "Create a
    secret" button and the flow stepper's step-4 link both select it. */
export type ActionId = 'create' | 'request' | 'act';

/** Which action card a section anchor selects on the Actions tab. */
export const SECTION_TO_ACTION: Readonly<Record<string, ActionId>> = {
  'vault-actions': 'create',
  'b4-pattern-a': 'act',
  'b4-keyfile': 'act',
  'b4-pattern-c': 'act',
};

/** The action card a URL hash selects, or null when the hash is not an
    action section — a tab anchor or an Overview/Vault/Proof section. */
export function actionForHash(hash: string): ActionId | null {
  const id = hash.replace(/^#/, '');
  return SECTION_TO_ACTION[id] ?? null;
}

/** The section id a URL hash points at, or null when the hash is a tab
    anchor (or unknown) — a tab anchor scrolls to the tab bar instead. */
export function sectionIdForHash(hash: string): string | null {
  const id = hash.replace(/^#/, '');
  return SECTION_TO_TAB[id] ? id : null;
}
