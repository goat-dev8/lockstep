import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { useRef } from 'react';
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

export function ExpandingCta() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start start'] });
  const inset = useTransform(scrollYProgress, [0, 0.85], ['5%', '0%']);
  const radius = useTransform(scrollYProgress, [0, 0.85], [40, 0]);
  return (
    <section ref={ref} className="lk-final">
      <motion.div className="lk-final__card" style={{ marginInline: inset, borderRadius: radius }} data-dark>
        <Lattice variant="accent" spacing={30} intensity={0.9} scrollFollow={false} />
        <div className="lk-final__in">
          <Rise as="h2" className="lk-display" text="Check the vault before you trust it." />
          <p>Read-only. No keys, no signing, no secrets typed into a page. The dashboard shows what the chain says — approvals, vetoes, blocks.</p>
          <Link to="/app" className="lk-btn lk-btn--light"><span>Open the app</span><span className="lk-btn__arrow">→</span></Link>
          <p className="lk-final__note">Testnet only. The demo secret is a sandbox credential, never a real one.</p>
        </div>
      </motion.div>
    </section>
  );
}
