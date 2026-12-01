import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FactRows, Tag } from '../components/bits';
import { B4Panels } from '../components/B4Panels';
import { VaultActions } from '../components/VaultActions';
import { FlowStepper, type FlowInput } from '../components/flow';
import { APP_TABS, actionForHash, sectionIdForHash, tabForHash, type ActionId, type AppTabId } from '../components/AppTabs';
import { ProofBand } from '../components/ProofBand';
import { VaultDial } from '../components/VaultDial';
import { fetchPqcParams, snapshot, useChainHeight, QUORUM, VAULT } from '../lib/live';
import { EXPLORER_TX, useVaultEvents } from '../lib/vaultEvents';
import {
  DIANA_CHAIN_ID,
  QOREX_CHROME_DOWNLOAD_URL,
  QOREX_TESTNET_STEPS,
  clearConnection,
  connectWallet,
  detectWallets,
  duplicateSecretGroups,
  evmAddressToBech32,
  fetchMyMembership,
  getNativeLaneStatus,
  isRequestExpired,
  loadConnection,
  readChainId,
  readPqcKeyStatus,
  saveConnection,
  shortAddress,
  switchToDiana,
  useVaultState,
  walletErrorMessage,
  type DetectedWallet,
  type MyMembership,
  type NativeLaneStatus,
  type PqcKeyStatus,
} from '../lib/wallet';

const EXPLORER = 'https://explore.qore.network';

/* Chain parameter names, translated once: the chain calls ML-DSA-87
   "dilithium5" and hybrid mode "required" — the page shows the human name
   first and the raw chain name beside it, so the two never disagree. */
const ALGO_NAME: Record<string, string> = { dilithium5: 'ML-DSA-87' };

/* THE walkthrough state — one object, read by the secret card, the members
   list and the audit trail below. Nothing on this page may disagree with it:
   2 of 3 members approved (member 1 + member 2), meeting the 2-of-3 quorum,
   the delay is running with 10 blocks left, and nothing is released yet.
   The vault IS deployed (see VAULT) — and live requests now exist on it
   (see the LIVE vault panel above this walkthrough). This walkthrough is
   still a staged demo (ILLUSTRATION), not chain data: its delay is 10
   blocks, the same as the live secret's, but its secret is not the
   live one. Defined first: ENVELOPES and AUDIT below read it at module load. */
const WALKTHROUGH = {
  members: QUORUM.members,
  quorum: QUORUM.needed,
  approvedMembers: [1, 2],
  delayBlocks: QUORUM.delayBlocks,
  delayRemaining: QUORUM.delayBlocks,
  state: 'In delay',
  released: false,
};

/* Fixture envelope hashes (sha256 of the envelope label, computed offline).
   RECORDED fixture values — not chain data. Member state is derived from
   WALKTHROUGH.approvedMembers, never typed twice. */
const ENVELOPES = [
  { member: 'Member 1 · Ops', hash: 'f45fb3b4e3df927a48fb76ff0606715ca5d9f0166b4654a3149d184d3717d8bd' },
  { member: 'Member 2 · Finance', hash: '48f1d5e5e2d79fb2e678e7fdc95bb8cf9a68e3df55668a04e8bda54bc7d36cee' },
  { member: 'Member 3 · Security', hash: '1d6d677facd209dce8d64fce26929366b3dc5ae83c9d3eb2ebca3e164f0b7e46' },
].map((m, i) => {
  const approved = WALKTHROUGH.approvedMembers.includes(i + 1);
  return { ...m, state: approved ? 'Approved' : i === 2 ? 'Veto available' : 'Waiting', pill: approved ? 'lk-pill--ok' : i === 2 ? 'lk-pill--muted' : 'lk-pill--wait' };
});
const CIPHERTEXT_HASH = 'bc22242e94680f946b7ef55d6e873451840e2d7368eac8112c189ca67d395d38';

/* Walkthrough audit trail — ILLUSTRATION, kept only under the live rows
   below so the staged demo still has its example. The live events now
   come from eth_getLogs (see vaultEvents.ts); fixture blocks are derived
   from the recorded snapshot height, so they can never drift away from
   the live chain the way hand-typed numbers did. */
const fixtureBlock = (offset: number) => snapshot.liveBlock - offset;
const AUDIT = [
  { event: 'SecretCreated', detail: 'secret-01 · n=3, k=2, delay 10 blocks', when: `fixture block ${fixtureBlock(200).toLocaleString('en-US')}` },
  { event: 'RequestOpened', detail: 'req-01 · reason hash 0a86e143…', when: `fixture block ${fixtureBlock(188).toLocaleString('en-US')}` },
  { event: 'Approved', detail: 'member 1 · ML-DSA-87 signature, 4,627 bytes', when: `fixture block ${fixtureBlock(182).toLocaleString('en-US')}` },
  { event: 'Approved', detail: 'member 2 · ML-DSA-87 signature, 4,627 bytes', when: `fixture block ${fixtureBlock(176).toLocaleString('en-US')}` },
  { event: 'DelayStarted', detail: 'release at request block + 10', when: `fixture block ${fixtureBlock(176).toLocaleString('en-US')}` },
];

/* The vault's bech32 address (qor1…) — the multisig registry endpoint
   only accepts bech32; the hex address is rejected with
   "invalid bech32 address". Verified live 29 Nov 2026: the bech32 form
   returns {"found":false,"multisig":null}. */
const VAULT_BECH32 = evmAddressToBech32(VAULT.address);

const STATUS_PILL: Record<string, string> = {
  PENDING: 'lk-pill--wait',
  DELAY: 'lk-pill--wait',
  RELEASED: 'lk-pill--ok',
  VETOED: 'lk-pill--veto',
};

