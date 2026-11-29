import { useMotionValueEvent, useReducedMotion, useScroll } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Tag } from './bits';
import { Lattice } from './Lattice';
import { snapshot } from '../lib/live';

/**
 * VaultDoor — the opening ritual. A pinned dial of three locks around a
 * vault door: scroll turns the dial, the locks open one by one (M1, M2, M3),
 * and the two door panels part slowly to let the light out. The whole
 * ceremony is scroll position — no pointer tracking anywhere. Reduced motion
 * shows the vault already open, and the section collapses to one screen.
 *
 * Own code, own symbols, in the project's paper-and-brass palette.
 */
const LOCKS = [
  { id: 'M1', x: 320, y: 120, labelY: 172, openAt: 0.22 },
  { id: 'M2', x: 147, y: 420, labelY: 406, openAt: 0.48 },
  { id: 'M3', x: 493, y: 420, labelY: 406, openAt: 0.72 },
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
      <text x={0} y={labelY - y} textAnchor="middle" fontSize={12} letterSpacing={2} fill="#4c463a"
        fontFamily="ui-monospace, Menlo, monospace">{label}</text>
    </g>
  );
}

export function VaultDoor({ chain }: { chain: { block: number; source: 'live' | 'snapshot' } }) {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [dialDeg, setDialDeg] = useState(still ? 50 : 0);
  const [doorGap, setDoorGap] = useState(still ? 52 : 0);
  const [glow, setGlow] = useState(still ? 1 : 0.12);
  const [keyhole, setKeyhole] = useState(still ? 1 : 0);
  const [cue, setCue] = useState(1);
  const [openLocks, setOpenLocks] = useState<boolean[]>(still ? [true, true, true] : [false, false, false]);
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    if (still) return;
    setDialDeg(p * 50);
    setDoorGap(p * 52);
    setGlow(0.12 + p * 0.88);
    setKeyhole(p < 0.55 ? 0 : (p - 0.55) / 0.45);
    setCue(p < 0.08 ? 1 - p / 0.08 : 0);
    setOpenLocks(LOCKS.map((l) => p >= l.openAt));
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
      <Lattice variant="paper" />
      <div className="lk-vault__pin">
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
            <span className="lk-nums">Diana block <b>{chain.block.toLocaleString('en-US')}</b></span>
            <span>·</span><span>chain 9800 · testnet only</span>
          </div>
          <p className="lk-small lk-muted" style={{ marginTop: 12 }}>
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
          <g transform={`rotate(${dialDeg} 320 320)`}>
            {ticks}
            <text fontSize={13} letterSpacing={3} fill="#77591a" fontFamily="ui-monospace, Menlo, monospace">
              <textPath href="#lk-dial-ring">TWO OF THREE · IN STEP · TWO OF THREE · IN STEP ·</textPath>
            </text>
          </g>

          {/* light + keyhole behind the door */}
          <circle cx={320} cy={320} r={128} fill="url(#lk-vault-glow)" opacity={glow} />
          <g opacity={keyhole}>
            <circle cx={320} cy={314} r={15} fill="#2a2113" />
            <path d="M316 322 H324 L320 338 Z" fill="#2a2113" />
          </g>

          {/* the door — two panels that part with scroll */}
          <g transform={`translate(${-doorGap} 0)`}>
            <path d="M320 192 A128 128 0 0 0 320 448 Z" fill="#6d5213" stroke="#4a3810" strokeWidth={2} />
            <circle cx={306} cy={320} r={9} fill="#f5f1e8" />
            <circle cx={306} cy={320} r={3.5} fill="#211d16" />
          </g>
          <g transform={`translate(${doorGap} 0)`}>
            <path d="M320 192 A128 128 0 0 1 320 448 Z" fill="#77591a" stroke="#4a3810" strokeWidth={2} />
          </g>

          {/* three locks, opening one by one */}
          {LOCKS.map((l, i) => (
            <DialLock key={l.id} x={l.x} y={l.y} labelY={l.labelY} label={l.id} open={openLocks[i]} />
          ))}
        </svg>

        <p className="lk-vault__cue" style={{ opacity: cue }} aria-hidden>SCROLL — THE VAULT OPENS ↓</p>
      </div>
    </section>
  );
}
