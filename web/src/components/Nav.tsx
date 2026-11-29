import { AnimatePresence, motion, useMotionValueEvent, useScroll } from 'framer-motion';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';

const LINKS: readonly [string, string][] = [
  ['How it works', '#story'],
  ['Why it holds', '#shatter'],
  ['Proof', '#proof'],
  ['Verify', '#verify'],
  ['Questions', '#faq'],
];

export function LockMark({ size = 30 }: { size?: number }) {
  return (
    <svg className="lk-nav__mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <path d="M11 15V10a5 5 0 0 1 10 0v5" fill="none" stroke="#8c6a1f" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="7" y="15" width="18" height="13" rx="3" fill="#8c6a1f" />
      <circle cx="16" cy="20" r="2.2" fill="#f5f1e8" />
      <path d="M16 21.5v3" stroke="#f5f1e8" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function Nav() {
  const { scrollY } = useScroll();
  const [pill, setPill] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const lastY = useRef(0);
  const upAccum = useRef(0);
  useMotionValueEvent(scrollY, 'change', (y) => {
    setPill(y > 40);
    /* Hide the pill while scrolling down so it never covers content; it
       comes back only after a real upward scroll (30px+ accumulated).
       Hiding is positional (any downward move past 400px), so no amount
       of smooth-scroll settle jitter can ever flip it back on. */
    const dy = y - lastY.current;
    lastY.current = y;
    if (dy > 0) {
      upAccum.current = 0;
      if (y > 400) setHidden(true);
    } else if (dy < 0) {
      upAccum.current += -dy;
      if (upAccum.current > 30) setHidden(false);
    }
  });
  return (
    <>
      <motion.header className={`lk-nav ${pill ? 'is-pill' : ''} ${hidden ? 'is-hidden' : ''}`}>
        <Link to="/" className="lk-nav__brand"><LockMark />Lockstep</Link>
        <nav className="lk-nav__links" aria-label="Sections">
          {LINKS.map(([label, href]) => <a key={href} href={href}>{label}</a>)}
        </nav>
        <div className="lk-nav__end">
          <span className="lk-nav__net"><i className="lk-dot" />Diana testnet · chain 9800</span>
          <Link className="lk-btn lk-btn--primary lk-btn--sm" to="/app"><span>Open the app</span><span className="lk-btn__arrow">→</span></Link>
          <button className="lk-nav__menu" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}><i /><i /></button>
        </div>
      </motion.header>
      <AnimatePresence>
        {open && (
          <motion.div className="lk-sheet"
            initial={{ opacity: 0, y: -24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
            <button className="lk-sheet__close" onClick={() => setOpen(false)}>Close</button>
            {LINKS.map(([label, href], i) => (
              <motion.a key={href} href={href} onClick={() => setOpen(false)}
                initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.15 + i * 0.06 }}>
                {label}
              </motion.a>
            ))}
            <Link className="lk-btn lk-btn--light" to="/app" onClick={() => setOpen(false)}><span>Open the app</span></Link>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