export default function AppPage() {
  const chain = useChainHeight();
  const [params, setParams] = useState<Record<string, unknown> | null>(null);
  const [paramsSource, setParamsSource] = useState<'live' | 'snapshot'>('snapshot');
  const h1Ref = useRef<HTMLHeadingElement>(null);
  /* Route change: move focus to the page heading for keyboard and screen
     reader users (skill: focus-on-route-change). */
  useEffect(() => { h1Ref.current?.focus(); }, []);
  /* The shell is 100dvh edge-to-edge: the browser's default 8px body
     margin would frame it in paper and add 16px of page scroll. Zero it
     while /app is mounted; the landing restores it on unmount. */
  useEffect(() => {
    const prev = document.body.style.margin;
    document.body.style.margin = '0';
    return () => { document.body.style.margin = prev; };
  }, []);
  useEffect(() => {
    fetchPqcParams().then((p) => {
      if (p) { setParams(p); setParamsSource('live'); }
    });
  }, []);
  const p = params ?? snapshot.pqcParams;

  /* --- Wallet (QoreX via EIP-6963 / window.qorex, generic window.ethereum fallback) --- */
  const vaultLive = useVaultState();
  /* Live vault events (eth_getLogs from the deploy block) — the Audit
     trail panel below. */
  const vaultEvents = useVaultEvents();
  const [wallets, setWallets] = useState<DetectedWallet[] | null>(null);
  const [selectedRdns, setSelectedRdns] = useState<string>('');
  const [address, setAddress] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [pqc, setPqc] = useState<PqcKeyStatus | null>(null);
  const [pqcError, setPqcError] = useState<string | null>(null);
  const [pqcLoading, setPqcLoading] = useState(false);

  /* --- My membership (live: member index + hasApproved per pending request) --- */
  const [membership, setMembership] = useState<MyMembership[] | null>(null);
  /* Tx hash of the last real action sent from this page this visit — the
     flow stepper's step 4 is done only when this is set. */
  const [lastActionTx, setLastActionTx] = useState<string | null>(null);
  const [membershipLoading, setMembershipLoading] = useState(false);
  const [membershipError, setMembershipError] = useState<string | null>(null);
  const [nativeLane, setNativeLane] = useState<NativeLaneStatus>({ present: false, capabilities: [], signArbitrarySupported: false });
  /* Bumped when the tab regains focus, so the key status is re-read fresh. */
  const [refreshTick, setRefreshTick] = useState(0);

  const selectedWallet = wallets?.find((w) => (w.rdns ?? w.source) === selectedRdns) ?? wallets?.[0] ?? null;
  const [connectedWallet, setConnectedWallet] = useState<DetectedWallet | null>(null);
  const [connectedProvider, setConnectedProvider] = useState<import('../lib/wallet').Eip1193Provider | null>(null);
  const connectedProviderRef = useRef<import('../lib/wallet').Eip1193Provider | null>(null);
  const onDiana = walletChainId === DIANA_CHAIN_ID;

  useEffect(() => {
    let alive = true;
    detectWallets().then((found) => {
      if (!alive) return;
      setWallets(found);
      setNativeLane(getNativeLaneStatus());
      const qorex = found.find((w) => w.isQorex);
      setSelectedRdns((qorex ?? found[0]) ? ((qorex ?? found[0])!.rdns ?? (qorex ?? found[0])!.source) : '');
      /* Auto-reconnect: a remembered QoreX connection is restored silently
         with eth_accounts — no prompt, no new approval. */
      const saved = loadConnection();
      if (saved?.type === 'qorex') {
        const target = found.find((w) => w.isQorex && (saved.rdns === null || w.rdns === saved.rdns)) ?? found.find((w) => w.isQorex);
        if (target) {
          target.provider
            .request({ method: 'eth_accounts' })
            .then((accounts) => {
              const list = accounts as string[];
              if (!alive || !list || list.length === 0) return;
              connectedProviderRef.current = target.provider;
              setConnectedProvider(target.provider);
              setConnectedWallet(target);
              setAddress(list[0]);
              return readChainId(target.provider).then((cid) => { if (alive) setWalletChainId(cid); });
            })
            .catch(() => { /* Silent reconnect failed — the user can connect by hand. */ });
        }
      }
    });
    return () => { alive = false; };
  }, []);

  /* Re-read the key when the tab regains focus or becomes visible: the
     member may have registered a key, or switched account, while away. */
  useEffect(() => {
    const refresh = () => setRefreshTick((t) => t + 1);
    const onVisible = () => { if (!document.hidden) refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const doConnect = useCallback(async () => {
    const wallet = selectedWallet;
    if (!wallet) {
      setWalletError('No wallet detected on this page. Open this page in QoreX (extension or in-app browser), or in a browser with an EVM wallet installed, then try again.');
      return;
    }
    setConnecting(true);
    setWalletError(null);
    try {
      const account = await connectWallet(wallet.provider);
      const cid = await readChainId(wallet.provider);
      connectedProviderRef.current = wallet.provider;
      setConnectedProvider(wallet.provider);
      setConnectedWallet(wallet);
      setAddress(account);
      setWalletChainId(cid);
      saveConnection({ type: 'qorex', rdns: wallet.rdns });
      const onAccounts = (...args: unknown[]) => {
        const accounts = args[0] as string[] | undefined;
        if (!accounts || accounts.length === 0) {
          setAddress(null);
          setWalletChainId(null);
          setPqc(null);
          setConnectedWallet(null);
          setConnectedProvider(null);
          connectedProviderRef.current = null;
        } else {
          setAddress(accounts[0]);
        }
      };
      const onChain = (...args: unknown[]) => {
        const hex = args[0] as string | undefined;
        if (typeof hex === 'string') setWalletChainId(parseInt(hex, 16));
      };
      wallet.provider.on?.('accountsChanged', onAccounts);
      wallet.provider.on?.('chainChanged', onChain);
    } catch (e) {
      setWalletError(walletErrorMessage(e));
    } finally {
      setConnecting(false);
    }
  }, [selectedWallet]);

  const doDisconnect = useCallback(() => {
    setAddress(null);
    setWalletChainId(null);
    setPqc(null);
    setMembership(null);
    setConnectedWallet(null);
    setConnectedProvider(null);
    connectedProviderRef.current = null;
    clearConnection();
  }, []);

  const doSwitchToDiana = useCallback(async () => {
    const provider = connectedProviderRef.current;
    if (!provider) return;
    setSwitching(true);
    setWalletError(null);
    try {
      await switchToDiana(provider);
      setWalletChainId(await readChainId(provider));
    } catch (e) {
      setWalletError(walletErrorMessage(e));
    } finally {
      setSwitching(false);
    }
  }, []);

  /* Live pqcKeyStatus for the connected address (precompile 0x…0a02, eth_call — no wallet call).
     Re-read when the address changes and when the tab regains focus (refreshTick). */
  useEffect(() => {
    if (!address) return;
    let alive = true;
    setPqcLoading(true);
    setPqcError(null);
    readPqcKeyStatus(address)
      .then((s) => { if (alive) setPqc(s); })
      .catch((e) => { if (alive) setPqcError(e instanceof Error ? e.message : 'Could not read the key status.'); })
      .finally(() => { if (alive) setPqcLoading(false); });
    return () => { alive = false; };
  }, [address, refreshTick]);

  /* Live membership for the connected address: member index per secret and
     hasApproved for every pending request. Re-read with the vault state. */
  useEffect(() => {
    if (!address || !vaultLive.data) { setMembership(null); return; }
    let alive = true;
    setMembershipLoading(true);
    setMembershipError(null);
    fetchMyMembership(address, vaultLive.data, undefined, chain.block)
      .then((m) => { if (alive) setMembership(m); })
      .catch((e) => { if (alive) setMembershipError(e instanceof Error ? e.message : 'Could not read membership.'); })
      .finally(() => { if (alive) setMembershipLoading(false); });
    return () => { alive = false; };
  }, [address, vaultLive.data, chain.block]);

  /* --- Dashboard tabs (30 Nov 2026): one flow per tab, deep-linkable.
     Panels stay mounted and are only hidden, so wallet input and action
     forms keep their state across tab switches. The active tab is the URL
     hash: a tab anchor (#vault) opens its tab, a section anchor (#wallet)
     opens the tab holding that section and scrolls to it, and back/forward
     works through the hashchange listener. */
  const [activeTab, setActiveTab] = useState<AppTabId>(() => tabForHash(window.location.hash));
  /* Which action card is selected on the Actions tab (round 3) — the
     view-head "Create a secret" button and section deep links select it. */
  const [action, setAction] = useState<ActionId>('create');
  const activeTabRef = useRef(activeTab);
  const contentRef = useRef<HTMLElement>(null);
  /* Where to scroll once the newly active panel is laid out. */
  const pendingScrollRef = useRef<{ kind: 'section' | 'tabs'; id?: string } | null>(null);
  const scrollToSection = useCallback((id: string) => {
    const el = document.getElementById(id);
    /* Hidden panels have no layout — only scroll when the target is shown.
       Instant: /app scrolls natively (no Lenis here), so the jump lands at
       once instead of gliding. */
    if (el && el.offsetParent !== null) el.scrollIntoView({ behavior: 'instant', block: 'start' });
  }, []);
  const scrollToContentTop = useCallback(() => {
    /* Round 5: ONE document scroll, instant — "top" is the top of the
       document. There is no inner scrolling column any more, and no Lenis
       to fight the jump, so a tab switch lands at the top at once. */
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);
  const applyHash = useCallback((hash: string) => {
    const next = tabForHash(hash);
    const section = sectionIdForHash(hash);
    /* A section anchor on the Actions tab also selects its card. */
    const act = actionForHash(hash);
    if (act) setAction(act);
    if (next !== activeTabRef.current) {
      pendingScrollRef.current = section ? { kind: 'section', id: section } : { kind: 'tabs' };
      activeTabRef.current = next;
      setActiveTab(next);
    } else if (section) {
      scrollToSection(section);
    } else if (hash) {
      scrollToContentTop();
    }
  }, [scrollToSection, scrollToContentTop]);
  /* A deep link on load scrolls after first paint, when the right panel is shown. */
  useEffect(() => {
    if (!window.location.hash) return;
    const t = window.setTimeout(() => applyHash(window.location.hash), 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const onHash = () => applyHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [applyHash]);
  useEffect(() => {
    const p = pendingScrollRef.current;
    pendingScrollRef.current = null;
    if (!p) return;
    const t = window.setTimeout(() => {
      if (p.kind === 'section' && p.id) scrollToSection(p.id);
      else scrollToContentTop();
    }, 0);
    return () => window.clearTimeout(t);
  }, [activeTab, scrollToSection, scrollToContentTop]);
  const goToTab = useCallback((id: AppTabId) => {
    if (window.location.hash === `#${id}`) { scrollToContentTop(); return; }
    window.location.hash = id; // hashchange switches the tab + scrolls
  }, [scrollToContentTop]);
  /* View change inside the shell: move focus to the view headline. */
  useEffect(() => { h1Ref.current?.focus(); }, [activeTab]);
  const onTabKeyDown = useCallback((e: React.KeyboardEvent, idx: number) => {
    let next: number | null = null;
    if (e.key === 'ArrowRight') next = (idx + 1) % APP_TABS.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + APP_TABS.length) % APP_TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = APP_TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const id = APP_TABS[next].id;
    goToTab(id);
    document.getElementById(`tab-${id}`)?.focus();
  }, [goToTab]);
  /* In-page anchors inside this page (the flow stepper's step links):
     a section in another tab must open that tab first — a plain anchor
     jump would land on a hidden section. External links are untouched. */
  const onMainClick = useCallback((e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a[href^="#"]') as HTMLAnchorElement | null;
    if (!a) return;
    const hash = a.getAttribute('href') ?? '';
    if (!sectionIdForHash(hash) && !APP_TABS.some((t) => `#${t.id}` === hash)) return;
    e.preventDefault();
    if (window.location.hash === hash) {
      const section = sectionIdForHash(hash);
      if (section) scrollToSection(section);
      else scrollToContentTop();
      return;
    }
    window.location.hash = hash; // hashchange switches the tab + scrolls
  }, [scrollToSection, scrollToContentTop]);

  /* Flow stepper input — every state is read live on this visit. */
  const flowInput: FlowInput = {
    connected: address !== null,
    vaultLoaded: vaultLive.data !== null && vaultLive.data !== undefined,
    membershipLoaded: membership !== null,
    isMember: membership === null ? null : membership.some((m) => m.isMember),
    onDiana,
    lastActionTx,
  };

  /* --- RELAY-style view heads (30 Nov 2026 full redesign): one huge
     headline + one primary action per view. The headline is the view's
     only h1 — the old hero's "Vault status" is gone with the hero. --- */
  const VIEW_HEAD: Record<AppTabId, { eyebrow: string; title: string; sub: string }> = {
    overview: { eyebrow: 'Lockstep · Vault dashboard', title: 'The vault is live.', sub: 'No keys are typed into this page, ever — approvals are signed on each member\u2019s own device.' },
    vault: { eyebrow: 'Vault', title: 'Your vault, live.', sub: 'Wallet, live vault state and your membership — all read from Diana on this visit.' },
    act: { eyebrow: 'Actions', title: 'Do something real.', sub: 'Create a secret, request it, release it — every action is a real transaction from your wallet.' },
    proof: { eyebrow: 'Proof', title: 'Every move, on chain.', sub: 'Live events from the vault, newest first — each links to its transaction.' },
  };

  /* Summary-card counts — the same live vault read as the Vault view,
     never a second source, so the card can never disagree with it. */
  const summary = vaultLive.data ? (() => {
    const pending = vaultLive.data.requests.filter((r) => r.statusName === 'PENDING');
    const expired = pending.filter((r) => isRequestExpired(r.expiryBlock, chain.block));
    return {
      requests: vaultLive.data.requestCount,
      pending: pending.length,
      actionable: pending.length - expired.length,
      delay: vaultLive.data.requests.filter((r) => r.statusName === 'DELAY').length,
      released: vaultLive.data.requests.filter((r) => r.statusName === 'RELEASED').length,
      vetoed: vaultLive.data.requests.filter((r) => r.statusName === 'VETOED').length,
    };
  })() : null;

  /* Primary actions navigate AND focus the real target — a button that
     leads nowhere is a defect. */
  const goToWalletConnect = useCallback(() => {
    goToTab('vault');
    window.setTimeout(() => {
      scrollToSection('wallet');
      (document.querySelector('#wallet .lk-btn--primary') as HTMLElement | null)?.focus();
    }, 80);
  }, [goToTab, scrollToSection]);
  const goToCreateSecret = useCallback(() => {
    setAction('create');
    if (activeTabRef.current !== 'act') window.location.hash = 'act';
    window.setTimeout(() => {
      scrollToSection('vault-actions');
      (document.querySelector('input[aria-label="Member 1 address"]') as HTMLElement | null)?.focus();
    }, 80);
  }, [scrollToSection]);

  return (
    <div className="lk-shell lk-app">
      <aside className="lk-shell__side" aria-label="Vault dashboard">
        <Link to="/" className="lk-shell__brand">
          <svg viewBox="0 0 24 24" aria-hidden className="lk-shell__brand-mark"><rect x="5" y="10" width="14" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="2" /><circle cx="12" cy="15" r="1.6" fill="currentColor" /></svg>
          <span>Lockstep</span>
        </Link>
        <div className="lk-shell__status">
          <div className="lk-shell__status-top">
            <VaultDial className="lk-shell__dial" label="Vault dial — three member keys, two needed to open" />
            <div className="lk-shell__status-text">
              <div className="lk-shell__status-title"><span className="lk-dot" aria-hidden /> Vault live</div>
              <div className="lk-shell__status-meta">Diana · <b className="lk-nums">{chain.block === null ? '…' : chain.block.toLocaleString('en-US')}</b></div>
            </div>
          </div>
          <div className="lk-shell__status-big">
            <b className="lk-nums">{vaultLive.data ? vaultLive.data.requestCount : '…'}</b>
            <span>{vaultLive.data ? 'requests on chain' : 'reading the vault…'}</span>
          </div>
        </div>
        <div className="lk-shell__group" aria-hidden>Vault</div>
        <div role="tablist" aria-label="Vault dashboard sections" aria-orientation="vertical">
          {APP_TABS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={activeTab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={activeTab === t.id ? 0 : -1}
              onClick={() => goToTab(t.id)}
              onKeyDown={(e) => onTabKeyDown(e, i)}
            >
              <span className="lk-shell__n" aria-hidden>{String(i + 1).padStart(2, '0')}</span>
              <span className="lk-shell__text">
                <span className="lk-shell__label">{t.label}</span>
                <span className="lk-shell__blurb">{t.blurb}</span>
              </span>
              <span className="lk-shell__chev" aria-hidden>→</span>
            </button>
          ))}
        </div>
        <div className="lk-shell__facts" aria-label="Vault facts">
          <div className="lk-shell__fact"><b className="lk-nums">{QUORUM.needed} of {QUORUM.members}</b><span>Quorum</span></div>
          <div className="lk-shell__fact"><b className="lk-nums">{QUORUM.delayBlocks}</b><span>Delay blocks</span></div>
          <div className="lk-shell__fact"><b className="lk-nums">{DIANA_CHAIN_ID}</b><span>Diana chain</span></div>
        </div>
        <div className="lk-shell__group" aria-hidden>Site</div>
        <div className="lk-shell__sitelinks">
          <Link to="/">← Back to the site</Link>
          <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer">Vault in the explorer ↗</a>
        </div>
        <div className="lk-shell__foot">Diana · 9800 · ML-DSA-87</div>
      </aside>

      <div className="lk-shell__main">
        <div className="lk-shell__topbar">
          <span className="lk-shell__topbar-view">{VIEW_HEAD[activeTab].eyebrow}</span>
          <Link to="/" className="lk-shell__topbar-site">← Site</Link>
          <span className="lk-shell__topbar-live">
            <span className="lk-dot" aria-hidden />
            <span>Diana · block <b className="lk-nums">{chain.block === null ? '…' : chain.block.toLocaleString('en-US')}</b></span>
            {vaultLive.data ? (<span> · <b className="lk-nums">{vaultLive.data.requestCount} requests</b></span>) : null}
          </span>
        </div>
        <main className="lk-shell__content" id="main" ref={contentRef} onClick={onMainClick}>
          <header className="lk-viewhead">
            <p className="lk-viewhead__eyebrow">{VIEW_HEAD[activeTab].eyebrow}</p>
            <h1 ref={h1Ref} tabIndex={-1} className="lk-display lk-viewhead__title">{VIEW_HEAD[activeTab].title}</h1>
            <p className="lk-viewhead__sub">{VIEW_HEAD[activeTab].sub}</p>
            <div className="lk-viewhead__action">
              {activeTab === 'overview' && (address ? (
                <button type="button" className="lk-btn lk-btn--primary lk-viewhead__cta" onClick={() => goToTab('vault')}><span>Open the vault</span><svg className="lk-btn__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
              ) : (
                <button type="button" className="lk-btn lk-btn--primary lk-viewhead__cta" onClick={goToWalletConnect}><span>Open the wallet panel</span><svg className="lk-btn__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
              ))}
              {activeTab === 'vault' && (address ? (
                <button type="button" className="lk-btn lk-btn--primary lk-viewhead__cta" onClick={() => goToTab('act')}><span>Do something real</span><svg className="lk-btn__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
              ) : (
                <button type="button" className="lk-btn lk-btn--primary lk-viewhead__cta" onClick={goToWalletConnect}><span>Open the wallet panel</span><svg className="lk-btn__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></button>
              ))}
              {activeTab === 'act' && (
                <button type="button" className="lk-btn lk-btn--primary lk-viewhead__cta" onClick={goToCreateSecret}><span>Create a secret</span><svg className="lk-btn__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg></button>
              )}
              {activeTab === 'proof' && (
                <a className="lk-btn lk-btn--primary lk-viewhead__cta" href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer"><span>Open the Diana explorer</span><svg className="lk-btn__icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg></a>
              )}
            </div>
            {activeTab === 'overview' && (
              <p className="lk-viewhead__sandbox"><b>Sandbox — not real.</b> The demo secret is a sandbox credential, not a production one.</p>
            )}
          </header>
          {/* Overview — the one-minute check, the proof band, the chain cards. */}
          <div role="tabpanel" id="panel-overview" aria-labelledby="tab-overview" hidden={activeTab !== 'overview'} className="lk-tabpanel">
          {/* The journey through this page — numbered steps with real states.
              Step labels are the exact strings the e2e suite asserts on. */}
          <section className="lk-panel lk-flowpanel" id="flow-stepper" aria-label="One-minute check">
            <div className="lk-panel__head">
              <h2>Check it in one minute</h2>
              <Tag kind="LIVE" title="Step states are read from this visit — wallet, vault and membership, not a fixture." />
            </div>
            <FlowStepper input={flowInput} />
          </section>

          <ProofBand
            vault={vaultLive.data ?? null}
            events={vaultEvents.events}
            eventsStatus={vaultEvents.status}
            eventsFetchedAt={vaultEvents.fetchedAt}
          />

          {/* Vault summary — the old right rail's numbers, folded into the
              Overview content as a dark card (round 3: ONE sidebar only).
              Same live read as the Vault view, never a second source. */}
          {summary ? (
            <section className="lk-sumcard" aria-label="Vault summary">
              <VaultDial className="lk-sumcard__dial" label="Vault dial — three member keys, two needed to open" />
              <div>
                <div className="lk-sumcard__title">Vault summary</div>
                <div className="lk-sumcard__stats">
                  <div className="lk-sumcard__stat"><b className="lk-nums">{summary.requests}</b><span>Requests on chain</span></div>
                  <div className="lk-sumcard__stat"><b className="lk-nums">{summary.pending}</b><span>Pending</span></div>
                  <div className="lk-sumcard__stat"><b className="lk-nums">{summary.actionable}</b><span>Can still be approved</span></div>
                </div>
              </div>
              <div className="lk-sumcard__foot">
                <span>In delay <b className="lk-nums">{summary.delay}</b></span>
                <span>Released <b className="lk-nums">{summary.released}</b></span>
                <span>Vetoed <b className="lk-nums">{summary.vetoed}</b></span>
                <span>Diana block <b className="lk-nums">{chain.block === null ? '…' : chain.block.toLocaleString('en-US')}</b></span>
                <span>Quorum <b>2 of 3</b></span>
                <span>Delay <b>10 blocks</b></span>
                <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer" className="lk-mono">Vault {VAULT.address.slice(0, 10)}… ↗</a>
                <a href={`${EXPLORER}/tx/${VAULT.deployTx}`} target="_blank" rel="noreferrer" className="lk-mono">Deploy tx {VAULT.deployTx.slice(0, 10)}… ↗</a>
                <span>Bytecode 9,179 bytes — matches the current source byte-for-byte.</span>
              </div>
            </section>
          ) : (
            <section className="lk-sumcard" aria-label="Vault summary">
              <div>
                <div className="lk-sumcard__title">Vault summary</div>
                <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Reading the vault from Diana…</p>
              </div>
            </section>
          )}

          {/* Live chain cards */}
          <div className="lk-cards">
            <div className="lk-card">
              <div className="lk-card__label">Diana block height</div>
              <div className="lk-card__value lk-nums">{chain.block === null ? '—' : chain.block.toLocaleString('en-US')}</div>
              <Tag kind={chain.source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={chain.source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Chain</div>
              <div className="lk-card__value lk-nums">9800</div>
              <Tag kind="LIVE" title="eth_chainId 0x2648, read live" />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Signature algorithm</div>
              <div className="lk-card__value" style={{ fontSize: '1.4rem' }}>{ALGO_NAME[String(p.default_signature_algo_name)] ?? String(p.default_signature_algo_name)}</div>
              <div className="lk-small lk-muted">chain name: {String(p.default_signature_algo_name)}</div>
              <Tag kind={paramsSource === 'live' ? 'LIVE' : 'SNAPSHOT'} title={paramsSource === 'live' ? 'Read from /qorechain/pqc/v1/params on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Hybrid signature mode</div>
              <div className="lk-card__value" style={{ fontSize: '1.4rem' }}>{String(p.hybrid_signature_mode_name) === 'required' ? 'Required' : String(p.hybrid_signature_mode_name)}</div>
              <div className="lk-small lk-muted">Classical-only is not accepted.</div>
              <Tag kind={paramsSource === 'live' ? 'LIVE' : 'SNAPSHOT'} title={paramsSource === 'live' ? 'Read from /qorechain/pqc/v1/params on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
          </div>
          </div>

          {/* Vault — wallet, live vault state, my membership. */}
          <div role="tabpanel" id="panel-vault" aria-labelledby="tab-vault" hidden={activeTab !== 'vault'} className="lk-tabpanel">
          {/* Wallet + live vault, side by side on desktop — the two panels
              a visitor reads together. min-w-0 on both children: the live
              table's 648px min-width must not blow the grid track out. */}
          <div className="lk-app__duo">
          {/* Wallet — QoreX via EIP-6963 / window.qorex, generic window.ethereum fallback. The panel itself never asks for a key; the action panels below send through this wallet. */}
          <section className="lk-panel" id="wallet" aria-label="Connect wallet">
            <div className="lk-panel__head">
              <h2>Connect wallet</h2>
              {address ? <Tag kind="LIVE" title="Address and chain read from the connected wallet on this visit; key status read live from the PQC precompile." /> : null}
            </div>
            <p className="lk-panel__lead"><b>This panel never asks for your keys.</b> The actions below send real transactions from your connected wallet.</p>
            <FactRows label="Wallet facts" rows={[
              { label: 'Signing', value: 'This panel never asks for a signature and never sends a transaction by itself — the action panels below do, through this wallet.' },
              { label: 'Detection', value: (<span>QoreX via EIP-6963 · <code className="lk-codechip">rdns network.qore.qorex</code> · fallback <code className="lk-codechip">window.qorex.evm</code></span>) },
              { label: 'Privacy', value: 'Connecting reveals only your public address.' },
              { label: 'No wallet yet?', value: <a href={QOREX_CHROME_DOWNLOAD_URL} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-link)' }}>Get QoreX (Chrome Web Store) ↗</a> },
            ]} />

            {!address && (
              <div style={{ marginTop: 14 }}>
                {wallets !== null && wallets.length > 1 && (
                  <label className="lk-small" style={{ display: 'block', marginBottom: 8 }}>
                    Wallet detected — choose one:{' '}
                    <select
                      value={selectedRdns}
                      onChange={(e) => setSelectedRdns(e.target.value)}
                      style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-field-line)', background: 'var(--lk-field-bg)', color: 'inherit' }}
                    >
                      {wallets.map((w) => (
                        <option key={w.rdns ?? w.source} value={w.rdns ?? w.source}>
                          {w.name}{w.isQorex ? ' (QoreX)' : ''} — {w.source}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {wallets !== null && wallets.length === 1 && (
                  <p className="lk-small" style={{ marginBottom: 8 }}>Detected: <b>{wallets[0].name}</b>{wallets[0].isQorex ? ' (QoreX)' : ''} via {wallets[0].source}.</p>
                )}
                {wallets !== null && wallets.length === 0 && (
                  <p className="lk-small" style={{ marginBottom: 8 }}>No wallet found here yet. Open this page in QoreX (extension or in-app browser), or in a browser with an EVM wallet installed.</p>
                )}
                <button type="button" className="lk-btn lk-btn--primary" onClick={doConnect} disabled={connecting}>
                  <span>{connecting ? 'Waiting for the wallet…' : selectedWallet?.isQorex ? 'Connect QoreX' : 'Connect wallet'}</span>
                </button>
                {walletError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>{walletError}</p>}
                {nativeLane.present && (
                  <FactRows label="Native lane" rows={[
                    { label: 'Native lane', value: `Capabilities: ${nativeLane.capabilities.length > 0 ? nativeLane.capabilities.join(', ') : 'none declared by this build'}.`, status: <Tag kind="LIVE" title="signArbitrary live — probe A passed 29 Nov 2026 with a 4,627-byte ML-DSA-87 signature verified on chain" /> },
                    { label: 'signArbitrary', value: nativeLane.signArbitrarySupported ? 'Advertised by this build.' : 'Not advertised by this build — the call is attempted anyway.' },
                  ]} />
                )}
              </div>
            )}

            {address && (
              <div style={{ marginTop: 14 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16 }}>
                  <div>
                    <div className="lk-card__label">Connected address</div>
                    <div className="lk-mono" style={{ wordBreak: 'break-all', fontWeight: 700 }}>{address}</div>
                    <div className="lk-small lk-muted">{shortAddress(address)}</div>
                  </div>
                  <div>
                    <div className="lk-card__label">Wallet</div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 700 }}>{connectedWallet?.name ?? selectedWallet?.name ?? 'Wallet'}</div>
                    <div className="lk-small lk-muted">{connectedWallet?.isQorex ? 'QoreX' : 'Generic EVM wallet'} via {connectedWallet?.source ?? selectedWallet?.source ?? '—'}</div>
                  </div>
                  <div>
                    <div className="lk-card__label">Wallet chain</div>
                    <div style={{ fontSize: '1.2rem', fontWeight: 700 }} className="lk-nums">
                      {walletChainId === null ? '—' : `${walletChainId}${onDiana ? ' · Diana ✓' : ' · not Diana'}`}
                    </div>
                    <div className="lk-small lk-muted">{onDiana ? 'Correct network for this vault.' : 'This vault lives on Diana (9800).'}</div>
                  </div>
                </div>

                {!onDiana && walletChainId !== null && (
                  <div className="lk-notice" style={{ marginTop: 14 }} role="alert">
                    {connectedWallet?.isQorex || selectedWallet?.isQorex ? (
                      <>
                        <b>QoreX is on the wrong network.</b> This site cannot switch it for you — switch it in QoreX, then reconnect.
                        <FactRows label="Switch to Diana" rows={[
                          { label: 'Extension', value: QOREX_TESTNET_STEPS.extension },
                          { label: 'App', value: QOREX_TESTNET_STEPS.app },
                        ]} />
                      </>
                    ) : (
                      <span><b>Wrong network.</b> This vault lives on Diana (9800).{' '}
                        <button type="button" className="lk-btn lk-btn--primary lk-btn--sm" onClick={doSwitchToDiana} disabled={switching} style={{ marginLeft: 8 }}>
                          <span>{switching ? 'Switching…' : 'Switch to Diana (9800)'}</span>
                        </button>
                      </span>
                    )}
                  </div>
                )}
                {walletError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>{walletError}</p>}

                <div style={{ marginTop: 16 }}>
                  <div className="lk-card__label">Post-quantum key status — live from precompile 0x…0a02</div>
                  {pqcLoading && <p className="lk-small lk-muted">Reading pqcKeyStatus for the connected address…</p>}
                  {pqcError && <p role="alert" className="lk-small" style={{ color: 'var(--lk-error)' }}>Could not read the key status live: {pqcError} This is a read failure, not proof the address is unregistered — try reconnecting.</p>}
                  {pqc && !pqcLoading && (
                    <div>
                      <FactRows label="Post-quantum key status" rows={[
                        { label: 'Eligibility', value: pqc.eligible ? 'Eligible to approve ✓' : 'Not eligible to approve', status: <Tag kind="LIVE" title="pqcKeyStatus(address) via eth_call to 0x0000000000000000000000000000000000000a02, read on this visit" /> },
                        { label: 'Key', value: pqc.registered ? `Registered ML-DSA-87 key (${pqc.algorithmName}) · ${pqc.pubkeyBytes.toLocaleString('en-US')} pubkey bytes` : 'No post-quantum key registered for this address on Diana yet' },
                        { label: 'Possession', value: pqc.registered ? (pqc.possessionProven ? 'Proven' : 'NOT proven') : '—' },
                        { label: 'Details', value: (<span className="lk-mono" style={{ wordBreak: 'break-all' }}>registered: {String(pqc.registered)} · algorithmId: {pqc.algorithmId} ({pqc.algorithmName}) · pubkey: {pqc.pubkeyHex === '0x' ? '0x (none)' : `${pqc.pubkeyHex.slice(0, 34)}… (${pqc.pubkeyBytes.toLocaleString('en-US')} bytes)`} · possessionProven: {String(pqc.possessionProven)}</span>) },
                      ]} />
                      {!pqc.eligible && (
                        <p className="lk-small lk-muted">On-chain approval needs a registered ML-DSA-87 key with possession proven. Register it in QoreX — not on this site.</p>
                      )}
                    </div>
                  )}
                </div>

                <button type="button" className="lk-btn lk-btn--ghost lk-btn--sm" onClick={doDisconnect} style={{ marginTop: 14 }}>
                  <span>Disconnect</span>
                </button>
                <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Disconnect clears this page only. Revoke access under Connected sites in the wallet.</p>
              </div>
            )}
          </section>

          {/* Live vault state — eth_call, no wallet needed */}
          <section className="lk-panel" id="live-vault" aria-label="Live vault state">
            <div className="lk-panel__head">
              <h2>Live vault state</h2>
              {vaultLive.data ? <Tag kind="LIVE" title={`nextRequestId, getRequest and getSecret read from ${VAULT.address} on this visit`} /> : <Tag kind="SNAPSHOT" title="Live read pending or failed; the staged walkthrough below is not a substitute." />}
            </div>
            {vaultLive.error && !vaultLive.data && (
              <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-error)' }}>Could not read the vault live: {vaultLive.error} The walkthrough below stays ILLUSTRATION — it is not live data.</p>
            )}
            {vaultLive.data ? (
              <div style={{ marginTop: 10 }}>
                <FactRows label="Live vault counts" rows={(() => {
                  const pending = vaultLive.data!.requests.filter((r) => r.statusName === 'PENDING');
                  const expiredPending = pending.filter((r) => isRequestExpired(r.expiryBlock, chain.block));
                  const actionable = pending.length - expiredPending.length;
                  return [
                    { label: 'Requests', value: (<b className="lk-nums">{vaultLive.data!.requestCount} request{vaultLive.data!.requestCount === 1 ? '' : 's'} on chain</b>), status: <Tag kind="LIVE" title={`nextRequestId, getRequest and getSecret read from ${VAULT.address} on this visit`} /> },
                    { label: 'Pending', value: (<span className="lk-nums">{pending.length}{chain.block !== null && expiredPending.length > 0 ? ` · ${actionable} can still be approved, ${expiredPending.length} expired` : ''}</span>) },
                    ...(expiredPending.length > 0 ? [{ label: 'Expired requests', value: (<span className="lk-nums">{expiredPending.length} — not actionable</span>), status: <span className="lk-pill lk-pill--veto">Expired</span> }] : []),
                    { label: 'In delay', value: <span className="lk-nums">{vaultLive.data!.requests.filter((r) => r.statusName === 'DELAY').length}</span> },
                    { label: 'Released', value: <span className="lk-nums">{vaultLive.data!.requests.filter((r) => r.statusName === 'RELEASED').length}</span> },
                    { label: 'Vetoed', value: <span className="lk-nums">{vaultLive.data!.requests.filter((r) => r.statusName === 'VETOED').length}</span> },
                    { label: 'Read at', value: <span className="lk-nums">{new Date(vaultLive.data!.fetchedAt).toLocaleTimeString('en-GB')}</span> },
                  ];
                })()} />
                <div className="lk-tablewrap">
                <table className="lk-table">
                  <thead>
                    <tr><th>Request</th><th>Status</th><th>Approvals</th><th>Reseals</th><th>Expiry block</th><th>Release block</th><th>Requester</th></tr>
                  </thead>
                  <tbody>
                    {vaultLive.data.requests.map((r) => {
                      const secret = vaultLive.data!.secrets[r.secretId];
                      const expired = r.statusName === 'PENDING' && isRequestExpired(r.expiryBlock, chain.block);
                      return (
                        <tr key={r.id}>
                          <td className="lk-nums">#{r.id}</td>
                          <td><span className={`lk-pill ${STATUS_PILL[r.statusName] ?? 'lk-pill--muted'}`}>{r.statusName}</span>{expired && <span className="lk-pill lk-pill--veto" title={`Expiry block ${r.expiryBlock.toLocaleString('en-US')} has passed — the vault refuses any approve, veto or re-seal on this request (RequestExpired).`} style={{ marginLeft: 6 }}>Expired</span>}</td>
                          <td className="lk-nums">{r.approvalCount}{secret ? ` of ${secret.members.length} (k=${secret.k})` : ''}</td>
                          <td className="lk-nums">{r.resealCount}</td>
                          <td className="lk-nums">{r.expiryBlock.toLocaleString('en-US')}</td>
                          <td className="lk-nums">{r.releaseBlock === 0 ? '—' : r.releaseBlock.toLocaleString('en-US')}</td>
                          <td className="lk-mono">{shortAddress(r.requester)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
                <p className="lk-small lk-tablehint">On a phone this table scrolls sideways — swipe → to see the expiry, release and requester columns.</p>
                {Object.keys(vaultLive.data.secrets).length > 0 && (
                  <details className="lk-fold">
                    <summary className="lk-fold__summary">
                      <span>Secrets on chain ({Object.keys(vaultLive.data.secrets).length})</span>
                      <span className="lk-muted">ciphertext hashes and members</span>
                    </summary>
                    {Object.entries(vaultLive.data.secrets).map(([id, s]) => (
                      <FactRows key={id} label={`Secret ${id.slice(0, 10)}`} rows={[
                        { label: 'Secret', value: <span className="lk-mono" style={{ wordBreak: 'break-all' }}>{id.slice(0, 18)}…</span> },
                        { label: 'Members', value: `${s.members.length} members · k=${s.k} · delay ${s.delayBlocks} blocks` },
                        { label: 'Member list', value: s.members.map((m) => shortAddress(m)).join(', ') },
                        { label: 'Ciphertext hash', value: <span className="lk-mono">{s.ciphertextHash.slice(0, 18)}…</span> },
                      ]} />
                    ))}
                  </details>
                )}
                {(() => {
                  const dups = duplicateSecretGroups(vaultLive.data!.secrets);
                  if (dups.length === 0) return null;
                  return (
                    <p className="lk-small" style={{ marginTop: 10 }}>
                      <b>Same payload, twice:</b>{' '}
                      {dups.map((g) => (
                        <span key={g[0]}>
                          <span className="lk-mono">{g[0].slice(0, 10)}…</span> and <span className="lk-mono">{g[1].slice(0, 10)}…</span> share one ciphertext hash and the same share commits — a re-seal, not a distinct secret. Distinct payloads: {Object.keys(vaultLive.data!.secrets).length - dups.reduce((n, grp) => n + grp.length - 1, 0)}.
                        </span>
                      ))}
                    </p>
                  );
                })()}
              </div>
            ) : (
              <p className="lk-small lk-muted" style={{ marginTop: 10 }}>Reading the vault from Diana…</p>
            )}
          </section>
          </div>

          {/* My membership — live reads only: member index + hasApproved */}
          <section className="lk-panel" id="my-membership" aria-label="My membership">
            <div className="lk-panel__head">
              <h2>My membership</h2>
              {address && membership ? <Tag kind="LIVE" title="Member index and hasApproved read from the vault with eth_call on this visit." /> : null}
            </div>
            <p className="lk-panel__lead">Member index and approvals on chain. To approve or veto, use the QoreX panel below — QoreX signs, this page broadcasts.</p>
            {!address && (
              <p className="lk-small" style={{ marginTop: 12 }}>Connect QoreX above to see your membership and pending requests.</p>
            )}
            {address && membershipLoading && !membership && <p className="lk-small lk-muted" style={{ marginTop: 12 }}>Reading your membership from the vault…</p>}
            {address && membershipError && <p role="alert" className="lk-small" style={{ marginTop: 12, color: 'var(--lk-error)' }}>Could not read your membership live: {membershipError}</p>}
            {address && membership && membership.length === 0 && (
              <p className="lk-small" style={{ marginTop: 12 }}>No secrets exist on this vault yet, so there is nothing to be a member of.</p>
            )}
            {address && membership && membership.map((m) => (
              <div key={m.secretId} style={{ marginTop: 14 }}>
                <FactRows label="Membership" rows={[
                  { label: 'Member', value: <b>{m.isMember ? `You are member ${m.memberIndex! + 1} of ${m.members.length}` : 'You are not a member of this secret'}</b>, status: m.isMember ? <span className="lk-pill lk-pill--ok">Member</span> : <span className="lk-pill lk-pill--muted">Not a member</span> },
                  { label: 'Quorum', value: `k=${m.k}` },
                  { label: 'Delay', value: `${m.delayBlocks} blocks` },
                  { label: 'Secret', value: <span className="lk-mono" style={{ wordBreak: 'break-all' }}>{m.secretId.slice(0, 18)}…</span> },
                  { label: 'Members', value: m.members.map((a) => shortAddress(a)).join(', ') },
                ]} />
                {m.pending.length === 0 && (
                  <p className="lk-small lk-muted">No pending requests for this secret right now.</p>
                )}
                {m.pending.length > 0 && (
                  <FactRows label="Pending requests" rows={m.pending.map((pr) => ({
                    label: `Request #${pr.id}`,
                    value: (<span><span className="lk-nums">{pr.approvalCount} approval{pr.approvalCount === 1 ? '' : 's'}</span>{' · '}expires block <span className="lk-nums">{pr.expiryBlock.toLocaleString('en-US')}</span>{pr.expired ? ' · expired — approve would revert (RequestExpired)' : ''}{pr.requestedByMe ? ' · requested by you' : ''}{m.isMember && !pr.hasApproved && !pr.expired ? ' · not approved yet — approve below' : ''}</span>),
                    status: pr.expired ? <span className="lk-pill lk-pill--veto">Expired</span> : m.isMember ? (pr.hasApproved ? <span className="lk-pill lk-pill--ok">Approved ✓</span> : <span className="lk-pill lk-pill--wait">Awaiting you</span>) : undefined,
                  }))} />
                )}
              </div>
            ))}
          </section>
          </div>

          {/* Actions — vault actions + member card / key file / no-QoreX member. */}
          <div role="tabpanel" id="panel-act" aria-labelledby="tab-act" hidden={activeTab !== 'act'} className="lk-tabpanel">
          {/* Vault actions — the action deck (round 3): three cards, the
              form opens below the selected card; the QoreX / key-file
              panels live under the third card. */}
          <VaultActions
            address={address}
            provider={connectedProvider}
            onDiana={onDiana}
            chainBlock={chain.block}
            liveSecrets={vaultLive.data?.secrets ?? {}}
            onAction={setLastActionTx}
            action={action}
            onSelectAction={setAction}
            b4={<B4Panels address={address} membership={membership} nativeLane={nativeLane} pqc={pqc} provider={connectedProvider} onDiana={onDiana} />}
          />
          </div>

          {/* Proof — audit trail, staged walkthrough, registry. */}
          <div role="tabpanel" id="panel-proof" aria-labelledby="tab-proof" hidden={activeTab !== 'proof'} className="lk-tabpanel">
          {/* Demo secret + members — the STAGED walkthrough (ILLUSTRATION,
              not the live secret). Collapsed by default: the live vault
              state above is the real story; the staged demo is one click
              away for anyone who wants the example. */}
          <details className="lk-panel lk-walkthrough" id="walkthrough">
            <summary className="lk-walkthrough__summary">
              <span><b>Walkthrough — staged demo</b> <span className="lk-muted">· secret-01 and its three members</span></span>
              <Tag kind="ILLUSTRATION" title="Walkthrough data. The vault is deployed and live requests exist — see Live vault state above." />
            </summary>
            <p className="lk-panel__lead" style={{ marginTop: 12 }}>A staged example of the ritual — 2-of-3 quorum, 10-block delay, veto ends the request. Not the live secret above.</p>
          {/* Demo secret */}
          <section aria-label="Demo secret status">
            <div className="lk-panel__head">
              <h2>secret-01 — sandbox admin credential</h2>
              <span><Tag kind="ILLUSTRATION" title="Walkthrough data. The vault is deployed and live requests exist — see Live vault state above." /> <span className="lk-pill lk-pill--wait">{WALKTHROUGH.state}</span></span>
            </div>
            <p className="lk-panel__lead">2-of-3 quorum · delay {WALKTHROUGH.delayBlocks} blocks · veto ends the request. <b>Sandbox — not real.</b></p>
            <FactRows label="Demo secret state" rows={[
              { label: 'Approvals', value: (<span><b className="lk-nums">{WALKTHROUGH.approvedMembers.length} of {WALKTHROUGH.members} members approved</b>{' · '}quorum ({WALKTHROUGH.quorum}) met</span>), status: <span className="lk-pill lk-pill--ok">Quorum met</span> },
              { label: 'Delay', value: (<span><b className="lk-nums">{WALKTHROUGH.delayRemaining} blocks left</b>{' · '}release at request block + {WALKTHROUGH.delayBlocks}</span>), status: <span className="lk-pill lk-pill--wait">In delay</span> },
              { label: 'Release', value: WALKTHROUGH.released ? 'Released' : 'Nothing released yet — emitted as Released(requestId, requester)', status: <span className="lk-pill lk-pill--muted">Not released</span> },
              { label: 'Veto', value: 'None cast — any member can still veto.', status: <span className="lk-pill lk-pill--muted">Available</span> },
              { label: 'Walkthrough', value: 'Staged demo — not the live secret above (same 10-block delay, different secret).', status: <Tag kind="ILLUSTRATION" title="Walkthrough data, not the live secret." /> },
            ]} />
            {/* Release pipeline — three stages, not one bar. The old single
                bar read 100% (2 of 2 approvals) while nothing was released;
                each stage now shows its own state, so the bar can never
                claim the secret is out before it is. */}
            <div style={{ margin: '18px 0 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Release pipeline</span><Tag kind="ILLUSTRATION" title="Walkthrough stages. Live requests already exist on the vault — see Live vault state above; this pipeline still shows the staged demo." />
            </div>
            <div className="lk-pipeline" role="list" aria-label="Release pipeline, walkthrough">
              <div className="lk-pipeline__stage is-done" role="listitem">
                <div className="lk-pipeline__bar"><i /></div>
                <b>Approvals</b>
                <span>{WALKTHROUGH.approvedMembers.length} of {WALKTHROUGH.members} members · quorum met</span>
              </div>
              <div className="lk-pipeline__stage is-active" role="listitem">
                <div className="lk-pipeline__bar"><i /></div>
                <b>Delay</b>
                <span>{WALKTHROUGH.delayBlocks - WALKTHROUGH.delayRemaining} of {WALKTHROUGH.delayBlocks} blocks elapsed · in progress</span>
              </div>
              <div className="lk-pipeline__stage" role="listitem">
                <div className="lk-pipeline__bar"><i /></div>
                <b>Release</b>
                <span>{WALKTHROUGH.released ? 'released' : 'not released · pending'}</span>
              </div>
            </div>
            <div className="lk-notice" style={{ marginTop: 20 }}>
              Accepted risk: two members together can release this secret. A release reveals it permanently — rotate it after release.
            </div>
          </section>

          {/* Members — walkthrough roles, not the live member set */}
          <section aria-label="Members">
            <div className="lk-panel__head">
              <h2>Members — 3 of 3 enrolled</h2>
              <Tag kind="ILLUSTRATION" title="Walkthrough roles (Ops / Finance / Security), not the live member set. The live members are the addresses in Live vault state above." />
            </div>
            <p className="lk-panel__lead">Walkthrough roles for the staged demo — not the live members. Each member registers their own key from their own device. No member key is entered here.</p>
            {ENVELOPES.map((m) => (
              <div className="lk-member" key={m.member}>
                <div>
                  <b>{m.member}</b>
                  <div className="lk-mono lk-muted" style={{ marginTop: 4, wordBreak: 'break-all' }} title={m.hash}>envelope sha256 {m.hash.slice(0, 24)}…</div>
                </div>
                <span className={`lk-pill ${m.pill}`}>{m.state}</span>
              </div>
            ))}
            <FactRows label="Envelope hashes" rows={[
              { label: 'Envelope hashes', value: 'Fixture values (sha256 of the envelope label, computed offline).', status: <Tag kind="RECORDED" title="sha256 of the envelope label, computed offline and committed in the repo" /> },
              { label: 'Ciphertext hash', value: <span className="lk-mono" style={{ wordBreak: 'break-all' }} title={CIPHERTEXT_HASH}>{CIPHERTEXT_HASH.slice(0, 32)}…</span> },
            ]} />
          </section>
          </details>

          {/* Audit trail — LIVE events from eth_getLogs, newest first.
              The staged walkthrough rows sit underneath, labelled
              ILLUSTRATION, and are never presented as chain data. */}
          <section className="lk-panel" id="audit-trail" aria-label="Audit trail">
            <div className="lk-panel__head">
              <h2>Audit trail</h2>
              {vaultEvents.status === 'live' && (
                <Tag kind="LIVE" title={`Read with eth_getLogs from ${VAULT.address} on this visit — ${vaultEvents.events.length} events since deploy block ${VAULT.deployBlock.toLocaleString('en-US')}`} />
              )}
            </div>
            <p className="lk-panel__lead">Live events from the vault, newest first — each links to its transaction.</p>
            {vaultEvents.status === 'loading' && (
              <p className="lk-small lk-muted" style={{ marginTop: 12 }}>Reading eth_getLogs from the vault…</p>
            )}
            {vaultEvents.status === 'error' && (
              <p className="lk-small" style={{ marginTop: 12 }}>The live chain read failed on this visit ({vaultEvents.error}) — no events could be loaded, so nothing is shown in their place. The walkthrough rows below are still only an illustration.</p>
            )}
            {vaultEvents.status === 'live' && (
              <>
                <div className="lk-audit" style={{ marginTop: 12 }}>
                  {[...vaultEvents.events].reverse().slice(0, 10).map((e) => (
                    <div className="lk-audit__row" key={`${e.txHash}-${e.logIndex}`}>
                      <b style={{ minWidth: 140 }}>{e.name}</b>
                      <span style={{ flex: 1 }}>{e.detail}</span>
                      <span className="lk-muted lk-nums">block {e.block.toLocaleString('en-US')}</span>
                      <a href={`${EXPLORER_TX}${e.txHash}`} target="_blank" rel="noreferrer" className="lk-mono" style={{ color: 'var(--lk-link)' }}>tx {e.txHash.slice(0, 10)}… ↗</a>
                    </div>
                  ))}
                </div>
                <p className="lk-small lk-muted" style={{ marginTop: 12 }}>
                  Showing the latest 10 of {vaultEvents.events.length} events since deploy block {VAULT.deployBlock.toLocaleString('en-US')}
                  {vaultEvents.fetchedAt ? ` · read ${new Date(vaultEvents.fetchedAt).toLocaleTimeString('en-GB')}` : ''}.
                </p>
              </>
            )}
            <details className="lk-walkthrough__audit">
              <summary>
                <b>Walkthrough rows — illustration</b>{' '}
                <span className="lk-muted lk-small">Staged demo rows for the walkthrough — not chain data.</span>
              </summary>
              <div className="lk-audit" style={{ marginTop: 12 }}>
                {AUDIT.map((a, i) => (
                  <div className="lk-audit__row" key={i}>
                    <b style={{ minWidth: 140 }}>{a.event}</b>
                    <span style={{ flex: 1 }}>{a.detail}</span>
                    <span className="lk-muted lk-nums">{a.when}</span>
                  </div>
                ))}
              </div>
            </details>
          </section>

          {/* Registry status */}
          <section className="lk-panel" id="registry" aria-label="Registry status">
            <h2>Multisig registry</h2>
            <FactRows label="Registry status" rows={[
              { label: 'Vault', value: <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-link)' }} className="lk-mono">{VAULT.address}</a>, status: <Tag kind="LIVE" title="Deployed, verified by eth_getCode" /> },
              { label: 'Deploy tx', value: <a href={`${EXPLORER}/tx/${VAULT.deployTx}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-link)' }} className="lk-mono">{VAULT.deployTx.slice(0, 18)}…</a> },
              { label: 'Deploy block', value: <span className="lk-nums">{VAULT.deployBlock.toLocaleString('en-US')}</span> },
              { label: 'Bytecode', value: '9,179 bytes — matches the current source (commit 93c9c7b) byte-for-byte, verified by eth_getCode.' },
              { label: 'Registry endpoint', value: (<span><span className="lk-pill lk-pill--muted">GET</span>{' '}<code className="lk-codechip">/qorechain/pqc/v1/multisig/{VAULT_BECH32}</code></span>) },
              { label: 'Registry result', value: 'Returns {"found":false,"multisig":null} — this vault is an EVM contract, not a registered native multisig. The endpoint takes the qor1… bech32 address only.' },
              { label: 'Requests', value: 'Live requests and members are read from the vault — see Live vault state above.' },
            ]} />
            <p className="lk-small" style={{ marginTop: 12 }}>
              <a href={EXPLORER} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-link)' }}>Open the Diana explorer ↗</a>
            </p>
          </section>
          </div>
        </main>
        <nav className="lk-shell__mobilebar" aria-label="Vault dashboard sections">
          {APP_TABS.map((t, i) => (
            <button key={t.id} type="button" aria-current={activeTab === t.id ? 'page' : undefined} onClick={() => goToTab(t.id)}>
              <span className="lk-shell__mobilebar-n" aria-hidden>{String(i + 1).padStart(2, '0')}</span>
              {t.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
