import { motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';
import { Rise } from './bits';

/**
 * Mechanism — the Lockstep mechanism drawn as a ring, driven by scroll.
 * Own code, own symbols (locks / keys / tumbler ticks / block countdown), in
 * the project's own paper-and-brass palette. The brass arc fills the ring
 * with scroll, two member keys slide down into the Approve lock, twenty
 * block ticks fill one by one through the Delay, and the Release shackle
 * swings open only at the end. No pointer tracking anywhere: the only input
 * is scroll position. Reduced motion shows the finished drawing statically.
 */
const STATIONS = [
  { n: '1', label: 'Seal', body: 'Owner seals three shares, one per member. Hashes only on chain.' },
  { n: '2', label: 'Approve', body: 'Two members sign with ML-DSA-87 keys. Any two of three.' },
  { n: '3', label: 'Delay', body: '100 blocks counted down. Any one member can veto; a veto ends it.' },
  { n: '4', label: 'Release', body: 'Members re-seal shares to the requester. The secret opens, once.' },
];

const READOUT = [
  'station 1 of 4 — sealed: 3 shares, hashes on chain',
  'station 2 of 4 — approvals 2 of 3 · ML-DSA-87',
  'station 3 of 4 — delay 100 blocks · any veto still stops it',
  'station 4 of 4 — delay done · the secret opens, once',
];

/* Stations on the ring, centre (480, 300), radius 215. */
const NODES = [
  { x: 480, y: 85, labelX: 480, labelY: 52, anchor: 'middle' as const },
  { x: 695, y: 300, labelX: 724, labelY: 304, anchor: 'start' as const },
  { x: 480, y: 515, labelX: 480, labelY: 548, anchor: 'middle' as const },
  { x: 265, y: 300, labelX: 236, labelY: 304, anchor: 'end' as const },
];
/* Locks just inside the ring, one per station. */
const LOCKS = [
  { cx: 480, cy: 152 },
  { cx: 631, cy: 300 },
  { cx: 480, cy: 448 },
  { cx: 329, cy: 300 },
];

const TICKS = 20;
const TICK_X0 = 390;

function RingLock({ cx, cy, open, shackleDeg = -42 }: { cx: number; cy: number; open?: boolean; shackleDeg?: number }) {
  const shacklePath = `M${cx - 12} ${cy - 2} V${cy - 16} a12 12 0 0 1 24 0 V${cy - 2}`;
  const shackleEl = (
    <path d={shacklePath} fill="none" stroke="#6d5213" strokeWidth={5} strokeLinecap="round" />
  );
  return (
    <g>
      {open ? (
        /* explicit SVG rotate about the left hinge — exact, no CSS origin */
        <g transform={`rotate(${shackleDeg} ${cx - 12} ${cy - 2})`}>
          {shackleEl}
        </g>
      ) : (
        shackleEl
      )}
      <rect x={cx - 24} y={cy - 2} width={48} height={38} rx={6} fill="#fbfaf5" stroke="#6d5213" strokeWidth={2} />
      <circle cx={cx} cy={cy + 14} r={4} fill="#211d16" />
      <path d={`M${cx - 3} ${cy + 17} L${cx + 3} ${cy + 17} L${cx} ${cy + 26} Z`} fill="#211d16" />
    </g>
  );
}

export function Mechanism() {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.8', 'end 0.35'] });
  const arcMotion = useTransform(scrollYProgress, (p) => (still ? 1 : p));
  const keyMotion = useTransform(scrollYProgress, (p) =>
    still ? 0 : p < 0.25 ? -44 : p > 0.5 ? 0 : -44 + ((p - 0.25) / 0.25) * 44);
  const keyOpacity = useTransform(scrollYProgress, (p) =>
    still ? 1 : p < 0.25 ? 0 : p > 0.4 ? 1 : (p - 0.25) / 0.15);
  const [shackleDeg, setShackleDeg] = useState(still ? -42 : 0);
  const [station, setStation] = useState(still ? 3 : 0);
  const [ticks, setTicks] = useState(still ? TICKS : 0);
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    if (still) return;
    setStation(Math.min(3, Math.floor(p * 4)));
    setTicks(p < 0.5 ? 0 : Math.min(TICKS, Math.round(((p - 0.5) / 0.25) * TICKS)));
    setShackleDeg(p < 0.75 ? 0 : ((p - 0.75) / 0.25) * -42);
  });

  return (
    <section className="lk-mech" id="mechanism" ref={ref}>
      <div className="lk-wrap">
        <div className="lk-mech__head">
          <div>
            <Rise as="h2" className="lk-display lk-h2" text="The mechanism, drawn in one circle." />
            <p className="lk-lead" style={{ marginTop: 14 }}>
              Scroll and the ring fills itself: seal, approve, delay, release. Every moving
              part is the mechanism — nothing here moves for decoration.
            </p>
          </div>
          <svg viewBox="0 0 110 110" className="lk-mech__badge" aria-hidden>
            <defs>
              <path id="lk-ring" d="M55,55 m-44,0 a44,44 0 1,1 88,0 a44,44 0 1,1 -88,0" />
            </defs>
            <g className="lk-spin-slow">
              <text fontSize={11.5} letterSpacing={2.5} fill="#8c6a1f" fontFamily="ui-monospace, Menlo, monospace">
                <textPath href="#lk-ring">TWO OF THREE · IN STEP ·</textPath>
              </text>
            </g>
            <g>
              <path d="M48 62 V54 a7 7 0 0 1 14 0 V62" fill="none" stroke="#8c6a1f" strokeWidth={3.5} strokeLinecap="round" />
              <rect x="42" y="60" width="26" height="20" rx="4" fill="#8c6a1f" />
              <circle cx="55" cy="68" r="2.5" fill="#fbfaf5" />
            </g>
          </svg>
        </div>

        <div className="lk-mech__scroll">
        <svg viewBox="0 0 960 640" className="lk-mech__svg" role="img" aria-label="Diagram: seal, approve, delay, release — the four stations of a Lockstep vault, arranged on a ring">
          {/* ring — the brass arc fills it with scroll */}
          <circle cx={480} cy={300} r={215} fill="none" stroke="#ddd5c2" strokeWidth={2} />
          <motion.circle cx={480} cy={300} r={215} fill="none" stroke="#8c6a1f" strokeWidth={3}
            transform="rotate(-90 480 300)" style={{ pathLength: arcMotion }} />
          {STATIONS.map((s, i) => {
            const node = NODES[i];
            const on = i <= station;
            return (
              <g key={s.n}>
                <circle cx={node.x} cy={node.y} r={16} fill={on ? '#8c6a1f' : '#fbfaf5'} stroke="#8c6a1f" strokeWidth={2} />
                <text x={node.x} y={node.y + 4.5} textAnchor="middle" fontSize={13} fontWeight={700}
                  fill={on ? '#fff8e6' : '#8c6a1f'} fontFamily="ui-monospace, Menlo, monospace">{s.n}</text>
                <text x={node.labelX} y={node.labelY} textAnchor={node.anchor} fontSize={11} letterSpacing={2}
                  fill="#4c463a" fontFamily="ui-monospace, Menlo, monospace">{s.label.toUpperCase()}</text>
              </g>
            );
          })}

          {/* centre emblem — the quorum itself */}
          <circle cx={480} cy={300} r={52} fill="#fbfaf5" stroke="#8c6a1f" strokeWidth={2} />
          <text x={480} y={308} textAnchor="middle" fontSize={26} fontWeight={700} fill="#211d16"
            fontFamily="'Iowan Old Style', Georgia, serif">2/3</text>
          <text x={480} y={328} textAnchor="middle" fontSize={10} letterSpacing={2} fill="#4c463a"
            fontFamily="ui-monospace, Menlo, monospace">QUORUM</text>

          {/* station 1 — sealed lock */}
          <RingLock cx={LOCKS[0].cx} cy={LOCKS[0].cy} />

          {/* station 2 — two keys slide down into the lock */}
          <RingLock cx={LOCKS[1].cx} cy={LOCKS[1].cy} />
          <motion.g style={{ y: keyMotion, opacity: keyOpacity }}>
            <g stroke="#8c6a1f" strokeWidth={3} fill="none" strokeLinecap="round">
              <circle cx={615} cy={232} r={7} />
              <path d="M615 239 V284 M615 270 h-7 M615 278 h-7" />
              <circle cx={647} cy={232} r={7} />
              <path d="M647 239 V284 M647 270 h7 M647 278 h7" />
            </g>
          </motion.g>

          {/* station 3 — block ticks fill one by one */}
          <RingLock cx={LOCKS[2].cx} cy={LOCKS[2].cy} />
          {Array.from({ length: TICKS }).map((_, i) => (
            <rect key={i} x={TICK_X0 + i * 9} y={566} width={5} height={16} rx={1.5}
              fill={i < ticks ? '#8c6a1f' : 'transparent'} stroke="#8c6a1f" strokeWidth={1.5} />
          ))}
          <text x={480} y={606} textAnchor="middle" fontSize={11} letterSpacing={1}
            fill="#4c463a" fontFamily="ui-monospace, Menlo, monospace">100 blocks</text>

          {/* station 4 — shackle swings open at the end */}
          <RingLock cx={LOCKS[3].cx} cy={LOCKS[3].cy} open shackleDeg={shackleDeg} />
        </svg>
        </div>

        <div className="lk-mech__caps">
          {STATIONS.map((s, i) => (
            <div key={s.n} className={`lk-mech__cap ${i === station ? 'is-active' : ''}`}>
              <h3>{s.n}. {s.label}</h3>
              <p>{s.body}</p>
            </div>
          ))}
        </div>
        <p className="lk-mech__readout" aria-live="polite">{READOUT[station]}</p>
      </div>
    </section>
  );
}
