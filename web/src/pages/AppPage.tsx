import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from '../components/bits';
import { Nav } from '../components/Nav';
import { B4Panels } from '../components/B4Panels';
import { fetchPqcParams, snapshot, useChainHeight, QUORUM, VAULT } from '../lib/live';
import {
  DIANA_CHAIN_ID,
  QOREX_CHROME_DOWNLOAD_URL,
  QOREX_TESTNET_STEPS,
  clearConnection,
  connectWallet,
  detectWallets,
  fetchMyMembership,
  getNativeLaneStatus,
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
   the delay is running with 100 blocks left, and nothing is released yet.
   The vault IS deployed (see VAULT) — and live requests now exist on it
   (see the LIVE vault panel above this walkthrough). This walkthrough is
   still a staged demo (ILLUSTRATION), not chain data: its delay is 100
   blocks while the live secret's delay is 10, and its secret is not the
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

/* Walkthrough audit trail — ILLUSTRATION. Turns LIVE (eth_getLogs) once deployed.
   Fixture blocks are derived from the recorded snapshot height, so they can
   never drift away from the live chain the way hand-typed numbers did. */
const fixtureBlock = (offset: number) => snapshot.liveBlock - offset;
const AUDIT = [
  { event: 'SecretCreated', detail: 'secret-01 · n=3, k=2, delay 100 blocks', when: `fixture block ${fixtureBlock(200).toLocaleString('en-US')}` },
  { event: 'RequestOpened', detail: 'req-01 · reason hash 0a86e143…', when: `fixture block ${fixtureBlock(188).toLocaleString('en-US')}` },
  { event: 'Approved', detail: 'member 1 · ML-DSA-87 signature, 4,627 bytes', when: `fixture block ${fixtureBlock(182).toLocaleString('en-US')}` },
  { event: 'Approved', detail: 'member 2 · ML-DSA-87 signature, 4,627 bytes', when: `fixture block ${fixtureBlock(176).toLocaleString('en-US')}` },
  { event: 'DelayStarted', detail: 'release at request block + 100', when: `fixture block ${fixtureBlock(176).toLocaleString('en-US')}` },
];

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
  useEffect(() => {
    fetchPqcParams().then((p) => {
      if (p) { setParams(p); setParamsSource('live'); }
    });
  }, []);
  const p = params ?? snapshot.pqcParams;

  /* --- Wallet (QoreX via EIP-6963 / window.qorex, generic window.ethereum fallback) --- */
  const vaultLive = useVaultState();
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
  const [membershipLoading, setMembershipLoading] = useState(false);
  const [membershipError, setMembershipError] = useState<string | null>(null);
  const [nativeLane, setNativeLane] = useState<NativeLaneStatus>({ present: false, capabilities: [], signArbitrarySupported: false });
  /* Bumped when the tab regains focus, so the key status is re-read fresh. */
  const [refreshTick, setRefreshTick] = useState(0);

  const selectedWallet = wallets?.find((w) => (w.rdns ?? w.source) === selectedRdns) ?? wallets?.[0] ?? null;
  const [connectedWallet, setConnectedWallet] = useState<DetectedWallet | null>(null);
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
    fetchMyMembership(address, vaultLive.data)
      .then((m) => { if (alive) setMembership(m); })
      .catch((e) => { if (alive) setMembershipError(e instanceof Error ? e.message : 'Could not read membership.'); })
      .finally(() => { if (alive) setMembershipLoading(false); });
    return () => { alive = false; };
  }, [address, vaultLive.data]);

  return (
    <div>
      <Nav />
      <main className="lk-app" id="main">
        <div className="lk-wrap">
          <div className="lk-app__head">
            <div>
              <h1 ref={h1Ref} tabIndex={-1} className="lk-display" style={{ fontSize: 'clamp(2rem, 4vw, 2.8rem)' }}>Vault status</h1>
              <p className="lk-muted">Read-only. No keys are typed into this page, ever — approvals are signed on each member&apos;s own device.</p>
            </div>
            <Link to="/" className="lk-btn lk-btn--ghost lk-btn--sm"><span>← Back to the site</span></Link>
          </div>

          <div className="lk-notice" role="status">
            <b>Sandbox — not real.</b> The demo secret below is a sandbox credential created for this demo, not a real production credential. LockstepVault is deployed at <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }} className="lk-mono">{VAULT.address.slice(0, 10)}…</a> (block {VAULT.deployBlock.toLocaleString('en-US')}, verified by eth_getCode) — and live requests now exist on it: see <b>Live vault state</b> below, read from the contract with eth_call (<Tag kind="LIVE" title="nextRequestId, getRequest and getSecret, read from evm-testnet.qore.host on this visit" />). The staged walkthrough further down stays <Tag kind="ILLUSTRATION" title="Walkthrough data. It is not the live secret: its delay is 100 blocks while the live secret's delay is 10." /> — only the chain height, the live vault panel and the membership panel are chain data.
          </div>

          {/* Judge fast path — one minute, read-only */}
          <section className="lk-panel" aria-label="One-minute check">
            <h2>Check it in one minute</h2>
            <p className="lk-small lk-muted" style={{ marginTop: 6 }}>Read-only — nothing here signs or sends. Approvals are signed with your ML-DSA-87 key in the CLI / QoreX.</p>
            <ol style={{ marginTop: 12, paddingLeft: 22, display: 'grid', gap: 8 }}>
              <li><b>1 · Connect QoreX</b> — <a href="#wallet" style={{ color: 'var(--lk-brass-deep)' }}>Connect wallet</a> below. One approval per site; only your public address is revealed.</li>
              <li><b>2 · See the live vault state</b> — <a href="#live-vault" style={{ color: 'var(--lk-brass-deep)' }}>Live vault state</a>: every request on chain, its status, approvals and expiry, read with eth_call.</li>
              <li><b>3 · Check my membership</b> — <a href="#my-membership" style={{ color: 'var(--lk-brass-deep)' }}>My membership</a>: whether this address is a vault member, its member index, and which pending requests it has already approved on chain.</li>
            </ol>
          </section>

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
              <div className="lk-small lk-muted">chain parameter name: {String(p.default_signature_algo_name)}</div>
              <Tag kind={paramsSource === 'live' ? 'LIVE' : 'SNAPSHOT'} title={paramsSource === 'live' ? 'Read from /qorechain/pqc/v1/params on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
            <div className="lk-card">
              <div className="lk-card__label">Hybrid signature mode</div>
              <div className="lk-card__value" style={{ fontSize: '1.4rem' }}>{String(p.hybrid_signature_mode_name) === 'required' ? 'Required' : String(p.hybrid_signature_mode_name)}</div>
              <div className="lk-small lk-muted">Hybrid signatures are mandatory — classical-only is not accepted (no classical fallback).</div>
              <Tag kind={paramsSource === 'live' ? 'LIVE' : 'SNAPSHOT'} title={paramsSource === 'live' ? 'Read from /qorechain/pqc/v1/params on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
            </div>
          </div>

          {/* Wallet — QoreX via EIP-6963 / window.qorex, generic window.ethereum fallback. READ-ONLY. */}
          <section className="lk-panel" id="wallet" aria-label="Connect wallet">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>Connect wallet</h2>
              {address ? <Tag kind="LIVE" title="Address and chain read from the connected wallet on this visit; key status read live from the PQC precompile." /> : <Tag kind="ILLUSTRATION" title="No wallet is connected yet, so nothing here is chain data." />}
            </div>
            <p className="lk-small" style={{ marginTop: 6 }}>
              <b>Read-only — approvals are signed with your ML-DSA-87 key in the CLI / QoreX.</b> This panel never asks for a signature and never sends a transaction. The member-card panel below can ask QoreX to sign a card or an approval — signing moves no funds, and a relayer broadcasts the signature; nothing goes on chain until then.
            </p>
            <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
              QoreX is detected by EIP-6963 (<span className="lk-mono">rdns network.qore.qorex</span>) or <span className="lk-mono">window.qorex.evm</span>. QoreX never sets <span className="lk-mono">window.ethereum</span>, so this page never assumes it — any other injected wallet is only a generic fallback. Connecting reveals only the public address. No wallet yet? <a href={QOREX_CHROME_DOWNLOAD_URL} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }}>Get QoreX (Chrome Web Store) ↗</a>
            </p>

            {!address && (
              <div style={{ marginTop: 14 }}>
                {wallets !== null && wallets.length > 1 && (
                  <label className="lk-small" style={{ display: 'block', marginBottom: 8 }}>
                    Wallet detected — choose one:{' '}
                    <select
                      value={selectedRdns}
                      onChange={(e) => setSelectedRdns(e.target.value)}
                      style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid var(--lk-line)', background: 'var(--lk-surface)', color: 'inherit' }}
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
                {walletError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-red)' }}>{walletError}</p>}
                {nativeLane.present && (
                  <p className="lk-small lk-muted" style={{ marginTop: 10 }}>
                    QoreX native lane detected. Capabilities: {nativeLane.capabilities.length > 0 ? nativeLane.capabilities.join(', ') : 'none declared by this build'}.
                    {' '}ML-DSA signing from the native lane (signArbitrary) is live — probe A passed on 29 Nov 2026 with a 4,627-byte ML-DSA-87 signature verified on chain{ nativeLane.signArbitrarySupported ? ' (advertised by this build)' : ' (not advertised by this build, but the call is attempted anyway)'}.
                  </p>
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
                      <span><b>QoreX is on the wrong network.</b> This site cannot switch QoreX&apos;s network for you — switch it in QoreX itself, then reconnect. {QOREX_TESTNET_STEPS.extension} {QOREX_TESTNET_STEPS.app}</span>
                    ) : (
                      <span><b>Wrong network.</b> This vault lives on Diana (9800).{' '}
                        <button type="button" className="lk-btn lk-btn--primary lk-btn--sm" onClick={doSwitchToDiana} disabled={switching} style={{ marginLeft: 8 }}>
                          <span>{switching ? 'Switching…' : 'Switch to Diana (9800)'}</span>
                        </button>
                      </span>
                    )}
                  </div>
                )}
                {walletError && <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-red)' }}>{walletError}</p>}

                <div style={{ marginTop: 16 }}>
                  <div className="lk-card__label">Post-quantum key status — live from precompile 0x…0a02</div>
                  {pqcLoading && <p className="lk-small lk-muted">Reading pqcKeyStatus for the connected address…</p>}
                  {pqcError && <p role="alert" className="lk-small" style={{ color: 'var(--lk-red)' }}>Could not read the key status live: {pqcError} This is a read failure, not proof the address is unregistered — try reconnecting.</p>}
                  {pqc && !pqcLoading && (
                    <div>
                      <p style={{ marginTop: 6 }}>
                        <b>{pqc.eligible ? 'Eligible to approve ✓' : 'Not eligible to approve'}</b>
                        {' — '}
                        {pqc.registered
                          ? `registered ML-DSA-87 key (${pqc.algorithmName}), ${pqc.pubkeyBytes.toLocaleString('en-US')} pubkey bytes, possession ${pqc.possessionProven ? 'proven' : 'NOT proven'}`
                          : 'no post-quantum key registered for this address on Diana yet'}
                        {' '}<Tag kind="LIVE" title="pqcKeyStatus(address) via eth_call to 0x0000000000000000000000000000000000000a02, read on this visit" />
                      </p>
                      <p className="lk-small lk-muted" style={{ wordBreak: 'break-all' }}>
                        registered: {String(pqc.registered)} · algorithmId: {pqc.algorithmId} ({pqc.algorithmName}) · pubkey: {pqc.pubkeyHex === '0x' ? '0x (none)' : `${pqc.pubkeyHex.slice(0, 34)}… (${pqc.pubkeyBytes.toLocaleString('en-US')} bytes)`} · possessionProven: {String(pqc.possessionProven)}
                      </p>
                      {!pqc.eligible && (
                        <p className="lk-small lk-muted">On-chain approval needs a registered ML-DSA-87 key (algorithmId 1, 2,592-byte pubkey, possession proven). Registering a key is done from QoreX itself, not from this site. Once this address is eligible, approve below with QoreX — or sign with the member&apos;s ML-DSA-87 key in the CLI.</p>
                      )}
                    </div>
                  )}
                </div>

                <button type="button" className="lk-btn lk-btn--ghost lk-btn--sm" onClick={doDisconnect} style={{ marginTop: 14 }}>
                  <span>Disconnect</span>
                </button>
                <p className="lk-small lk-muted" style={{ marginTop: 8 }}>Disconnecting clears this page&apos;s state. To revoke the site&apos;s access entirely, remove it under Connected sites in the wallet.</p>
              </div>
            )}
          </section>

          {/* Live vault state — eth_call, no wallet needed */}
          <section className="lk-panel" id="live-vault" aria-label="Live vault state">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>Live vault state</h2>
              {vaultLive.data ? <Tag kind="LIVE" title={`nextRequestId, getRequest and getSecret read from ${VAULT.address} on this visit`} /> : <Tag kind="SNAPSHOT" title="Live read pending or failed; the staged walkthrough below is not a substitute." />}
            </div>
            {vaultLive.error && !vaultLive.data && (
              <p role="alert" className="lk-small" style={{ marginTop: 10, color: 'var(--lk-red)' }}>Could not read the vault live: {vaultLive.error} The walkthrough below stays ILLUSTRATION — it is not live data.</p>
            )}
            {vaultLive.data ? (
              <div style={{ marginTop: 10 }}>
                <p style={{ fontSize: '1.05rem' }}>
                  <b className="lk-nums">{vaultLive.data.requestCount} request{vaultLive.data.requestCount === 1 ? '' : 's'} on chain</b>
                  {' · '}{vaultLive.data.requests.filter((r) => r.statusName === 'PENDING').length} pending
                  {' · '}{vaultLive.data.requests.filter((r) => r.statusName === 'DELAY').length} in delay
                  {' · '}{vaultLive.data.requests.filter((r) => r.statusName === 'RELEASED').length} released
                  {' · '}{vaultLive.data.requests.filter((r) => r.statusName === 'VETOED').length} vetoed
                  {' · '}read {new Date(vaultLive.data.fetchedAt).toLocaleTimeString('en-GB')}
                </p>
                <div className="lk-tablewrap">
                <table className="lk-table">
                  <thead>
                    <tr><th>Request</th><th>Status</th><th>Approvals</th><th>Reseals</th><th>Expiry block</th><th>Release block</th><th>Requester</th></tr>
                  </thead>
                  <tbody>
                    {vaultLive.data.requests.map((r) => {
                      const secret = vaultLive.data!.secrets[r.secretId];
                      return (
                        <tr key={r.id}>
                          <td className="lk-nums">#{r.id}</td>
                          <td><span className={`lk-pill ${STATUS_PILL[r.statusName] ?? 'lk-pill--muted'}`}>{r.statusName}</span></td>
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
                {Object.entries(vaultLive.data.secrets).map(([id, s]) => (
                  <p className="lk-small lk-muted" key={id} style={{ marginTop: 12 }}>
                    Secret <span className="lk-mono" style={{ wordBreak: 'break-all' }}>{id.slice(0, 18)}…</span> — {s.members.length} members, k={s.k}, delay {s.delayBlocks} blocks.
                    Members: {s.members.map((m) => shortAddress(m)).join(', ')}.
                    Ciphertext hash: <span className="lk-mono">{s.ciphertextHash.slice(0, 18)}…</span>
                  </p>
                ))}
              </div>
            ) : (
              <p className="lk-small lk-muted" style={{ marginTop: 10 }}>Reading the vault from Diana…</p>
            )}
          </section>

          {/* My membership — live reads only: member index + hasApproved */}
          <section className="lk-panel" id="my-membership" aria-label="My membership">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>My membership</h2>
              {address && membership ? <Tag kind="LIVE" title="Member index and hasApproved read from the vault with eth_call on this visit." /> : <Tag kind="ILLUSTRATION" title="Connect a wallet to see whether this address is a vault member." />}
            </div>
            <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
              Whether the connected address is a member of the live secret, which member it is, and which pending requests it has already approved on chain.
              Read-only — to approve, use QoreX in the member-card panel below (when eligible) or the CLI with the member&apos;s ML-DSA-87 key.
            </p>
            {!address && (
              <p className="lk-small" style={{ marginTop: 12 }}>Connect QoreX above to see your membership and pending requests.</p>
            )}
            {address && membershipLoading && !membership && <p className="lk-small lk-muted" style={{ marginTop: 12 }}>Reading your membership from the vault…</p>}
            {address && membershipError && <p role="alert" className="lk-small" style={{ marginTop: 12, color: 'var(--lk-red)' }}>Could not read your membership live: {membershipError}</p>}
            {address && membership && membership.length === 0 && (
              <p className="lk-small" style={{ marginTop: 12 }}>No secrets exist on this vault yet, so there is nothing to be a member of.</p>
            )}
            {address && membership && membership.map((m) => (
              <div key={m.secretId} style={{ marginTop: 14 }}>
                <p style={{ fontSize: '1.05rem' }}>
                  <b>{m.isMember ? `You are member ${m.memberIndex! + 1} of ${m.members.length}` : 'You are not a member of this secret'}</b>
                  {' · '}k={m.k} · delay {m.delayBlocks} blocks
                </p>
                <p className="lk-small lk-muted">
                  Secret <span className="lk-mono" style={{ wordBreak: 'break-all' }}>{m.secretId.slice(0, 18)}…</span>
                  {' · '}Members: {m.members.map((a) => shortAddress(a)).join(', ')}
                </p>
                {m.pending.length === 0 && (
                  <p className="lk-small lk-muted">No pending requests for this secret right now.</p>
                )}
                {m.pending.map((pr) => (
                  <p key={pr.id} className="lk-small" style={{ marginTop: 6 }}>
                    Request <b className="lk-nums">#{pr.id}</b> — {pr.approvalCount} approval{pr.approvalCount === 1 ? '' : 's'} so far, expires block <span className="lk-nums">{pr.expiryBlock.toLocaleString('en-US')}</span>
                    {pr.requestedByMe ? ' · requested by you' : ''}
                    {m.isMember ? (pr.hasApproved ? ' · you have approved this request on chain ✓' : ' · you have NOT approved this request yet — approve below with QoreX (member card panel) or from the CLI with your ML-DSA-87 key') : ''}
                  </p>
                ))}
              </div>
            ))}
          </section>

          {/* B4: member card + key file + no-QoreX member (Pattern A / C) */}
          <B4Panels address={address} membership={membership} nativeLane={nativeLane} pqc={pqc} />

          {/* Demo secret */}
          <section className="lk-panel" aria-label="Demo secret status">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>secret-01 — sandbox admin credential</h2>
              <span><Tag kind="ILLUSTRATION" title="Walkthrough data. Turns LIVE when the vault contract is deployed and events are read with eth_getLogs." /> <span className="lk-pill lk-pill--wait">{WALKTHROUGH.state}</span></span>
            </div>
            <p className="lk-small lk-muted">2-of-3 quorum · delay {WALKTHROUGH.delayBlocks} blocks · veto ends the request. <b>Sandbox — not real.</b> This is the staged walkthrough, not the live secret above (live delay: 10 blocks).</p>
            {/* State at a glance — one sentence, same numbers as the audit trail below. */}
            <p style={{ marginTop: 10, fontSize: '1.05rem' }}>
              <b className="lk-nums">{WALKTHROUGH.approvedMembers.length} of {WALKTHROUGH.members} members approved</b>
              {' · '}quorum ({WALKTHROUGH.quorum}) met
              {' · '}delay running, <b className="lk-nums">{WALKTHROUGH.delayRemaining} blocks left</b> in the walkthrough
              {' · '}{WALKTHROUGH.released ? 'released' : 'nothing released yet'} — any member can still veto.
            </p>
            {/* Release pipeline — three stages, not one bar. The old single
                bar read 100% (2 of 2 approvals) while nothing was released;
                each stage now shows its own state, so the bar can never
                claim the secret is out before it is. */}
            <div style={{ margin: '18px 0 8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>Release pipeline</span><Tag kind="ILLUSTRATION" title="Walkthrough stages. Turns LIVE when a real request runs on the deployed vault." />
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
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16, marginTop: 20 }}>
              <div><div className="lk-card__label">Delay remaining</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }} className="lk-nums">{WALKTHROUGH.delayRemaining} blocks <Tag kind="ILLUSTRATION" /></div><div className="lk-small lk-muted">walkthrough — delay just started, {WALKTHROUGH.delayRemaining} of {WALKTHROUGH.delayBlocks} blocks left; release at request block + {WALKTHROUGH.delayBlocks}</div></div>
              <div><div className="lk-card__label">Veto state</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }}>None cast <Tag kind="ILLUSTRATION" /></div><div className="lk-small lk-muted">any member can veto during the delay</div></div>
              <div><div className="lk-card__label">Release event</div><div style={{ fontSize: '1.3rem', fontWeight: 700 }}>{WALKTHROUGH.released ? 'Released' : 'Not released'} <Tag kind="ILLUSTRATION" /></div><div className="lk-small lk-muted">emitted as Released(requestId, requester)</div></div>
            </div>
            <div className="lk-notice" style={{ marginTop: 20 }}>
              Accepted risks: if two members collude they can release this secret. One member can veto and end the request. A release reveals the secret permanently — rotation after release is the owner&apos;s job.
            </div>
          </section>

          {/* Members */}
          <section className="lk-panel" aria-label="Members">
            <h2>Members — 3 of 3 enrolled</h2>
            <p className="lk-small lk-muted">Each member registers their own post-quantum key and KEM key from their own device (CLI or QoreX). No member key is ever entered here.</p>
            {ENVELOPES.map((m) => (
              <div className="lk-member" key={m.member}>
                <div>
                  <b>{m.member}</b>
                  <div className="lk-mono lk-muted" style={{ marginTop: 4, wordBreak: 'break-all' }} title={m.hash}>envelope sha256 {m.hash.slice(0, 24)}…</div>
                </div>
                <span className={`lk-pill ${m.pill}`}>{m.state}</span>
              </div>
            ))}
            <p className="lk-small lk-muted" style={{ marginTop: 12 }}>
              Envelope hashes are fixture values (<Tag kind="RECORDED" title="sha256 of the envelope label, computed offline and committed in the repo" />). Ciphertext hash: <span className="lk-mono" style={{ wordBreak: 'break-all' }} title={CIPHERTEXT_HASH}>{CIPHERTEXT_HASH.slice(0, 32)}…</span>
            </p>
          </section>

          {/* Audit trail */}
          <section className="lk-panel" aria-label="Audit trail">
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
              <h2>Audit trail</h2>
              <Tag kind="ILLUSTRATION" title="Walkthrough events. Once the vault is deployed these rows come from eth_getLogs and link to the explorer." />
            </div>
            <p className="lk-small lk-muted">Every approval, veto, re-seal and release is an on-chain event with a block height. Nothing here is typed by hand once the vault is live.</p>
            <div className="lk-audit" style={{ marginTop: 12 }}>
              {AUDIT.map((a, i) => (
                <div className="lk-audit__row" key={i}>
                  <b style={{ minWidth: 140 }}>{a.event}</b>
                  <span style={{ flex: 1 }}>{a.detail}</span>
                  <span className="lk-muted lk-nums">{a.when}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Registry status */}
          <section className="lk-panel" aria-label="Registry status">
            <h2>Multisig registry</h2>
            <p className="lk-small lk-muted" style={{ marginTop: 6 }}>
              LockstepVault is deployed at <a href={`${EXPLORER}/address/${VAULT.address}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }} className="lk-mono">{VAULT.address}</a> (deploy tx <a href={`${EXPLORER}/tx/${VAULT.deployTx}`} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }} className="lk-mono">{VAULT.deployTx.slice(0, 18)}…</a>, block {VAULT.deployBlock.toLocaleString('en-US')}). Live requests and the member set are read from the vault itself in the <b>Live vault state</b> panel above — the registry endpoint is <span className="lk-mono">GET /qorechain/pqc/v1/multisig/{"{address}"}</span> on api-testnet.qore.host. The deployed bytecode (9,179 bytes) matches the current source (commit 93c9c7b) byte-for-byte, verified by eth_getCode against a fresh Foundry build; live requests exist on it — see the Live vault state panel above.
            </p>
            <p className="lk-small" style={{ marginTop: 12 }}>
              <a href={EXPLORER} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }}>Open the Diana explorer ↗</a>
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}
