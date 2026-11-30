import { useEffect, useRef } from 'react';

type Variant = 'paper' | 'accent' | 'dark';
const PALETTES: Record<Variant, { dot: string }> = {
  paper: { dot: '14,27,38' },
  accent: { dot: '246,227,224' },
  dark: { dot: '237,239,241' },
};

/** Triangular lattice background: scroll drift only. No pointer tracking of
 *  any kind — the lattice never follows the mouse, and clicks do nothing to
 *  it. DPR capped at 1.5, paused off-screen and when the tab is hidden,
 *  throttled on touch. */
export function Lattice({ variant = 'paper', spacing, intensity = 1, scrollFollow = true }: {
  variant?: Variant; spacing?: number; intensity?: number; scrollFollow?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext('2d')!;
    const pal = PALETTES[variant];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let W = 0, H = 0, raf = 0, visible = true, last = 0;
    const S = spacing ?? (touch ? 34 : 28);
    const RY = S * 0.866;

    const resize = () => {
      const parent = cv.parentElement!;
      const r = parent.getBoundingClientRect();
      W = r.width; H = r.height;
      cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr);
      cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (still) draw(0);
    };
    function draw(now: number) {
      ctx.clearRect(0, 0, W, H);
      const t = now / 1000;
      const sy = scrollFollow ? window.scrollY * 0.18 : 0;
      const oy = -(sy % (RY * 2));
      const cols = Math.ceil(W / S) + 2, rows = Math.ceil(H / RY) + 3;
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          let x = (i - 1) * S + (j % 2 ? S / 2 : 0), y = (j - 1) * RY + oy;
          const w = still ? 0 : Math.sin(x * 0.012 + t * 0.6 + sy * 0.01) * Math.cos(y * 0.014 - t * 0.45);
          x += w * 2.2; y += w * 2.2;
          ctx.fillStyle = `rgba(${pal.dot},${0.2 * intensity})`;
          ctx.fillRect(x - 0.55, y - 0.55, 1.1, 1.1);
        }
      }
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      if (touch && now - last < 33) return;
      last = now;
      draw(now);
    };
    const ro = new ResizeObserver(resize);
    if (cv.parentElement) ro.observe(cv.parentElement);
    resize();
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(cv);
    const onScrollStill = () => draw(0);
    if (!still) {
      raf = requestAnimationFrame(loop);
    } else {
      addEventListener('scroll', onScrollStill, { passive: true });
    }
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      removeEventListener('scroll', onScrollStill);
    };
  }, [variant, spacing, intensity, scrollFollow]);
  return <canvas ref={ref} className="lk-lattice" aria-hidden />;
}
