import { useMotionValueEvent, useReducedMotion, useScroll } from 'framer-motion';
import { useRef, useState } from 'react';
import { Rise } from './bits';

/**
 * Delay — the vault opens slowly. A full-bleed dark band with one giant
 * number: 10 blocks counting down as you scroll through the section, and
 * ten block ticks filling behind it. Any one member can veto while
 * the number is still falling. Scroll is the only input; reduced motion
 * shows the delay already done.
 *
 * The number is an ILLUSTRATION of the live 10-block delay (getSecret
 * delayBlocks = 10, verified live 29 Nov 2026), shown by scrolling — it is
 * not a live countdown — it replays the live 10-block delay by scrolling.
 * Live requests are read on /app; this section shows the delay, not a
 * request in progress.
 */
const TOTAL = 10;

export function Delay() {
  const ref = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start 0.85', 'end 0.4'] });
  const [left, setLeft] = useState(still ? 0 : TOTAL);
  useMotionValueEvent(scrollYProgress, 'change', (p) => {
    if (still) return;
    setLeft(Math.max(0, Math.ceil((1 - p) * TOTAL)));
  });
  const filled = TOTAL - left;

  return (
    <section className="lk-delay" data-dark id="delay" ref={ref}>
      <div className="lk-wrap" style={{ textAlign: 'center' }}>
        <p className="lk-mono" style={{ color: '#b8b09c', letterSpacing: 3, fontSize: 12 }}>THE DELAY</p>
        <Rise as="h2" className="lk-display lk-h2" text="Ten blocks. Nobody can rush it." />
        <p className="lk-lead" style={{ marginTop: 14, color: '#b8b09c' }}>
          After two approvals, the release waits out a delay counted in blocks — never wall time.
          Any one member can veto; a veto ends the request.
        </p>
        <p className="lk-small" style={{ marginTop: 10, color: '#8a8371' }}>
          Illustration — the live {TOTAL}-block delay, shown by scrolling. Live requests are read on /app.
        </p>
        <div className="lk-delay__num lk-nums" aria-live="polite">{left}</div>
        <p className="lk-mono" style={{ color: '#b8b09c', letterSpacing: 2, fontSize: 13 }}>
          {left === 0 ? 'DELAY DONE — THE SECRET MAY OPEN (IN THIS ILLUSTRATION)' : 'BLOCKS IN THE LIVE DELAY — SCROLL TO WATCH IT ELAPSE'}
        </p>
        <div className="lk-delay__ticks" aria-hidden>
          {Array.from({ length: TOTAL }).map((_, i) => (
            <i key={i} className={i < filled ? 'is-filled' : ''} />
          ))}
        </div>
        <p className="lk-small" style={{ marginTop: 28, color: '#b8b09c' }}>
          Veto — any member, any time during the delay &nbsp;·&nbsp; Counted in blocks, never wall time
        </p>
      </div>
    </section>
  );
}
