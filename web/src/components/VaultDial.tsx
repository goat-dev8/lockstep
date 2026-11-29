/**
 * The vault dial — Lockstep's own mark, drawn in code from the project's
 * true object (one ML-DSA-87 signature is 4,627 bytes; the dial's ring
 * carries 46 tick marks, one per hundred bytes, and three member keys).
 *
 * Decorative only (aria-hidden): every number on the page comes from the
 * live chain reads, never from this drawing.
 */
export function VaultDial({ className, label }: { className?: string; label?: string }) {
  const ticks = Array.from({ length: 46 }, (_, i) => {
    const a = (i / 46) * Math.PI * 2 - Math.PI / 2;
    const r1 = 88;
    const r2 = i % 5 === 0 ? 78 : 83;
    return {
      x1: 100 + Math.cos(a) * r1,
      y1: 100 + Math.sin(a) * r1,
      x2: 100 + Math.cos(a) * r2,
      y2: 100 + Math.sin(a) * r2,
      major: i % 5 === 0,
    };
  });
  // Three member keys at 120° apart on the inner ring.
  const keys = [0, 1, 2].map((i) => {
    const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
    return { x: 100 + Math.cos(a) * 52, y: 100 + Math.sin(a) * 52, label: `M${i + 1}` };
  });
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden={label === undefined} role={label ? 'img' : undefined} aria-label={label}>
      <g className="lk-dial__ring">
        <circle cx="100" cy="100" r="94" className="lk-dial__outer" />
        {ticks.map((t, i) => (
          <line key={i} x1={t.x1} y1={t.y1} x2={t.x2} y2={t.y2} className={t.major ? 'lk-dial__tick--major' : 'lk-dial__tick'} />
        ))}
      </g>
      <circle cx="100" cy="100" r="64" className="lk-dial__inner" />
      {keys.map((k) => (
        <g key={k.label}>
          <circle cx={k.x} cy={k.y} r="11" className="lk-dial__key" />
          <text x={k.x} y={k.y + 3.5} textAnchor="middle" className="lk-dial__key-label">{k.label}</text>
        </g>
      ))}
      <circle cx="100" cy="100" r="30" className="lk-dial__hub" />
      {/* Keyhole: one key alone cannot open it — the shackle is the quorum. */}
      <circle cx="100" cy="90" r="4.5" className="lk-dial__hole" />
      <path d="M97.5 93 L102.5 93 L104 100 L96 100 Z" className="lk-dial__hole" />
      <text x="100" y="112" textAnchor="middle" className="lk-dial__hub-label">2 of 3</text>
    </svg>
  );
}
