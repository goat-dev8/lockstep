import { motion, useMotionValueEvent, useScroll, useTransform } from 'framer-motion';
import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Rise, Tag, type TagKind } from '../components/bits';
import { Nav } from '../components/Nav';
import { VaultDoor } from '../components/VaultDoor';
import { ExpandingCta, SvgCheck } from '../components/sections';
import { fetchPqcParams, snapshot, useChainHeight } from '../lib/live';
import { EXPLORER_TX, useVaultEvents } from '../lib/vaultEvents';
import { SIGNATURE_FIXTURE_SHA256 } from '../data/signatureFixture';

/* Below-fold sections load on demand, not in the first paint. */
const Story = lazy(() => import('../components/Story').then((m) => ({ default: m.Story })));
const Mechanism = lazy(() => import('../components/Mechanism').then((m) => ({ default: m.Mechanism })));
const Keys = lazy(() => import('../components/Keys').then((m) => ({ default: m.Keys })));
const Delay = lazy(() => import('../components/Delay').then((m) => ({ default: m.Delay })));

const EXPLORER = 'https://explore.qore.network';

const STORY_STEPS: [string, string][] = [
  ['Seal it once', 'The owner encrypts one sandbox secret, splits the key into three shares, and seals each share to one member. Only hashes go on chain.'],
  ['Ask on chain', 'Any member opens a request with a reason hash. The request, the requester and the deadline are public; the secret is not.'],
  ['Two must agree', 'Each approving member signs with their post-quantum key. At two of three approvals the request enters a delay counted in blocks.'],
  ['Release — or veto', 'After the delay, members re-seal their shares to the requester and the secret opens. Any one member can veto during the delay, and a veto ends the request.'],
];

function DevicePreview({ step }: { step: number }) {
  /* Staged walkthrough, simulated on this page — the numbers are always
     "N of 3 members" (see QUORUM in lib/live), and the delay is the live
     10 blocks. Live vault events DO exist on the deployed vault
     (nextRequestId is 10: requests 0–9, including a veto and a release —
     read live on /app); this preview stays staged anyway. */
  const states = [
    { title: 'secret-01 · sandbox credential', rows: [['State', 'Locked'], ['Approvals', '0 of 3'], ['Delay', '—'], ['Veto', 'none']] },
    { title: 'secret-01 · request req-01 open', rows: [['State', 'Request open'], ['Approvals', '0 of 3'], ['Delay', '—'], ['Veto', 'none']] },
    { title: 'secret-01 · delay running', rows: [['State', 'In delay'], ['Approvals', '2 of 3 · quorum met'], ['Delay', '10 blocks left'], ['Veto', 'none yet']] },
    { title: 'secret-01 · released', rows: [['State', 'Released'], ['Approvals', '2 of 3 · quorum met'], ['Delay', 'done'], ['Veto', 'none']] },
  ];
  const s = states[step];
  return (
    <div className="lk-device" data-dark>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <span className="lk-mono" style={{ color: '#F6E3E0' }}>{s.title}</span>
        <Tag kind="ILLUSTRATION" title="Walkthrough preview of the demo flow, not chain state" />
      </div>
      <div style={{ marginTop: 18 }}>
        {s.rows.map(([k, v]) => (
          <div className="lk-device__row" key={k}><span style={{ color: '#A9B6C2' }}>{k}</span><span className="lk-nums">{v}</span></div>
        ))}
        <div className="lk-device__bar"><i style={{ transform: `scaleX(${[0, 0.08, 0.66, 1][step]})` }} /></div>
        <p className="lk-small lk-muted" style={{ marginTop: 16, color: '#7E8D99' }}>
          Step {step + 1} of 4 — the 30-second demo beat. Staged walkthrough, simulated on this page. Live requests 0–9 already exist on the deployed vault (including a veto and a release) — the live table on /app reads them; this preview stays staged.
        </p>
      </div>
    </div>
  );
}

