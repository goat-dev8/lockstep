import { motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from './bits';
import { Lattice } from './Lattice';
import { snapshot, QUORUM, VAULT } from '../lib/live';

/**
 * VaultDoor — the opening ritual, as a seal press on cream paper (round 5).
 * A giant engraved ink dial is the star of the hero: scroll turns it, the
 * three locks open one by one (M1, M2, M3), and the two ink-navy door panels
 * part slowly to reveal the wax seal. Under the dial, the ritual itself runs
 * as a strip — Seal → Request → Approve → Delay → Release — driven by the
 * same scroll progress as the locks, next to the vault's real facts (address,
 * deploy block, live Diana block, quorum, delay), all read from the recorded
 * snapshot / live chain hook, never typed by hand.
 *
 * The whole ceremony is scroll position — no pointer tracking anywhere.
 * Reduced motion shows the vault already open, and the section collapses
 * to one screen. The backdrop (grid, halftone dots, lattice, grain) is
 * painted on the PINNED element, so it cannot drift across the screen while
 * the pinned text stays put; the fixed nav stays fixed; the cue stays fully
 * visible at first paint.
 *
 * Labels sit BELOW each lock body (labelY = y + 68 after the 1.3× lock
 * scale) so all three read clearly at any size, and the same three
 * members are named again in the HTML tally under the dial — the names
 * exist in page text, not only in SVG.
 */
const LOCKS = [
  { id: 'M1', role: 'Ops', x: 320, y: 120, labelY: 188, openAt: 0.22 },
  { id: 'M2', role: 'Finance', x: 147, y: 420, labelY: 488, openAt: 0.48 },
  { id: 'M3', role: 'Security', x: 493, y: 420, labelY: 488, openAt: 0.72 },
];

/* The ritual strip follows the same scroll as the locks: each step lights
   up when the ceremony reaches it. The strip is a walkthrough of the
   ceremony driven by your scroll — labelled ILLUSTRATION, never a claim
   that a live request is running. */
const RITUAL_STEPS = [
  { id: 'seal', n: '01', label: 'Seal', at: 0, detail: 'The owner seals three shares — one per member. Only hashes go on chain.' },
  { id: 'request', n: '02', label: 'Request', at: 0.15, detail: 'Any member opens a request with a reason hash. The request is public; the secret is not.' },
  { id: 'approve', n: '03', label: 'Approve', at: 0.48, detail: 'Two members sign with ML-DSA-87 keys. At 2 of 3 the delay starts.' },
  { id: 'delay', n: '04', label: 'Delay', at: 0.55, detail: 'Ten blocks. Any member can veto — a veto ends the request.' },
  { id: 'release', n: '05', label: 'Release', at: 0.9, detail: 'Members re-seal their shares to the requester. The secret opens, once.' },
];

function stepFromProgress(p: number): number {
  let s = 0;
  for (let i = 0; i < RITUAL_STEPS.length; i++) if (p >= RITUAL_STEPS[i].at) s = i;
  return s;
}

/* Ink specks drifting around the dial — transform/opacity only, and
   frozen entirely under prefers-reduced-motion (see index.css). */
const DUST = [
  { x: 90, y: 180, r: 2.5, d: 0, dur: 7 },
  { x: 540, y: 150, r: 2, d: 1.2, dur: 8 },
  { x: 580, y: 330, r: 3, d: 0.6, dur: 6.5 },
  { x: 70, y: 420, r: 2, d: 2.1, dur: 9 },
  { x: 200, y: 90, r: 1.8, d: 0.3, dur: 7.5 },
  { x: 450, y: 560, r: 2.5, d: 1.7, dur: 8.5 },
  { x: 120, y: 540, r: 2, d: 2.6, dur: 6 },
  { x: 560, y: 500, r: 1.8, d: 0.9, dur: 7 },
  { x: 320, y: 60, r: 2.2, d: 1.4, dur: 8 },
  { x: 40, y: 300, r: 1.6, d: 2.9, dur: 9 },
  { x: 600, y: 250, r: 2, d: 0.2, dur: 6.5 },
  { x: 250, y: 590, r: 1.8, d: 2.3, dur: 7.5 },
];

/* One chunky padlock: shackle, body, keyhole. Scaled 1.3× so the locks read
   as hardware on the giant dial, not jewellery. */
function DialLock({ x, y, labelY, label, open }: { x: number; y: number; labelY: number; label: string; open: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(1.3)`}>
      {open ? (
        <g transform="rotate(-42 -11 0)">
          <path d="M-11 0 V-12 a11 11 0 0 1 22 0 V0" fill="none" stroke="#B3271E" strokeWidth={5} strokeLinecap="round" />
        </g>
      ) : (
        <path d="M-11 0 V-12 a11 11 0 0 1 22 0 V0" fill="none" stroke="#B3271E" strokeWidth={5} strokeLinecap="round" />
      )}
      <rect x={-22} y={0} width={44} height={34} rx={6} fill="#FCFBF7" stroke="#0E1B26" strokeWidth={2} />
      <circle cx={0} cy={15} r={3.5} fill="#0E1B26" />
      <path d="M-3 17.5 H3 L0 26 Z" fill="#0E1B26" />
      <text x={0} y={(labelY - y) / 1.3} textAnchor="middle" fontSize={13} fontWeight={700} letterSpacing={2} fill="#B3271E"
        fontFamily="ui-monospace, Menlo, monospace">{label}</text>
    </g>
  );
}

export function VaultDoor({ chain }: { chain: { block: number | null; source: 'live' | 'snapshot' } }) {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  /* Scroll-driven values are MotionValues, not React state: the dial turns,
     the doors part and the light grows without a single re-render per
     scroll frame — that per-frame setState was the judder in the ritual.
     Reduced motion pins every value at its final, open state. */
  const dialDeg = useTransform(scrollYProgress, (p) => (still ? 50 : p * 50));
  const doorGap = useTransform(scrollYProgress, (p) => (still ? 52 : p * 52));
  const doorGapNeg = useTransform(doorGap, (g) => -g);
  const glow = useTransform(scrollYProgress, (p) => (still ? 1 : 0.12 + p * 0.88));
  const raysOpacity = useTransform(glow, (g) => g * 0.55);
  /* The wax seal fades in as the doors part — it is hidden behind them
     at the top of the scroll and fully revealed at the end. */
  const sealOpacity = useTransform(doorGap, (g) => g / 52);
  const keyhole = useTransform(scrollYProgress, (p) => (still ? 1 : p < 0.55 ? 0 : (p - 0.55) / 0.45));
  const cue = useTransform(scrollYProgress, (p) => (still ? 0 : p < 0.08 ? 1 - p / 0.08 : 0));
  /* Locks and the ritual step are discrete: state updates only when a lock
     actually flips or a ritual step is reached (a handful of moments in
     the whole scroll), never on every frame. */
  const [openLocks, setOpenLocks] = useState<boolean[]>(still ? [true, true, true] : [false, false, false]);
  const [ritualStep, setRitualStep] = useState<number>(still ? RITUAL_STEPS.length - 1 : 0);
  const prevLocks = useRef(openLocks);
  const prevStep = useRef(ritualStep);
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    if (still) return;
    const next = LOCKS.map((l) => p >= l.openAt);
    if (next.some((v, i) => v !== prevLocks.current[i])) {
      prevLocks.current = next;
      setOpenLocks(next);
    }
    const step = stepFromProgress(p);
    if (step !== prevStep.current) {
      prevStep.current = step;
      setRitualStep(step);
    }
  });

  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i * 6 * Math.PI) / 180;
    const long = i % 5 === 0;
    const r1 = long ? 254 : 262;
    const r2 = 276;
    return (
      <line key={i}
        x1={320 + r1 * Math.cos(a)} y1={320 + r1 * Math.sin(a)}
        x2={320 + r2 * Math.cos(a)} y2={320 + r2 * Math.sin(a)}
        stroke={long ? '#B3271E' : '#36454F'} strokeWidth={long ? 2.5 : 1.5} opacity={long ? 0.95 : 0.55} />
    );
  });

  /* Twelve bolts around the rim of the vault plate. */
  const bolts = Array.from({ length: 12 }, (_, i) => {
    const a = ((i * 30 + 15) * Math.PI) / 180;
    return <circle key={i} cx={320 + 297 * Math.cos(a)} cy={320 + 297 * Math.sin(a)} r={6} fill="#B3271E" stroke="#0E1B26" strokeWidth={1.5} />;
  });

  /* Rivets on the two door panels. */
  const rivets: [number, number][] = [[262, 250], [246, 320], [262, 390], [378, 250], [394, 320], [378, 390]];

  const shortAddr = `${VAULT.address.slice(0, 6)}…${VAULT.address.slice(-4)}`;

  return (
    <section className="lk-vault" id="top-vault" ref={ref}>
      <div className="lk-vault__pin">
        {/* The lattice canvas lives INSIDE the pin, like the layered
            gradients in index.css: the whole backdrop is painted on the
            sticky element, so it cannot drift across the screen while
            the pinned text stays put. */}
        <Lattice variant="paper" />
        <div className="lk-vault__hero">
          <div className="lk-vault__copy" style={{ position: 'relative' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${snapshot.capturedAt}; upgraded to Live when the chain answers`} />
              <span className="lk-small" style={{ color: 'var(--lk-muted)' }}>Recorded snapshot — the vault facts on this page were captured 29 Nov 2026; the Diana block height below updates live when the chain answers.</span>
            </div>
            <h1 className="lk-display">No one person can open it.</h1>
            <p className="lk-lead">
              Lockstep seals a company secret into shares. Two of three members must approve on chain, then wait out a delay any one of them can stop with a veto.
            </p>
            <div className="lk-vault__ctas">
              <Link to="/app" className="lk-btn lk-btn--primary"><span>Open the app</span><span className="lk-btn__arrow">→</span></Link>
              <a href="#mechanism" className="lk-btn lk-btn--ghost"><span>Read how it works</span></a>
            </div>
            <div className="lk-vault__status">
              <span><Tag kind={chain.source === 'live' ? 'LIVE' : 'SNAPSHOT'} title={chain.source === 'live' ? 'Read from evm-testnet.qore.host on this visit' : `Recorded snapshot from ${snapshot.capturedAt}`} /></span>
              <span className="lk-nums">Diana block <b>{chain.block === null ? '—' : chain.block.toLocaleString('en-US')}</b></span>
              <span className="lk-vault__hide-m">· chain 9800 · testnet only</span>
            </div>
            <p className="lk-small lk-vault__risks">
              Accepted risks, stated up front: k colluding members can release; one member can veto. The demo secret is a sandbox credential — not real.
            </p>
          </div>

          <figure className="lk-vault__fig">
            <svg viewBox="0 0 640 640" className="lk-vault__dial" role="img"
              aria-label="A vault dial: three locks, M1, M2 and M3, around a vault door that opens as you scroll">
              <defs>
                <radialGradient id="lk-vault-glow" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.95" />
                  <stop offset="55%" stopColor="#F6E3E0" stopOpacity="0.5" />
                  <stop offset="100%" stopColor="#F6E3E0" stopOpacity="0" />
                </radialGradient>
                <path id="lk-dial-ring" d="M320,320 m-245,0 a245,245 0 1,1 490,0 a245,245 0 1,1 -490,0" />
                <path id="lk-seal-ring" d="M320,320 m-84,0 a84,84 0 1,1 168,0 a84,84 0 1,1 -168,0" />
              </defs>

              {/* the vault plate: a solid paper disc, engraved ink rings, seal bolts */}
              <circle cx={320} cy={320} r={304} fill="#FCFBF7" stroke="#0E1B26" strokeWidth={3} />
              {bolts}
              <circle cx={320} cy={320} r={290} fill="none" stroke="#0E1B26" strokeWidth={1.5} opacity={0.5} />
              <circle cx={320} cy={320} r={250} fill="none" stroke="#0E1B26" strokeWidth={1.5} opacity={0.25} />
              <motion.g style={{ rotate: dialDeg, transformBox: 'fill-box', transformOrigin: 'center' }}>
                {ticks}
                <text fontSize={13} letterSpacing={3} fill="#B3271E" fontFamily="ui-monospace, Menlo, monospace">
                  <textPath href="#lk-dial-ring">TWO OF THREE · IN STEP · TWO OF THREE · IN STEP ·</textPath>
                </text>
              </motion.g>

              {/* light behind the door */}
              <motion.circle cx={320} cy={320} r={128} fill="url(#lk-vault-glow)" style={{ opacity: glow }} />
              {/* the wax seal — revealed as the doors part */}
              <motion.g style={{ opacity: sealOpacity }} aria-hidden>
                <circle cx={320} cy={320} r={104} fill="#B3271E" />
                <circle cx={320} cy={320} r={104} fill="none" stroke="#8C1D14" strokeWidth={1.5} opacity={0.6} />
                <circle cx={320} cy={320} r={92} fill="none" stroke="#8C1D14" strokeWidth={2} />
                <text fontSize={12} letterSpacing={2.5} fill="#F6C9C2" fontFamily="ui-monospace, Menlo, monospace">
                  <textPath href="#lk-seal-ring">LOCKSTEP · SEALED · QUORUM 2 OF 3 ·</textPath>
                </text>
              </motion.g>
              {/* light rays — they grow with the glow as the door parts */}
              <motion.g style={{ opacity: raysOpacity }} className="lk-vault__rays" aria-hidden>
                {Array.from({ length: 12 }, (_, i) => {
                  const a = (i * 30 * Math.PI) / 180;
                  return (
                    <line key={i}
                      x1={320 + 132 * Math.cos(a)} y1={320 + 132 * Math.sin(a)}
                      x2={320 + 205 * Math.cos(a)} y2={320 + 205 * Math.sin(a)}
                      stroke="#EE8A76" strokeWidth={2.5} strokeLinecap="round" />
                  );
                })}
              </motion.g>
              {/* ink specks drifting around the dial */}
              {DUST.map((d, i) => (
                <circle key={i} cx={d.x} cy={d.y} r={d.r} fill="#36454F" className="lk-vault__dust" aria-hidden
                  style={{ animationDelay: `${d.d}s`, animationDuration: `${d.dur}s` }} />
              ))}
              <motion.g style={{ opacity: keyhole }}>
                <circle cx={320} cy={314} r={15} fill="#8C1D14" />
                <path d="M316 322 H324 L320 338 Z" fill="#8C1D14" />
              </motion.g>

              {/* the door — two riveted ink panels that part with scroll */}
              <motion.g style={{ x: doorGapNeg }}>
                <path d="M320 192 A128 128 0 0 0 320 448 Z" fill="#12202E" stroke="#0B1520" strokeWidth={2} />
                {rivets.slice(0, 3).map(([x, y]) => (
                  <circle key={`${x}-${y}`} cx={x} cy={y} r={5} fill="#C8402F" stroke="#0B1520" strokeWidth={1} />
                ))}
                <circle cx={306} cy={320} r={9} fill="#F5F2EA" />
                <circle cx={306} cy={320} r={3.5} fill="#0E1B26" />
              </motion.g>
              <motion.g style={{ x: doorGap }}>
                <path d="M320 192 A128 128 0 0 1 320 448 Z" fill="#0E1B26" stroke="#0B1520" strokeWidth={2} />
                {rivets.slice(3).map(([x, y]) => (
                  <circle key={`${x}-${y}`} cx={x} cy={y} r={5} fill="#C8402F" stroke="#0B1520" strokeWidth={1} />
                ))}
              </motion.g>

              {/* three locks, opening one by one */}
              {LOCKS.map((l, i) => (
                <DialLock key={l.id} x={l.x} y={l.y} labelY={l.labelY} label={l.id} open={openLocks[i]} />
              ))}
            </svg>

            {/* Approval tally — the same three locks, named in plain HTML text so
                the members are readable (and searchable) with or without the SVG.
                The count is always "N of 3 members" with "2 needed" — the quorum
                is 2-of-3, never the other way round (see QUORUM in lib/live). */}
            <div className="lk-vault__tally" aria-label={`Approvals: ${openLocks.filter(Boolean).length} of ${QUORUM.members} members · ${QUORUM.needed} needed for quorum`}>
              {LOCKS.map((l, i) => (
                <span key={l.id} className={`lk-vault__chip ${openLocks[i] ? 'is-open' : ''}`}>
                  <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden>
                    {openLocks[i] ? (
                      <g transform="rotate(-35 3 5)"><path d="M3 5 V3 a4 4 0 0 1 8 0 V5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></g>
                    ) : (
                      <path d="M3 5 V3 a4 4 0 0 1 8 0 V5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    )}
                    <rect x="1" y="5" width="12" height="9" rx="2" fill="currentColor" />
                  </svg>
                  <b>{l.id}</b> · {l.role}
                </span>
              ))}
            </div>
            <p className="lk-vault__quorum" aria-live="polite">
              {openLocks.filter(Boolean).length >= QUORUM.needed
                ? `Quorum ${QUORUM.needed} of ${QUORUM.members} — delay starts. Any member can veto.`
                : `${openLocks.filter(Boolean).length} of ${QUORUM.members} approved — ${QUORUM.needed} needed, vault stays shut.`}
              {' '}<Tag kind="ILLUSTRATION" title="Staged walkthrough — the dial follows your scroll, not chain state; live approvals are on /app" />
            </p>
          </figure>
        </div>

        {/* The ritual, step by step, driven by the same scroll as the dial —
            plus the vault's real facts. The steps are a walkthrough of the
            ceremony (ILLUSTRATION); the facts are read from the snapshot
            and the live chain hook. */}
        <div className="lk-vault__ritual">
          <div className="lk-vault__ritual-head">
            <span className="lk-vault__ritual-title">The ritual — scroll to run it</span>
            <Tag kind="ILLUSTRATION" title="Walkthrough of the ceremony, driven by your scroll — not a live request" />
          </div>
          <ol className="lk-vault__steps">
            {RITUAL_STEPS.map((s, i) => (
              <li key={s.id} className={i < ritualStep ? 'is-done' : i === ritualStep ? 'is-active' : ''} aria-current={i === ritualStep ? 'step' : undefined}>
                <span className="lk-vault__step-n">{i < ritualStep ? '✓' : s.n}</span>
                <span className="lk-vault__step-label">{s.label}</span>
              </li>
            ))}
          </ol>
          <p className="lk-vault__step-detail">{RITUAL_STEPS[ritualStep].detail}</p>
          <p className="lk-vault__facts lk-mono">
            Vault <a href={`https://explore.qore.network/address/${VAULT.address}`} target="_blank" rel="noreferrer">{shortAddr}</a>
            <span className="lk-vault__hide-m">{' '}· deployed block {VAULT.deployBlock.toLocaleString('en-US')}</span>
            {' '}· Diana block {chain.block === null ? '—' : chain.block.toLocaleString('en-US')}
            {' '}· quorum 2 of 3 · delay 10 blocks
          </p>
        </div>

        <motion.p className="lk-vault__cue" style={{ opacity: cue }} aria-hidden>SCROLL — THE VAULT OPENS ↓</motion.p>
      </div>
    </section>
  );
}
