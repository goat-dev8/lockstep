import { motion, useMotionValueEvent, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { useRef, useState } from 'react';
import { Rise } from './bits';

/**
 * Mechanism — the Lockstep mechanism drawn as one SVG line, driven by scroll.
 * Own code, own symbols (lock / keys / tumbler ticks / block countdown), in
 * the project's own paper-and-brass palette. The spine draws itself
 * (stroke line-draw), two member keys slide into the lock at Approve, twenty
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

const TICKS = 20;
const TICK_X0 = 530;

function LockIcon({ x, open, shackleDeg = -42 }: { x: number; open?: boolean; shackleDeg?: number }) {
  const shacklePath = `M${x + 12} ${122} V108 a12 12 0 0 1 24 0 V122`;
  const shackleEl = (
    <path d={shacklePath} fill="none" stroke="#6d5213" strokeWidth={5} strokeLinecap="round" />
  );
  return (
    <g>
      {open ? (
        /* explicit SVG rotate about the left hinge — exact, no CSS origin */
        <g transform={`rotate(${shackleDeg} ${x + 12} 122)`}>
          {shackleEl}
        </g>
      ) : (
        shackleEl
      )}
      <rect x={x} y={120} width={48} height={38} rx={6} fill="#fbfaf5" stroke="#6d5213" strokeWidth={2} />
      <circle cx={x + 24} cy={140} r={4} fill="#211d16" />
      <path d={`M${x + 21} 143 L${x + 27} 143 L${x + 24} 152 Z`} fill="#211d16" />
    </g>
  );
}

export function Mechanism() {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.8', 'end 0.35'] });
  const spineMotion = useTransform(scrollYProgress, (p) => (still ? 1 : p));
  const keyMotion = useTransform(scrollYProgress, (p) =>
    still ? 0 : p < 0.25 ? 44 : p > 0.5 ? 0 : 44 - ((p - 0.25) / 0.25) * 44);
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
            <Rise as="h2" className="lk-display lk-h2" text="The mechanism, drawn in one line." />
            <p className="lk-lead" style={{ marginTop: 14 }}>
              Scroll and the drawing builds itself: seal, approve, delay, release. Every moving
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
        <svg viewBox="0 0 960 250" className="lk-mech__svg" role="img" aria-label="Diagram: seal, approve, delay, release — the four stations of a Lockstep vault">
          {/* spine — draws itself with scroll */}
          <line x1={120} y1={70} x2={840} y2={70} stroke="#ddd5c2" strokeWidth={2} />
          <motion.line
            x1={120} y1={70} x2={840} y2={70} stroke="#8c6a1f" strokeWidth={2}
            style={{ pathLength: spineMotion }}
          />
          {STATIONS.map((s, i) => {
            const cx = 120 + i * 240;
            const on = i <= station;
            return (
              <g key={s.n}>
                <circle cx={cx} cy={70} r={16} fill={on ? '#8c6a1f' : '#fbfaf5'} stroke="#8c6a1f" strokeWidth={2} />
                <text x={cx} y={74.5} textAnchor="middle" fontSize={13} fontWeight={700}
                  fill={on ? '#fff8e6' : '#8c6a1f'} fontFamily="ui-monospace, Menlo, monospace">{s.n}</text>
                <text x={cx} y={228} textAnchor="middle" fontSize={11} letterSpacing={2}
                  fill="#4c463a" fontFamily="ui-monospace, Menlo, monospace">{s.label.toUpperCase()}</text>
              </g>
            );
          })}

          {/* station 1 — sealed lock */}
          <LockIcon x={96} />

          {/* station 2 — two keys slide into the lock */}
          <LockIcon x={336} />
          <motion.g style={{ x: keyMotion, opacity: keyOpacity }}>
            <g stroke="#8c6a1f" strokeWidth={3} fill="none" strokeLinecap="round">
              <circle cx={302} cy={140} r={7} />
              <path d="M309 140 H334 M322 140 v6 M329 140 v6" />
              <circle cx={418} cy={140} r={7} />
              <path d="M411 140 H386 M398 140 v6 M391 140 v6" />
            </g>
          </motion.g>

          {/* station 3 — block ticks fill one by one */}
          {Array.from({ length: TICKS }).map((_, i) => (
            <rect key={i} x={TICK_X0 + i * 7} y={146} width={5} height={16} rx={1.5}
              fill={i < ticks ? '#8c6a1f' : 'transparent'} stroke="#8c6a1f" strokeWidth={1.5} />
          ))}
          <text x={600} y={196} textAnchor="middle" fontSize={11} letterSpacing={1}
            fill="#4c463a" fontFamily="ui-monospace, Menlo, monospace">100 blocks</text>

          {/* station 4 — shackle swings open at the end */}
          <LockIcon x={816} open shackleDeg={shackleDeg} />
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
