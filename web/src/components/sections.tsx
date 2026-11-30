import { motion, useMotionValueEvent, useReducedMotion, useScroll } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Rise } from './bits';
import { Lattice } from './Lattice';

const DRAW = { off: { strokeDashoffset: 1 }, on: { strokeDashoffset: 0 } };

export function SvgCheck({ on }: { on: boolean }) {
  const still = useReducedMotion();
  const v = on || still;
  return (
    <svg viewBox="0 0 40 40" className="lk-check__svg" aria-hidden>
      <circle cx="20" cy="20" r="17" className="lk-check__track" />
      <motion.circle cx="20" cy="20" r="17" className="lk-check__ring" pathLength={1} strokeDasharray="1 1"
        variants={DRAW} initial={still ? 'on' : 'off'} animate={v ? 'on' : 'off'}
        transition={{ duration: 0.7, ease: [0.65, 0, 0.35, 1] }} style={{ rotate: -90, transformOrigin: '50% 50%' }} />
      <motion.path d="M12.5 20.5 18 26l10-11" className="lk-check__tick" pathLength={1} strokeDasharray="1 1"
        variants={DRAW} initial={still ? 'on' : 'off'} animate={v ? 'on' : 'off'}
        transition={{ duration: 0.4, delay: v && !still ? 0.55 : 0 }} />
    </svg>
  );
}

/**
 * Quorum lock — the Lockstep final CTA. Scroll drives the mechanism itself:
 * three member keys arrive in step; the moment the second approval lands the
 * shackle swings open and the veto delay counts down block by block (10 → 0,
 * the live delay — see QUORUM in lib/live).
 * No generic expanding card: the lock opening IS the animation.
 */
export function ExpandingCta() {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start start'] });
  const [quorum, setQuorum] = useState(still ? { approvals: 2, blocks: 0 } : { approvals: 0, blocks: 10 });
  const [lock, setLock] = useState(still ? { deg: -42, kx: 0, kr: 25, ko: 1 } : { deg: 0, kx: 40, kr: 0, ko: 0 });
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    if (still) return;
    const approvals = p < 0.3 ? 0 : p < 0.6 ? 1 : p < 0.9 ? 2 : 3;
    const blocks = approvals < 2 ? 10 : Math.max(0, Math.round((1 - (p - 0.6) / 0.4) * 10));
    setQuorum((q) => (q.approvals === approvals && q.blocks === blocks ? q : { approvals, blocks }));
    /* Shackle + key are driven by explicit SVG transforms (rotate about a
       named point), not CSS transform-origin — so the swing is exact. */
    const deg = p < 0.45 ? 0 : p > 0.9 ? -42 : ((p - 0.45) / 0.45) * -42;
    const kx = p < 0.55 ? 40 : p > 0.9 ? 0 : 40 - ((p - 0.55) / 0.35) * 40;
    const kr = p < 0.6 ? 0 : p > 0.9 ? 25 : ((p - 0.6) / 0.3) * 25;
    const ko = p < 0.55 ? 0 : p > 0.7 ? 1 : (p - 0.55) / 0.15;
    setLock((l) => (l.deg === deg && l.kx === kx && l.kr === kr && l.ko === ko ? l : { deg, kx, kr, ko }));
  });
  const state =
    quorum.approvals < 2
      ? `${quorum.approvals} of 3 approvals · shackle shut`
      : quorum.blocks > 0
        ? `quorum reached · shackle open · delay ${quorum.blocks} blocks — any veto still stops it`
        : 'delay done · the secret opens, once';
  return (
    <section ref={ref} className="lk-final">
      <div className="lk-final__card" data-dark>
        <Lattice variant="accent" spacing={30} intensity={0.9} scrollFollow={false} />
        <div className="lk-final__in">
          <div className="lk-quorum" aria-hidden>
            <svg viewBox="0 0 120 120" className="lk-quorum__lock">
              {/* shackle swings open around its left hinge */}
              <g transform={`rotate(${lock.deg} 42 62)`}>
                <path d="M42 62 V44 a18 18 0 0 1 36 0 V62" fill="none" stroke="#F5F2EA" strokeWidth="9" strokeLinecap="round" />
              </g>
              <rect x="28" y="58" width="64" height="48" rx="9" fill="#F5F2EA" />
              <circle cx="60" cy="78" r="7" fill="#0B1520" />
              <path d="M56 82 L64 82 L60 96 Z" fill="#0B1520" />
              {/* key slides in and turns 25° — painted after the body so its
                  shaft visibly reaches the keyhole instead of hiding behind it */}
              <g transform={`translate(${lock.kx} 0) rotate(${lock.kr} 96 78)`} opacity={lock.ko}>
                <g stroke="#F5F2EA" strokeWidth={3} fill="none" strokeLinecap="round">
                  <circle cx={96} cy={78} r={7} />
                  <path d="M89 78 H64 M72 78 v6 M80 78 v6" />
                </g>
              </g>
            </svg>
            <div className="lk-quorum__keys">
              {['M1', 'M2', 'M3'].map((m, i) => (
                <span key={m} className={`lk-quorum__key ${i < quorum.approvals ? 'is-on' : ''}`}>{m} ✓</span>
              ))}
            </div>
            <p className="lk-quorum__state">{state}</p>
          </div>
          <Rise as="h2" className="lk-display" text="Check the vault before you trust it." />
          <p>Read-only here. No keys, no signing, no secrets typed into a page. The dashboard mixes live chain data with staged walkthrough panels — every panel is tagged LIVE or ILLUSTRATION, so you can tell which is which.</p>
          <p className="lk-small" style={{ color: '#A9B6C2' }}>The lock above is a scroll-driven illustration of the walkthrough — the live vault's requests are read on /app, not here.</p>
          <Link to="/app" className="lk-btn lk-btn--light"><span>Open the app</span><span className="lk-btn__arrow">→</span></Link>
          <p className="lk-final__note">Testnet only. The demo secret is a sandbox credential, never a real one.</p>
        </div>
      </div>
    </section>
  );
}
