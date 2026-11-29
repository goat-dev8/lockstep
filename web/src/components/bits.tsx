import { motion, useReducedMotion } from 'framer-motion';

/**
 * Count — renders the real figure from the first paint, always.
 *
 * It used to count up from 0 when scrolled into view, but the count-up never
 * reached its value in screenshots: every figure on the page read 0. A
 * figure that can read 0 is a wrong figure, so there is no animation here —
 * the value is the value, immediately, on every paint. (The live block
 * height still updates every 15s via the hook that owns it.)
 */
export function Count({ to, className, format = (n: number) => Math.round(n).toLocaleString('en-US') }: {
  to: number; className?: string; format?: (n: number) => string;
}) {
  return <span className={className}>{format(to)}</span>;
}

export type TagKind = 'LIVE' | 'RECORDED' | 'ILLUSTRATION' | 'SNAPSHOT' | 'PROBE-GATED';

export function Tag({ kind, title }: { kind: TagKind; title?: string }) {
  return (
    <span className={`lk-tag lk-tag--${kind.toLowerCase()}`} title={title}>
      {kind === 'LIVE' && <i className="lk-dot" aria-hidden />}
      {kind === 'SNAPSHOT' ? 'Recorded snapshot' : kind[0] + kind.slice(1).toLowerCase()}
    </span>
  );
}

/** Word-by-word masked headline rise; full phrase stays in aria-label. */
export function Rise({ text, as = 'h2', className, delay = 0, muted }: {
  text: string; as?: 'h1' | 'h2' | 'h3' | 'p'; className?: string; delay?: number; muted?: string;
}) {
  const still = useReducedMotion();
  const TagEl = motion[as] as typeof motion.h2;
  const words = text.split(' ');
  const mwords = muted ? muted.split(' ') : [];
  const renderWord = (word: string, i: number, isMuted: boolean) => (
    <span key={`${i}-${word}-${isMuted}`} className="lk-rise-mask">
      <motion.span
        className={isMuted ? 'lk-muted-word' : undefined}
        style={{ display: 'inline-block' }}
        variants={{
          hide: { y: '105%' },
          show: { y: '0%', transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1], delay: delay + i * 0.045 } },
        }}
      >
        {word}
      </motion.span>
    </span>
  );
  return (
    <TagEl
      className={className}
      initial={still ? 'show' : 'hide'}
      whileInView="show"
      viewport={{ once: true, amount: 0.4 }}
      aria-label={muted ? `${text} ${muted}` : text}
    >
      <span aria-hidden>
        {words.map((w, i) => renderWord(w, i, false))}
        {muted && <br />}
        {mwords.map((w, i) => renderWord(w, words.length + i, true))}
      </span>
    </TagEl>
  );
}