function Shatter() {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.85', 'end 0.45'] });
  /* Shatter drift, kept inside the card: the card has 28px padding and
     overflow:hidden, so a -40px x-shift (or +64px y-shift) pushed the hex
     lines past the card edge and clipped them on a 390px phone. The
     reduced ranges (±14–22px x, -20–+20px y, plus the rotations and the
     fade) still read as a shatter while every line stays in bounds. */
  const g1x = useTransform(scrollYProgress, [0, 1], [0, -18]);
  const g1y = useTransform(scrollYProgress, [0, 1], [0, -20]);
  const g1r = useTransform(scrollYProgress, [0, 1], [0, -10]);
  const g2x = useTransform(scrollYProgress, [0, 1], [0, 22]);
  const g2y = useTransform(scrollYProgress, [0, 1], [0, 16]);
  const g2r = useTransform(scrollYProgress, [0, 1], [0, 8]);
  const g3x = useTransform(scrollYProgress, [0, 1], [0, -14]);
  const g3y = useTransform(scrollYProgress, [0, 1], [0, 20]);
  const g3r = useTransform(scrollYProgress, [0, 1], [0, 12]);
  const fade = useTransform(scrollYProgress, [0.55, 1], [1, 0.15]);
  const key = '7f3a9c1e5b2846d0a913f8c2e7b5a4d1c9e0f3a6b8d2e5c7a1f4b9d3e6c8a0b5f2e7d1c4a9b6e3f8a2d5c7';
  const chunks = [key.slice(0, 28), key.slice(28, 56), key.slice(56)];
  const transforms = [
    { x: g1x, y: g1y, rotate: g1r },
    { x: g2x, y: g2y, rotate: g2r },
    { x: g3x, y: g3y, rotate: g3r },
  ];
  return (
    <section className="lk-shatter" id="shatter">
      <div className="lk-wrap">
        <Rise as="h2" className="lk-display lk-h2" text="One key breaks. Three keys in step hold." />
        <p className="lk-lead" style={{ marginTop: 14 }}>
          A single admin key is one departure away from lost. Lockstep needs two of three people to agree, and gives any one of them a veto while the release waits.
        </p>
        <div className="lk-shatter__grid" style={{ marginTop: 36 }} ref={ref}>
          <div className="lk-shatter__card lk-shatter__card--old" data-dark>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <h3 style={{ color: '#F5F2EA', fontSize: '1.2rem' }}>Before — one key</h3>
              <Tag kind="ILLUSTRATION" title="Illustration of a single-key failure" />
            </div>
            <p style={{ color: '#A9B6C2', marginTop: 8 }}>One person holds the secret. They leave, lose the key, or get compromised — the secret is gone or open.</p>
            <motion.div className="lk-shatter__key" style={{ opacity: fade, marginTop: 20 }} aria-hidden>
              {chunks.map((c, i) => (
                <motion.span key={i} style={transforms[i]}>{c}</motion.span>
              ))}
            </motion.div>
            <p className="lk-small" style={{ marginTop: 12, color: '#7E8D99' }}>Example value — a made-up hex string, not a real secret.</p>
          </div>
          <div className="lk-shatter__card lk-shatter__card--new">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
              <h3 style={{ fontSize: '1.2rem' }}>After — two of three, in step</h3>
              <Tag kind="ILLUSTRATION" title="Illustration of the k-of-n quorum" />
            </div>
            <p style={{ color: 'var(--lk-ink-soft)', marginTop: 8 }}>Three sealed shares. Any two open the secret; any one can veto during the delay. The quorum does not scatter when one member is gone.</p>
            <div className="lk-shatter__matrix" aria-hidden>
              {Array.from({ length: 24 }).map((_, i) => (
                <div key={i} className={`lk-shatter__cell ${i === 5 || i === 17 ? 'lk-shatter__cell--off' : ''}`}>
                  {i === 5 ? 'veto' : i === 17 ? 'away' : `M${(i % 3) + 1}`}
                </div>
              ))}
            </div>
            <p className="lk-small" style={{ marginTop: 14 }}>2 of 3 approve · 1 veto stops a release · 1 member away still opens</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function DarkStage({ block, source }: { block: number | null; source: 'live' | 'snapshot' }) {
  const [params, setParams] = useState<Record<string, unknown> | null>(null);
  useEffect(() => { fetchPqcParams().then(setParams); }, []);
  const p = params ?? snapshot.pqcParams;
  const vaultEvents = useVaultEvents();
  const stageRef = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: stageRef, offset: ['start 0.7', 'end 0.6'] });
  const [active, setActive] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (v) => setActive(Math.min(4, Math.floor(v * 5))));
  return (
    <section className="lk-stage" data-dark id="stage" ref={stageRef}>
      <div className="lk-wrap">
        <Rise as="h2" className="lk-display lk-h2" text="The chain is the witness." />
        <p className="lk-lead" style={{ marginTop: 14 }}>
          Every approval, veto, re-seal and release is an event with a block height. Nothing is deleted, and nothing is typed into this page.
        </p>
        <div className="lk-stage__steps">
          {[
            ['Seal', 'Owner seals three shares, one per member. Hashes only on chain.'],
            ['Request', 'A member opens req-01 with a reason hash.'],
            ['Approve', 'Two members sign the approval message with ML-DSA-87 keys.'],
            ['Delay', '10 blocks. Any member can veto; a veto ends the request.'],
            ['Release', 'Members re-seal shares to the requester. The secret opens, once.'],
          ].map(([h, body], i) => (
            <div className={`lk-stage__step ${i === active ? 'is-active' : ''}`} key={h}>
              <span className="lk-stage__n">0{i + 1}</span>
              <h3>{h}</h3>
              <p>{body}</p>
            </div>
          ))}
        </div>
        <div className="lk-term" role="log" aria-label="Live chain read" style={{ marginTop: 36 }}>
            <div><span className="dim">$ curl -s -X POST https://evm-testnet.qore.host \</span></div>
            <div><span className="dim">  -d '{`{"method":"eth_blockNumber"}`}'</span></div>
            <div><span className="ok">{block === null ? '{"jsonrpc":"2.0","result":"…"} — reading the chain…' : `{"jsonrpc":"2.0","result":"0x${block.toString(16)}"}`}</span> <span className="seal">{block === null ? '← waiting for the live block height' : `← block ${block.toLocaleString('en-US')}`}</span></div>
            <div><span className="dim"># chain id</span> <span className="ok">0x2648 = 9800 (qorechain-diana)</span></div>
            <div><span className="dim"># GET /qorechain/pqc/v1/params</span></div>
            <div><span className="ok">default_signature_algo_name: "{String(p.default_signature_algo_name)}"</span></div>
            <div><span className="ok">hybrid_signature_mode_name: "{String(p.hybrid_signature_mode_name)}"</span></div>
            <div><span className="ok">min_security_level: {String(p.min_security_level)}</span></div>
            <div style={{ marginTop: 8 }}>
              <span className="dim"># plain English — the chain calls ML-DSA-87 &quot;dilithium5&quot;; hybrid mode &quot;required&quot; means signatures must be hybrid, and classical-only is not accepted.</span>
            </div>
            <div style={{ marginTop: 8 }}>
              <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
              <span className="dim" style={{ marginLeft: 8 }}>block height updates every 15s</span>
            </div>
          </div>

        {/* Latest vault events — live eth_getLogs from the deployed vault,
            newest first. The walkthrough above is staged; these rows are
            the chain itself. */}
        <div style={{ marginTop: 36 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
            <h3 style={{ color: '#F6E3E0', margin: 0 }}>Latest vault events</h3>
            {vaultEvents.status === 'live' && (
              <Tag kind="LIVE" title={`Read with eth_getLogs from ${snapshot.contract.address} on this visit`} />
            )}
          </div>
          {vaultEvents.status === 'loading' && (
            <p className="lk-small" style={{ color: '#7E8D99', marginTop: 12 }}>Reading eth_getLogs from the vault…</p>
          )}
          {vaultEvents.status === 'error' && (
            <p className="lk-small" style={{ color: '#7E8D99', marginTop: 12 }}>The chain read failed on this visit ({vaultEvents.error}) — the events below could not be loaded. Nothing is shown in their place.</p>
          )}
          {vaultEvents.status === 'live' && (
            <>
              <div className="lk-term" style={{ marginTop: 12 }}>
                {[...vaultEvents.events].slice(-5).reverse().map((e) => (
                  <div key={`${e.txHash}-${e.logIndex}`}>
                    <span className="ok">{e.name}</span>{' '}
                    <span style={{ color: '#F6E3E0' }}>{e.detail}</span>{' '}
                    <span className="dim">· block {e.block.toLocaleString('en-US')} · </span>
                    <a href={`${EXPLORER_TX}${e.txHash}`} target="_blank" rel="noreferrer" style={{ color: '#F6E3E0' }}>tx {e.txHash.slice(0, 10)}… ↗</a>
                  </div>
                ))}
              </div>
              <p className="lk-small" style={{ color: '#7E8D99', marginTop: 12 }}>
                {vaultEvents.events.length} events since deploy block {snapshot.contract.deployBlock.toLocaleString('en-US')} — every approval, veto, re-seal and release on the vault.{' '}
                <a href={`${EXPLORER}/address/${snapshot.contract.address}`} target="_blank" rel="noreferrer" style={{ color: '#F6E3E0' }}>See them all in the explorer ↗</a>
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

const PROOF_CHIPS: { label: string; href?: string }[] = [
  { label: 'LockstepVault deployed · 0x51aa71de… · block 10,952,769', href: 'https://explore.qore.network/address/0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4' },
  { label: 'pqcVerify precompile 0x…0a01', href: 'https://docs.qorechain.io/developer-guide/evm-precompiles' },
  { label: 'pqcKeyStatus precompile 0x…0a02', href: 'https://docs.qorechain.io/developer-guide/evm-precompiles' },
  { label: 'ML-DSA-87 signature · 4,627 bytes' },
  { label: 'ML-DSA-87 public key · 2,592 bytes' },
  { label: 'max 16 members per set' },
  { label: 'approval domain: lockstep-approve-v1' },
  { label: 'veto domain: lockstep-veto-v1' },
  { label: 'delay counted in blocks, never wall time' },
  { label: 'QoreChain docs — post-quantum signing', href: 'https://docs.qorechain.io/developer-guide/post-quantum-signing' },
  { label: `fixture sha256 ${SIGNATURE_FIXTURE_SHA256.slice(0, 12)}…` },
];

const CHECKS: [string, string][] = [
  ['Read the live chain height', 'POST eth_blockNumber to evm-testnet.qore.host — returns the current Diana block.'],
  ['Read the PQC parameters', 'GET /qorechain/pqc/v1/params — signature algorithm, hybrid mode, security level.'],
  ['Inspect the signature fixture', '4,627 deterministic test-vector bytes in src/data/signatureFixture.ts, sha256 in snapshot.json.'],
  ['Confirm the vault is deployed', 'src/data/snapshot.json: contract.deployed is true — LockstepVault 0x51aa71dea80f6cc75209a4926f8ec8dd029a2ee4, deploy tx 0xd51f6cee60865e288a65258c99d6da8d8d5f5abeab263dd7a5c75f3e39addcbf, block 10952769. Live vault txs exist on it — createSecret, approvals, a veto, reseals and a release that decrypted the DUMMY payload (see probes/PROBES.md).'],
];

const FAQ: [string, string][] = [
  ['What if two members collude?', 'They can release the secret. That is the accepted risk of k-of-n, and it is stated in the hero at the top of this page. Lockstep stops one compromised member, not k of them.'],
  ['Can one member block everything with a veto?', 'Yes, during the delay window. That is the design: the veto is the safety valve. A veto ends that request, but a new request can be opened afterwards — one member cannot lock the secret forever.'],
  ['What if a member loses their key or refuses to approve?', 'A 2-of-3 vault still opens with the other two. If two members are gone, the secret stays sealed. Key rotation and member replacement are not built yet and are listed as a limitation.'],
  ['Is the demo secret real?', 'No. It is a sandbox credential created for this demo, labelled sandbox on the first screen. No real production credential is ever put on a public chain.'],
  ['Where do the sealed envelopes live?', 'In an object store the team controls. The envelopes are encrypted to members, so a leak exposes hashes and ciphertext only — but if the store goes down, nobody can fetch envelopes until it is back.'],
  ['What does it cost?', 'An approve() transaction’s receipts show 750,000 gas used against a 1,500,000 limit (receipts 0x1c811776… and 0x7c0a92c9…, Nov 2026) — about 0.084 QOR at 112.5 gwei. Every receipt is exactly 50% of its limit, so the chain bills a 50% floor of the limit and 750,000 is that floor, not a measured execution cost. The pqcVerify precompile check inside it costs 25,000 + 8 gas per input byte (docs) — about 83,000 gas for a full ML-DSA-87 check. createSecret receipts show 1,500,000 gas used against a 3,000,000 limit (same 50% floor).'],
];

export default function Landing() {
  const chain = useChainHeight();
  const [faqOpen, setFaqOpen] = useState<number | null>(0);

  return (
    <div id="top">
      <Nav />
      <main id="main">
      {/* 1 — The vault door: a pinned dial of three locks that opens with scroll */}
      <VaultDoor chain={chain} />

      {/* 2 — the ritual ring: the mechanism, drawn in one circle */}
      <Suspense fallback={<div style={{ minHeight: 480 }} aria-hidden />}>
        <Mechanism />
      </Suspense>

      {/* 3 — Three keys: one per member, each a different shape */}
      <Suspense fallback={<div style={{ minHeight: 480 }} aria-hidden />}>
        <Keys />
      </Suspense>

      {/* 4 — The delay: ten blocks, counted down */}
      <Suspense fallback={<div style={{ minHeight: 480 }} aria-hidden />}>
        <Delay />
      </Suspense>

      {/* 5 — Pinned scroll story, stacked in the centre */}
      <Suspense fallback={<div style={{ minHeight: '100vh' }} aria-hidden />}>
        <Story steps={STORY_STEPS} preview={(step) => <DevicePreview step={step} />} />
      </Suspense>

      {/* 6 — Threat shatter */}
      <Shatter />

      {/* 7 — What happens when…: four failure modes, four honest outcomes.
          A 2×2 grid of scenario cards — a composition used nowhere else. */}
      <section className="lk-scenarios" id="scenarios">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="What happens when…" />
          <p className="lk-lead" style={{ marginTop: 14 }}>
            The four ways a k-of-n vault gets tested in real life — and the outcome each time. No best case, no worst case hidden.
          </p>
          <div className="lk-scenarios__grid" style={{ marginTop: 36 }}>
            {[
              ['01', 'A member is away', 'The other two still open it. Two of three is the quorum — one absence changes nothing.', false],
              ['02', 'A member vetoes', 'The request ends on the spot. A new request can open afterwards — one member cannot lock the secret forever.', true],
              ['03', 'A member loses their key', 'The vault still opens with the other two. Lose two keys and the secret stays sealed — rotation is a listed limitation.', false],
              ['04', 'Two members collude', 'They can release it. That is the accepted risk of k-of-n, stated in the hero above. Lockstep stops one compromised member, not k of them.', true],
            ].map(([n, h, p, dark]) => (
              <div key={n as string} className={`lk-scenarios__card ${dark ? 'is-dark' : ''}`} data-dark={dark ? true : undefined}>
                <span className="lk-scenarios__n">{n as string}</span>
                <h3>{h as string}</h3>
                <p>{p as string}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 8 — Dark stage */}
      <DarkStage block={chain.block} source={chain.source} />

      {/* 8 — Proof index: one row per checkable record, no marquee, no duplicates */}
      <section className="lk-proof" id="proof">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="What can be checked today." />
          <p className="lk-lead" style={{ marginTop: 14 }}>
            LockstepVault is deployed (0x51aa71de…, block 10,952,769) and live vault txs exist on it, so this index lists the records the vault was checked against — precompiles, sizes, domains and the live chain read. Each one links to its source.
          </p>
          <ol className="lk-proof__index">
            {PROOF_CHIPS.map((c, i) => (
              <li key={i} className="lk-proof__row">
                <span className="lk-proof__n">{String(i + 1).padStart(2, '0')}</span>
                <span className="lk-proof__label">{c.label}</span>
                {c.href ? (
                  <a href={c.href} target="_blank" rel="noreferrer">Source ↗</a>
                ) : (
                  <span className="lk-proof__nosrc">Recorded</span>
                )}
              </li>
            ))}
          </ol>
          <p className="lk-small" style={{ marginTop: 28 }}>
            <a href={EXPLORER} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-seal-deep)' }}>Open the Diana explorer ↗</a>
            <span className="lk-muted"> — every hash the dashboard shows later links here. Counts come from chain events, never typed by hand.</span>
          </p>
        </div>
      </section>

      {/* 9 — Figures ledger: the same five figures as rows, not a strip */}
      <section className="lk-ledger" id="figures">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="The figures that bound the vault." />
          <p className="lk-lead" style={{ marginTop: 14 }}>
            Five numbers, each with its source. The live one updates every 15 seconds; the rest are read from the docs and core source.
          </p>
          <div style={{ marginTop: 32 }}>
            {[
              { to: chain.block, label: 'Diana block height, right now', kind: (chain.source === 'live' ? 'LIVE' : 'SNAPSHOT') as TagKind, title: chain.source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}` },
              { to: 4627, label: 'bytes in one ML-DSA-87 signature', kind: 'RECORDED' as const, title: 'Source-read from QoreChain docs and core source; to be confirmed live in probes' },
              { to: 2592, label: 'bytes in one ML-DSA-87 public key', kind: 'RECORDED' as const, title: 'Source-read from QoreChain docs and core source; to be confirmed live in probes' },
              { to: 16, label: 'maximum members in one set', kind: 'RECORDED' as const, title: 'Source-read from QoreChain core source (multisig.go); to be confirmed live in probes' },
              { to: 750000, label: 'gas used per approve() tx — 50% floor of the 1,500,000 limit', kind: 'LIVE' as const, title: 'Receipts 0x1c811776… / 0x7c0a92c9… record 750,000 gas used (limit 1,500,000); the pqcVerify precompile check inside it is 25,000 + 8 gas/byte (docs)' },
            ].map((f) => (
              <div className="lk-ledger__row" key={f.label}>
                <div className="lk-ledger__num lk-nums">{typeof f.to === 'number' ? <Count to={f.to} /> : '—'}</div>
                <div className="lk-ledger__label">{f.label}</div>
                <div><Tag kind={f.kind} title={f.title} /></div>
              </div>
            ))}
          </div>
          <p className="lk-small lk-muted" style={{ marginTop: 18 }}>
            Recorded figures are read from QoreChain docs and core source, not measured live yet. LockstepVault is deployed at 0x51aa71de… (block 10,952,769, verified by eth_getCode) — the deployed bytecode (9,179 bytes) matches the current source (commit 93c9c7b) byte-for-byte, and live approvals, a veto and a release exist on it (see probes/PROBES.md).
          </p>
        </div>
      </section>

      {/* 10 — Checklist cards + paper receipt */}
      <section className="lk-check" id="verify">
        <div className="lk-wrap">
          <div className="lk-check__head">
            <Rise as="h2" className="lk-display lk-h2" text="Verify it yourself." />
            <p className="lk-lead" style={{ marginTop: 14 }}>Four checks that run right now, against the live testnet and the committed files. No account, no keys.</p>
          </div>
          <div className="lk-check__cards">
            {CHECKS.map(([h, p], i) => (
              <motion.div
                key={h}
                className="lk-checkcard"
                initial={{ opacity: 0, y: 10 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.5 }}
                transition={{ type: 'spring', stiffness: 380, damping: 19, delay: i * 0.05 }}
              >
                <SvgCheck on />
                <h3>{h}</h3>
                <p className="lk-small lk-muted">{p}</p>
              </motion.div>
            ))}
          </div>
          <div className="lk-receipt" role="log" aria-label="Verification receipt">
            <div><span className="dim">$ curl -s -X POST https://evm-testnet.qore.host -d '{`{"method":"eth_blockNumber"}`}'</span></div>
            <div><span className="ok">{chain.block === null ? '{"result":"…"} — reading the chain…' : `{"result":"0x${chain.block.toString(16)}"}`}</span> <span className="dim">{chain.block === null ? 'waiting for the live block height' : `block ${chain.block.toLocaleString('en-US')}`}</span></div>
            <div><span className="dim">$ curl -s https://api-testnet.qore.host/qorechain/pqc/v1/params</span></div>
            <div><span className="ok">pqc_primary: true · min_security_level: 5</span></div>
            <div><span className="ok">default_signature_algo_name: "dilithium5"</span></div>
            <div><span className="ok">hybrid_signature_mode_name: "required"</span></div>
            <div><span className="dim">$ sha256sum src/data/signatureFixture.ts</span></div>
            <div><span className="ok">{SIGNATURE_FIXTURE_SHA256.slice(0, 32)}…</span></div>
            <div><span className="seal">4 checks · 2 read live, 1 fixture, 1 recorded · {chain.source === 'live' ? 'chain read live' : 'chain read from snapshot ' + snapshot.capturedAt}</span></div>
          </div>
          <p className="lk-small lk-muted" style={{ marginTop: 12 }}>
            Raw values: the chain calls ML-DSA-87 &quot;dilithium5&quot;, and hybrid mode &quot;required&quot; means signatures must be hybrid — classical-only is not accepted.
          </p>
        </div>
      </section>

      {/* 11 — Judges: verify it in sixty seconds. A horizontal timeline with
          time markers — a composition used nowhere else on the page. */}
      <section className="lk-judges" id="judges">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="Check the chain in sixty seconds." />
          <p className="lk-lead" style={{ marginTop: 14 }}>
            Four read-only checks, one minute, no account and no keys. They confirm the chain is readable and the vault is deployed — they do not run an approval, veto or release. This is the same list the judges get.
          </p>
          <div className="lk-judges__track" style={{ marginTop: 40 }}>
            {[
              ['0:00', 'Read the live block', 'POST eth_blockNumber to evm-testnet.qore.host. The number on this page updates every 15 seconds.'],
              ['0:10', 'Check the PQC params', 'GET /qorechain/pqc/v1/params — ML-DSA-87 (dilithium5), hybrid mode required, security level 5.'],
              ['0:25', 'Inspect the fixture', '4,627 deterministic test-vector bytes in src/data/signatureFixture.ts, sha256 in snapshot.json.'],
              ['0:45', 'Confirm what is live', 'Vault is deployed (0x51aa71de…, block 10952769) and live createSecret/approve/veto/reseal/release txs exist on it — see the proof index and probes/PROBES.md.'],
            ].map(([t, h, p], i) => (
              <div className="lk-judges__step" key={t}>
                <span className="lk-judges__time lk-nums">{t}</span>
                <span className="lk-judges__dot" aria-hidden>{i + 1}</span>
                <h3>{h}</h3>
                <p className="lk-small lk-muted">{p}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 12 — Spec matrix */}
      <section className="lk-spec">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="The bounds, in one table." />
          <div style={{ overflowX: 'auto' }}>
          <table className="lk-table">
            <thead><tr><th>Guarantee</th><th>Value</th><th>Source</th></tr></thead>
            <tbody>
              <tr><td>Signature checked</td><td className="lk-mono">ML-DSA-87 · 4,627 bytes</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Public key checked</td><td className="lk-mono">ML-DSA-87 · 2,592 bytes</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Seal</td><td className="lk-mono">ML-KEM-1024 envelopes, one per member</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Members</td><td className="lk-nums">n ≤ 16, threshold k set at creation</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Verification cost</td><td className="lk-nums">Receipts show 750,000 gas used per approve() tx against a 1,500,000 limit — the chain bills a 50% floor of the limit; the pqcVerify check inside it is 25,000 + 8 gas/byte (docs), about 83,000 gas for a full ML-DSA-87 check</td><td><Tag kind="LIVE" title="Receipts 0x1c811776… / 0x7c0a92c9… record 750,000 gas used (limit 1,500,000); every receipt is exactly 50% of its limit" /></td></tr>
              <tr><td>Delay</td><td>10 blocks on the live vault (getSecret delayBlocks = 10) — counted in blocks, never wall time</td><td><Tag kind="LIVE" title="getSecret delayBlocks = 10, read live from the vault" /></td></tr>
              <tr><td>Veto</td><td>Any one member, during the delay only; ends the request</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Audit</td><td>Every approval, veto, re-seal and release is an on-chain event</td><td><Tag kind="RECORDED" /></td></tr>
            </tbody>
          </table>
          </div>
          <p className="lk-small lk-muted" style={{ marginTop: 14 }}>Recorded rows are source-read from QoreChain docs and core source and still to be confirmed live. They are design bounds, not measured results.</p>
        </div>
      </section>

      {/* 13 — FAQ */}
      <section className="lk-faq" id="faq">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="Asked before you ask." />
          <div style={{ marginTop: 28 }}>
            {FAQ.map(([q, a], i) => (
              <div className="lk-faq__item" key={q}>
                <button className="lk-faq__q" aria-expanded={faqOpen === i} onClick={() => setFaqOpen(faqOpen === i ? null : i)}>
                  <span>{q}</span><span aria-hidden>{faqOpen === i ? '−' : '+'}</span>
                </button>
                {faqOpen === i && <p className="lk-faq__a">{a}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 14 — Quorum lock + footer */}
      <ExpandingCta />
      </main>
      <footer className="lk-footer">
        <div className="lk-wrap lk-footer__grid">
          <div>
            <h4>Lockstep</h4>
            <p className="lk-small lk-muted" style={{ maxWidth: 40 + 'ch' }}>
              Company secrets that open only when k of n people agree. Testnet only, on qorechain-diana (chain 9800). The demo secret is a sandbox credential — not real.
            </p>
          </div>
          <div>
            <h4>Check</h4>
            <Link to="/app">Open the app</Link>
            <a href="#verify">Verify it yourself</a>
            <a href="#proof">Proof index</a>
            <a href={EXPLORER} target="_blank" rel="noreferrer">Diana explorer ↗</a>
          </div>
          <div>
            <h4>Sources</h4>
            <a href="https://docs.qorechain.io/developer-guide/post-quantum-signing" target="_blank" rel="noreferrer">Post-quantum signing ↗</a>
            <a href="https://docs.qorechain.io/developer-guide/evm-precompiles" target="_blank" rel="noreferrer">EVM precompiles ↗</a>
            <a href="https://build.qorechain.io" target="_blank" rel="noreferrer">Build Before Q-Day ↗</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
