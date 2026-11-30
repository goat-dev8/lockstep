import { motion } from 'framer-motion';
import { Rise } from './bits';

/**
 * Keys — three members, three different keys. Each member holds one sealed
 * share and signs with their own post-quantum key; no two keys are alike,
 * and no one key opens anything. Own SVG keys (round / square / hex bow),
 * rotating into place as their column enters view. No pointer tracking.
 */
const MEMBERS = [
  {
    id: 'M1', role: 'Operations', bow: 'round' as const, teeth: [158, 172],
    body: 'Runs the vault day to day. Holds one sealed share and signs approvals with an ML-DSA-87 key.',
  },
  {
    id: 'M2', role: 'Finance', bow: 'square' as const, teeth: [158, 172, 186],
    body: 'Owns the secret\u2019s budget and access policy. Holds one sealed share; a second signature is needed to move anything.',
  },
  {
    id: 'M3', role: 'Security', bow: 'hex' as const, teeth: [172],
    body: 'Audits every request. Holds one sealed share; any one member — including this one — can stop a release with a veto during the delay.',
  },
];

function KeySvg({ bow, teeth }: { bow: 'round' | 'square' | 'hex'; teeth: number[] }) {
  return (
    <svg viewBox="0 0 120 220" className="lk-keys__key" aria-hidden>
      <g fill="none" stroke="#8C1D14" strokeWidth={3} strokeLinecap="round">
        {bow === 'round' && (
          <>
            <circle cx={60} cy={42} r={26} />
            <circle cx={60} cy={42} r={11} strokeWidth={2.5} />
          </>
        )}
        {bow === 'square' && (
          <>
            <rect x={34} y={16} width={52} height={52} rx={10} />
            <rect x={48} y={30} width={24} height={24} rx={5} strokeWidth={2.5} />
          </>
        )}
        {bow === 'hex' && (
          <>
            <polygon points="60,14 84,28 84,56 60,70 36,56 36,28" />
            <polygon points="60,28 72,35 72,49 60,56 48,49 48,35" strokeWidth={2.5} />
          </>
        )}
        <path d="M60 70 V196" />
        {teeth.map((y) => (
          <path key={y} d={`M60 ${y} h12`} />
        ))}
      </g>
    </svg>
  );
}

export function Keys() {
  return (
    <section className="lk-keys" id="keys">
      <div className="lk-wrap">
        <div style={{ textAlign: 'center', maxWidth: 640, margin: '0 auto' }}>
          <Rise as="h2" className="lk-display lk-h2" text="Every member holds a different key." />
          <p className="lk-lead" style={{ marginTop: 14 }}>
            Three people, three key shapes, three sealed shares. No two keys are alike, and no one key opens anything.
          </p>
        </div>
        <div className="lk-keys__grid">
          {MEMBERS.map((m, i) => (
            <motion.div
              key={m.id}
              className="lk-keys__col"
              initial={{ opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.4 }}
              transition={{ type: 'spring', stiffness: 260, damping: 22, delay: i * 0.12 }}
            >
              {/* Only the small key itself rotates — rotating the whole tall
                  column would widen it past the viewport on mobile. */}
              <motion.div
                style={{ width: 'fit-content', margin: '0 auto' }}
                initial={{ rotate: -24 }}
                whileInView={{ rotate: 0 }}
                viewport={{ once: true, amount: 0.4 }}
                transition={{ type: 'spring', stiffness: 260, damping: 22, delay: i * 0.12 }}
              >
                <KeySvg bow={m.bow} teeth={m.teeth} />
              </motion.div>
              <h3>{m.id} — {m.role}</h3>
              <p>{m.body}</p>
              <p className="lk-mono lk-keys__tag">1 of 3 shares · sealed</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
