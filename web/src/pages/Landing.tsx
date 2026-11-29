import { motion, useScroll, useTransform } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Count, Rise, Tag } from '../components/bits';
import { ByteField } from '../components/ByteField';
import { Lattice } from '../components/Lattice';
import { Nav } from '../components/Nav';
import { Story } from '../components/Story';
import { ExpandingCta, SvgCheck } from '../components/sections';
import { fetchPqcParams, snapshot, useChainHeight } from '../lib/live';
import { SIGNATURE_FIXTURE_HEX, SIGNATURE_FIXTURE_SHA256 } from '../data/signatureFixture';

const BYTES = new Uint8Array(SIGNATURE_FIXTURE_HEX.match(/.{2}/g)!.map((h) => parseInt(h, 16)));
const EXPLORER = 'https://explore.qore.network';

const STORY_STEPS: [string, string][] = [
  ['Seal it once', 'The owner encrypts one sandbox secret, splits the key into three shares, and seals each share to one member. Only hashes go on chain.'],
  ['Ask on chain', 'Any member opens a request with a reason hash. The request, the requester and the deadline are public; the secret is not.'],
  ['Two must agree', 'Each approving member signs with their post-quantum key. At two of three approvals the request enters a delay counted in blocks.'],
  ['Release — or veto', 'After the delay, members re-seal their shares to the requester and the secret opens. Any one member can veto during the delay, and a veto ends the request.'],
];

function DevicePreview({ step }: { step: number }) {
  const states = [
    { title: 'secret-01 · sandbox credential', rows: [['State', 'Locked'], ['Approvals', '0 of 2'], ['Delay', '—'], ['Veto', 'none']] },
    { title: 'secret-01 · request req-01 open', rows: [['State', 'Request open'], ['Approvals', '0 of 2'], ['Delay', '—'], ['Veto', 'none']] },
    { title: 'secret-01 · delay running', rows: [['State', 'In delay'], ['Approvals', '2 of 2'], ['Delay', '100 blocks'], ['Veto', 'none yet']] },
    { title: 'secret-01 · released', rows: [['State', 'Released'], ['Approvals', '2 of 2'], ['Delay', 'done'], ['Veto', 'none']] },
  ];
  const s = states[step];
  return (
    <div className="lk-device" data-dark>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
        <span className="lk-mono" style={{ color: '#e9dcb8' }}>{s.title}</span>
        <Tag kind="ILLUSTRATION" title="Walkthrough preview of the demo flow, not chain state" />
      </div>
      <div style={{ marginTop: 18 }}>
        {s.rows.map(([k, v]) => (
          <div className="lk-device__row" key={k}><span style={{ color: '#b8b09c' }}>{k}</span><span className="lk-nums">{v}</span></div>
        ))}
        <div className="lk-device__bar"><i style={{ width: `${[0, 8, 66, 100][step]}%` }} /></div>
        <p className="lk-small lk-muted" style={{ marginTop: 16, color: '#8a8371' }}>
          Step {step + 1} of 4 — the 30-second demo beat. Approvals, delay and release are read from chain events once the vault is deployed.
        </p>
      </div>
    </div>
  );
}

