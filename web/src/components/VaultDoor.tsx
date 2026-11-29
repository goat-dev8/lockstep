import { motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from './bits';
import { Lattice } from './Lattice';
import { snapshot, QUORUM } from '../lib/live';

/**
 * VaultDoor — the opening ritual. A pinned dial of three locks around a
 * vault door: scroll turns the dial, the locks open one by one (M1, M2, M3),
 * and the two door panels part slowly to let the light out. The whole
 * ceremony is scroll position — no pointer tracking anywhere. Reduced motion
 * shows the vault already open, and the section collapses to one screen.
 *
 * Own code, own symbols, in the project's paper-and-brass palette.
 *
 * Labels sit BELOW each lock body (labelY = y + 52) so all three read
 * clearly at any size, and the same three members are named again in the
 * HTML tally under the dial — the names exist in page text, not only in SVG.
 */
const LOCKS = [
  { id: 'M1', role: 'Ops', x: 320, y: 120, labelY: 172, openAt: 0.22 },
  { id: 'M2', role: 'Finance', x: 147, y: 420, labelY: 472, openAt: 0.48 },
  { id: 'M3', role: 'Security', x: 493, y: 420, labelY: 472, openAt: 0.72 },
];

/* Brass dust motes drifting around the dial — transform/opacity only, and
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

function DialLock({ x, y, labelY, label, open }: { x: number; y: number; labelY: number; label: string; open: boolean }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      {open ? (
        <g transform="rotate(-42 -11 0)">
          <path d="M-11 0 V-12 a11 11 0 0 1 22 0 V0" fill="none" stroke="#6d5213" strokeWidth={5} strokeLinecap="round" />
        </g>
      ) : (
        <path d="M-11 0 V-12 a11 11 0 0 1 22 0 V0" fill="none" stroke="#6d5213" strokeWidth={5} strokeLinecap="round" />
      )}
      <rect x={-22} y={0} width={44} height={34} rx={6} fill="#fbfaf5" stroke="#6d5213" strokeWidth={2} />
      <circle cx={0} cy={15} r={3.5} fill="#211d16" />
      <path d="M-3 17.5 H3 L0 26 Z" fill="#211d16" />
      <text x={0} y={labelY - y} textAnchor="middle" fontSize={13} fontWeight={700} letterSpacing={2} fill="#211d16"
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
  const keyhole = useTransform(scrollYProgress, (p) => (still ? 1 : p < 0.55 ? 0 : (p - 0.55) / 0.45));
  const cue = useTransform(scrollYProgress, (p) => (still ? 0 : p < 0.08 ? 1 - p / 0.08 : 0));
  /* Locks are discrete: state updates only when a lock actually flips
     (three moments in the whole scroll), never on every frame. */
  const [openLocks, setOpenLocks] = useState<boolean[]>(still ? [true, true, true] : [false, false, false]);
  const prevLocks = useRef(openLocks);
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    if (still) return;
    const next = LOCKS.map((l) => p >= l.openAt);
    if (next.some((v, i) => v !== prevLocks.current[i])) {
      prevLocks.current = next;
      setOpenLocks(next);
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
        stroke="#8c6a1f" strokeWidth={long ? 2.5 : 1.5} opacity={long ? 0.9 : 0.5} />
    );
  });

  return (
    <section className="lk-vault" id="top-vault" ref={ref}>
      <div className="lk-vault__pin">
        {/* The lattice canvas lives INSIDE the pin, like the layered
            gradients in index.css: the whole backdrop is painted on the
            sticky element, so it cannot drift across the screen while
            the pinned text stays put. */}
        <Lattice variant="paper" />
        <div className="lk-vault__copy" style={{ position: 'relative' }}>
          <Tag kind="SNAPSHOT" title={`Recorded snapshot captured ${snapshot.capturedAt}; upgraded to Live when the chain answers`} />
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
            <span>·</span><span>chain 9800 · testnet only</span>
          </div>
          <p className="lk-small lk-muted" style={{ marginTop: 8 }}>
            Accepted risks, stated up front: k colluding members can release; one member can veto. The demo secret is a sandbox credential — not real.
          </p>
        </div>

        <svg viewBox="0 0 640 640" className="lk-vault__dial" role="img"
          aria-label="A vault dial: three locks, M1, M2 and M3, around a vault door that opens as you scroll">
          <defs>
            <radialGradient id="lk-vault-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#e9c46a" stopOpacity="0.95" />
              <stop offset="55%" stopColor="#c9a13b" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#c9a13b" stopOpacity="0" />
            </radialGradient>
            <path id="lk-dial-ring" d="M320,320 m-245,0 a245,245 0 1,1 490,0 a245,245 0 1,1 -490,0" />
          </defs>

          {/* rim + turning tick ring + circular text */}
          <circle cx={320} cy={320} r={288} fill="none" stroke="#ddd5c2" strokeWidth={2} />
          <circle cx={320} cy={320} r={250} fill="none" stroke="#ddd5c2" strokeWidth={1.5} />
          <motion.g style={{ rotate: dialDeg, transformBox: 'fill-box', transformOrigin: 'center' }}>
            {ticks}
            <text fontSize={13} letterSpacing={3} fill="#77591a" fontFamily="ui-monospace, Menlo, monospace">
              <textPath href="#lk-dial-ring">TWO OF THREE · IN STEP · TWO OF THREE · IN STEP ·</textPath>
            </text>
          </motion.g>

          {/* light + keyhole behind the door */}
          <motion.circle cx={320} cy={320} r={128} fill="url(#lk-vault-glow)" style={{ opacity: glow }} />
          {/* light rays — they grow with the glow as the door parts */}
          <motion.g style={{ opacity: raysOpacity }} className="lk-vault__rays" aria-hidden>
            {Array.from({ length: 12 }, (_, i) => {
              const a = (i * 30 * Math.PI) / 180;
              return (
                <line key={i}
                  x1={320 + 132 * Math.cos(a)} y1={320 + 132 * Math.sin(a)}
                  x2={320 + 205 * Math.cos(a)} y2={320 + 205 * Math.sin(a)}
                  stroke="#e9c46a" strokeWidth={2.5} strokeLinecap="round" />
              );
            })}
          </motion.g>
          {/* brass dust drifting around the dial */}
          {DUST.map((d, i) => (
            <circle key={i} cx={d.x} cy={d.y} r={d.r} fill="#b08a2e" className="lk-vault__dust" aria-hidden
              style={{ animationDelay: `${d.d}s`, animationDuration: `${d.dur}s` }} />
          ))}
          <motion.g style={{ opacity: keyhole }}>
            <circle cx={320} cy={314} r={15} fill="#2a2113" />
            <path d="M316 322 H324 L320 338 Z" fill="#2a2113" />
          </motion.g>

          {/* the door — two panels that part with scroll */}
          <motion.g style={{ x: doorGapNeg }}>
            <path d="M320 192 A128 128 0 0 0 320 448 Z" fill="#6d5213" stroke="#4a3810" strokeWidth={2} />
            <circle cx={306} cy={320} r={9} fill="#f5f1e8" />
            <circle cx={306} cy={320} r={3.5} fill="#211d16" />
          </motion.g>
          <motion.g style={{ x: doorGap }}>
            <path d="M320 192 A128 128 0 0 1 320 448 Z" fill="#77591a" stroke="#4a3810" strokeWidth={2} />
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
            ? `Quorum ${QUORUM.needed} of ${QUORUM.members} — the delay starts, and any one member can still veto.`
            : `${openLocks.filter(Boolean).length} of ${QUORUM.members} members approved — ${QUORUM.needed} needed, the vault stays shut.`}
        </p>

        <motion.p className="lk-vault__cue" style={{ opacity: cue }} aria-hidden>SCROLL — THE VAULT OPENS ↓</motion.p>
      </div>
    </section>
  );
}
