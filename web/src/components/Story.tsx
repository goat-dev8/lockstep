import { motion, useMotionValueEvent, useScroll } from 'framer-motion';
import { useRef, useState, type ReactNode } from 'react';
import { Rise } from './bits';

export function Story({ steps, preview }: { steps: [string, string][]; preview: (step: number) => ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] });
  const [step, setStep] = useState(0);
  useMotionValueEvent(scrollYProgress, 'change', (p) => setStep(Math.min(steps.length - 1, Math.floor(p * (steps.length + 0.0001)))));
  return (
    <section ref={ref} className="lk-story" id="story">
      <div className="lk-story__pin">
        <div className="lk-wrap lk-story__grid">
          <div className="lk-story__copy">
            <Rise as="h2" className="lk-display lk-h2" text="One secret. Three people. No single key." />
            <div className="lk-story__track">
              <div className="lk-story__tumblers" aria-hidden>
                {steps.map((_, i) => (
                  <span key={i} className={`lk-story__tumbler ${i <= step ? 'is-set' : ''}`} />
                ))}
              </div>
              {steps.map(([h, p], i) => (
                <motion.div key={h} className="lk-story__step" animate={{ opacity: i === step ? 1 : 0.28 }}>
                  <span className="lk-story__n">0{i + 1}</span>
                  <h3>{h}</h3>
                  <motion.p initial={false} animate={{ opacity: i === step ? 1 : 0, y: i === step ? 0 : 8 }}
                    transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                    style={{ overflow: 'hidden', height: i === step ? 'auto' : 0 }}>{p}</motion.p>
                </motion.div>
              ))}
            </div>
          </div>
          <div>{preview(step)}</div>
        </div>
      </div>
    </section>
  );
}