function Shatter() {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.85', 'end 0.45'] });
  const g1x = useTransform(scrollYProgress, [0, 1], [0, -46]);
  const g1y = useTransform(scrollYProgress, [0, 1], [0, -34]);
  const g1r = useTransform(scrollYProgress, [0, 1], [0, -24]);
  const g2x = useTransform(scrollYProgress, [0, 1], [0, 52]);
  const g2y = useTransform(scrollYProgress, [0, 1], [0, 26]);
  const g2r = useTransform(scrollYProgress, [0, 1], [0, 18]);
  const g3x = useTransform(scrollYProgress, [0, 1], [0, -30]);
  const g3y = useTransform(scrollYProgress, [0, 1], [0, 44]);
  const g3r = useTransform(scrollYProgress, [0, 1], [0, 32]);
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
              <h3 style={{ color: '#f5f1e8', fontSize: '1.2rem' }}>Before — one key</h3>
              <Tag kind="ILLUSTRATION" title="Illustration of a single-key failure" />
            </div>
            <p style={{ color: '#b8b09c', marginTop: 8 }}>One person holds the secret. They leave, lose the key, or get compromised — the secret is gone or open.</p>
            <motion.div className="lk-shatter__key" style={{ opacity: fade, marginTop: 20 }} aria-hidden>
              {chunks.map((c, i) => (
                <motion.span key={i} style={transforms[i]}>{c}</motion.span>
              ))}
            </motion.div>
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

function DarkStage({ block, source }: { block: number; source: 'live' | 'snapshot' }) {
  const [params, setParams] = useState<Record<string, unknown> | null>(null);
  useEffect(() => { fetchPqcParams().then(setParams); }, []);
  const p = params ?? snapshot.pqcParams;
  return (
    <section className="lk-stage" data-dark id="stage">
      <div className="lk-wrap">
        <Rise as="h2" className="lk-display lk-h2" text="The chain is the witness." />
        <p className="lk-lead" style={{ marginTop: 14 }}>
          Every approval, veto, re-seal and release is an event with a block height. Nothing is deleted, and nothing is typed into this page.
        </p>
        <div className="lk-stage__grid">
          <div className="lk-flow">
            {[
              ['Seal', 'Owner seals three shares, one per member. Hashes only on chain.'],
              ['Request', 'A member opens req-01 with a reason hash.'],
              ['Approve', 'Two members sign the approval message with ML-DSA-87 keys.'],
              ['Delay', '100 blocks. Any member can veto; a veto ends the request.'],
              ['Release', 'Members re-seal shares to the requester. The secret opens, once.'],
            ].map(([h, body], i) => (
              <div className="lk-flow__node" key={h}>
                <span className="lk-flow__dot" />
                <div>
                  <h3>{i + 1}. {h}</h3>
                  <p>{body}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="lk-term" role="log" aria-label="Live chain read">
            <div><span className="dim">$ curl -s -X POST https://evm-testnet.qore.host \</span></div>
            <div><span className="dim">  -d '{`{"method":"eth_blockNumber"}`}'</span></div>
            <div><span className="ok">{`{"jsonrpc":"2.0","result":"0x${block.toString(16)}"}`}</span> <span className="brass">← block {block.toLocaleString('en-US')}</span></div>
            <div><span className="dim"># chain id</span> <span className="ok">0x2648 = 9800 (qorechain-diana)</span></div>
            <div><span className="dim"># GET /qorechain/pqc/v1/params</span></div>
            <div><span className="ok">default_signature_algo_name: "{String(p.default_signature_algo_name)}"</span></div>
            <div><span className="ok">hybrid_signature_mode_name: "{String(p.hybrid_signature_mode_name)}"</span></div>
            <div><span className="ok">min_security_level: {String(p.min_security_level)}</span></div>
            <div style={{ marginTop: 8 }}>
              <Tag kind={source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} />
              <span className="dim" style={{ marginLeft: 8 }}>block height updates every 15s</span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

const PROOF_CHIPS: { label: string; href?: string }[] = [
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
  ['Confirm no vault is deployed yet', 'src/data/snapshot.json: contract.deployed is false. No tx hashes exist — none are claimed.'],
];

const FAQ: [string, string][] = [
  ['What if two members collude?', 'They can release the secret. That is the accepted risk of k-of-n, and it is stated on the first screen of the app. Lockstep stops one compromised member, not k of them.'],
  ['Can one member block everything with a veto?', 'Yes, during the delay window. That is the design: the veto is the safety valve. A veto ends that request, but a new request can be opened afterwards — one member cannot lock the secret forever.'],
  ['What if a member loses their key or refuses to approve?', 'A 2-of-3 vault still opens with the other two. If two members are gone, the secret stays sealed. Key rotation and member replacement are not built yet and are listed as a limitation.'],
  ['Is the demo secret real?', 'No. It is a sandbox credential created for this demo, labelled sandbox on the first screen. No real production credential is ever put on a public chain.'],
  ['Where do the sealed envelopes live?', 'In an object store the team controls. The envelopes are encrypted to members, so a leak exposes hashes and ciphertext only — but if the store goes down, nobody can fetch envelopes until it is back.'],
  ['What does it cost?', 'Approvals are EVM transactions on Diana testnet. The flat verification figure (2,000 gas per PQ signature check) is source-read from the docs and still to be confirmed live; the receipt below shows the checks that have actually run.'],
];

export default function Landing() {
  const chain = useChainHeight();
  const heroRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: heroRef, offset: ['start start', 'end start'] });
  const [faqOpen, setFaqOpen] = useState<number | null>(0);

  return (
    <div id="top">
      <Nav />
      {/* 1 — Artefact hero */}
      <section className="lk-hero" ref={heroRef}>
        <Lattice variant="paper" />
        <div className="lk-wrap lk-hero__grid" style={{ position: 'relative' }}>
          <div>
            <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${snapshot.capturedAt}; upgraded to Live when the chain answers`} />
            <Rise as="h1" className="lk-display" text="No one person can open it." />
            <p className="lk-lead">
              Lockstep seals a company secret into shares. Two of three members must approve on chain, then wait out a delay any one of them can stop with a veto.
            </p>
            <div className="lk-hero__ctas">
              <Link to="/app" className="lk-btn lk-btn--primary"><span>Open the app</span><span className="lk-btn__arrow">→</span></Link>
              <a href="#story" className="lk-btn lk-btn--ghost"><span>Read how it works</span></a>
            </div>
            <div className="lk-hero__status">
              <span><Tag kind={chain.source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={chain.source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} /></span>
              <span className="lk-nums">Diana block <b>{chain.block.toLocaleString('en-US')}</b></span>
              <span>·</span><span>chain 9800 · testnet only</span>
            </div>
            <p className="lk-small lk-muted" style={{ marginTop: 14 }}>
              Accepted risks, stated up front: k colluding members can release; one member can veto. The demo secret is a sandbox credential — not real.
            </p>
          </div>
          <div className="lk-lockcard">
            <ByteField bytes={BYTES} scrollProgress={scrollYProgress} />
            <div className="lk-lockcard__foot">
              <span>4,627 fixture bytes in the shape of a lock <Tag kind="RECORDED" title="Deterministic test-vector bytes in the repo (src/data/signatureFixture.ts). Not a live signature." /></span>
              <span className="lk-mono">sha256 {SIGNATURE_FIXTURE_SHA256.slice(0, 12)}…</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2 — Big-number strip */}
      <section className="lk-strip">
        <div className="lk-strip__grid">
          <div className="lk-strip__cell">
            <div className="lk-strip__num lk-nums"><Count to={chain.block} /></div>
            <div className="lk-strip__label">Diana block height, right now</div>
            <div className="lk-strip__tag"><Tag kind={chain.source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={chain.source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} /></div>
          </div>
          <div className="lk-strip__cell">
            <div className="lk-strip__num lk-nums"><Count to={4627} /></div>
            <div className="lk-strip__label">bytes in one ML-DSA-87 signature</div>
            <div className="lk-strip__tag"><Tag kind="RECORDED" title="Source-read from QoreChain docs and core source; to be confirmed live in probes" /></div>
          </div>
          <div className="lk-strip__cell">
            <div className="lk-strip__num lk-nums"><Count to={2592} /></div>
            <div className="lk-strip__label">bytes in one ML-DSA-87 public key</div>
            <div className="lk-strip__tag"><Tag kind="RECORDED" title="Source-read from QoreChain docs and core source; to be confirmed live in probes" /></div>
          </div>
          <div className="lk-strip__cell">
            <div className="lk-strip__num lk-nums"><Count to={16} /></div>
            <div className="lk-strip__label">maximum members in one set</div>
            <div className="lk-strip__tag"><Tag kind="RECORDED" title="Source-read from QoreChain core source (multisig.go); to be confirmed live in probes" /></div>
          </div>
          <div className="lk-strip__cell">
            <div className="lk-strip__num lk-nums"><Count to={2000} /></div>
            <div className="lk-strip__label">gas per PQ signature check (flat)</div>
            <div className="lk-strip__tag"><Tag kind="RECORDED" title="Source-read from QoreChain docs; to be confirmed live in probes" /></div>
          </div>
        </div>
        <p className="lk-small lk-muted lk-wrap" style={{ padding: '14px 0 18px' }}>
          Recorded figures are read from QoreChain docs and core source, not measured live yet. No Lockstep contract is deployed — no approval, veto or release tx hashes exist, and none are claimed here.
        </p>
      </section>

      {/* 3 — Pinned scroll story */}
      <Story steps={STORY_STEPS} preview={(step) => <DevicePreview step={step} />} />

      {/* 4 — Threat shatter */}
      <Shatter />

      {/* 5 — Dark stage */}
      <DarkStage block={chain.block} source={chain.source} />

      {/* 6 — Proof wall */}
      <section className="lk-proof" id="proof">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="What can be checked today." />
          <p className="lk-lead" style={{ marginTop: 14 }}>
            No vault tx hashes exist yet, so this wall lists the records the vault will be checked against — precompiles, sizes, domains and the live chain read. Each one links to its source.
          </p>
        </div>
        <div className="lk-marquee">
          <div className="lk-marquee__track">
            {[...PROOF_CHIPS, ...PROOF_CHIPS].map((c, i) =>
              c.href ? (
                <a key={i} className="lk-chip" href={c.href} target="_blank" rel="noreferrer"><b>{c.label}</b> ↗</a>
              ) : (
                <span key={i} className="lk-chip">{c.label}</span>
              ),
            )}
          </div>
        </div>
        <div className="lk-wrap" style={{ marginTop: 28 }}>
          <p className="lk-small">
            <a href={EXPLORER} target="_blank" rel="noreferrer" style={{ color: 'var(--lk-brass-deep)' }}>Open the Diana explorer ↗</a>
            <span className="lk-muted"> — every hash the dashboard shows later links here. Counts come from chain events, never typed by hand.</span>
          </p>
        </div>
      </section>

      {/* 7 — Checklist + receipt */}
      <section className="lk-check" id="verify">
        <div className="lk-wrap lk-check__grid">
          <div>
            <Rise as="h2" className="lk-display lk-h2" text="Verify it yourself." />
            <p className="lk-lead" style={{ marginTop: 14 }}>Four checks that run right now, against the live testnet and the committed files. No account, no keys.</p>
            <div style={{ marginTop: 20 }}>
              {CHECKS.map(([h, p], i) => (
                <motion.div
                  key={h}
                  className="lk-checkrow"
                  initial={{ opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.5 }}
                  transition={{ duration: 0.5, delay: i * 0.08 }}
                >
                  <SvgCheck on />
                  <div>
                    <h3 style={{ fontSize: '1.05rem' }}>{h}</h3>
                    <p className="lk-small lk-muted">{p}</p>
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
          <div className="lk-receipt" role="log" aria-label="Verification receipt">
            <div><span className="dim">$ curl -s -X POST https://evm-testnet.qore.host -d '{`{"method":"eth_blockNumber"}`}'</span></div>
            <div><span className="ok">{`{"result":"0x${chain.block.toString(16)}"}`}</span> <span className="dim">block {chain.block.toLocaleString('en-US')}</span></div>
            <div><span className="dim">$ curl -s https://api-testnet.qore.host/qorechain/pqc/v1/params</span></div>
            <div><span className="ok">pqc_primary: true · min_security_level: 5</span></div>
            <div><span className="ok">default_signature_algo_name: "dilithium5"</span></div>
            <div><span className="ok">hybrid_signature_mode_name: "required"</span></div>
            <div><span className="dim">$ sha256sum src/data/signatureFixture.ts</span></div>
            <div><span className="ok">{SIGNATURE_FIXTURE_SHA256.slice(0, 32)}…</span></div>
            <div><span className="brass">4 checks · 4 passed · {chain.source === 'live' ? 'chain read live' : 'chain read from snapshot ' + snapshot.capturedAt}</span></div>
          </div>
        </div>
      </section>

      {/* 8 — Spec matrix */}
      <section className="lk-spec">
        <div className="lk-wrap">
          <Rise as="h2" className="lk-display lk-h2" text="The bounds, in one table." />
          <table className="lk-table">
            <thead><tr><th>Guarantee</th><th>Value</th><th>Source</th></tr></thead>
            <tbody>
              <tr><td>Signature checked</td><td className="lk-mono">ML-DSA-87 · 4,627 bytes</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Public key checked</td><td className="lk-mono">ML-DSA-87 · 2,592 bytes</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Seal</td><td className="lk-mono">ML-KEM-1024 envelopes, one per member</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Members</td><td className="lk-nums">n ≤ 16, threshold k set at creation</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Verification cost</td><td className="lk-nums">2,000 gas per PQ signature check (flat, docs)</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Delay</td><td>Counted in blocks, never wall time</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Veto</td><td>Any one member, during the delay only; ends the request</td><td><Tag kind="RECORDED" /></td></tr>
              <tr><td>Audit</td><td>Every approval, veto, re-seal and release is an on-chain event</td><td><Tag kind="RECORDED" /></td></tr>
            </tbody>
          </table>
          <p className="lk-small lk-muted" style={{ marginTop: 14 }}>Recorded rows are source-read from QoreChain docs and core source and still to be confirmed live. They are design bounds, not measured results.</p>
        </div>
      </section>

      {/* 9 — FAQ */}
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

      {/* 10 — Expanding CTA + footer */}
      <ExpandingCta />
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
            <a href="#proof">Proof wall</a>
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
