import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { MotionValue } from 'framer-motion';

/**
 * ByteField — the Lockstep artefact.
 * Real fixture bytes (4,627 — one ML-DSA-87 signature long) packed inside a
 * padlock outline: body via isPointInPath, shackle via isPointInStroke.
 * Hover inspects the exact byte hex; hero scroll disperses cells along radial
 * vectors (one key alone scatters; k-of-n holds). Settles to an offscreen cache.
 */
export function ByteField({ bytes, scrollProgress }: {
  bytes: Uint8Array;
  scrollProgress?: MutableRefObject<MotionValue<number> | null> | MotionValue<number>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [probe, setProbe] = useState('Hover the lock to inspect a byte.');
  const hoverRef = useRef(-1);
  const progressRef = useRef(0);

  useEffect(() => {
    const cv = canvasRef.current!;
    const ctx = cv.getContext('2d')!;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, touch ? 1.5 : 2);
    let W = 0, H = 0, raf = 0, visible = true, last = 0;
    let settled: HTMLCanvasElement | null = null;
    let settledDrawn = false;
    const start = performance.now();
    const SETTLE_MS = 1400;

    const getProgress = () => {
      const mv = (scrollProgress as MutableRefObject<MotionValue<number> | null>)?.current ?? (scrollProgress as MotionValue<number>);
      return mv && typeof mv.get === 'function' ? mv.get() : 0;
    };

    type Cell = { x: number; y: number; ox: number; oy: number; byte: number; idx: number; s: number };
    let cells: Cell[] = [];

    const build = () => {
      const r = wrapRef.current!.getBoundingClientRect();
      W = r.width; H = r.height;
      cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr);
      cv.style.width = `${W}px`; cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      settled = null; settledDrawn = false;
      // Lock geometry in a 200x200 box, scaled to fit.
      const scale = Math.min(W, H) / 210;
      const ox = (W - 200 * scale) / 2, oy = (H - 200 * scale) / 2;
      const body = new Path2D();
      body.roundRect(45 * scale + ox, 92 * scale + oy, 110 * scale, 84 * scale, 12 * scale);
      const shackle = new Path2D();
      shackle.moveTo(72 * scale + ox, 96 * scale + oy);
      shackle.lineTo(72 * scale + ox, 68 * scale + oy);
      shackle.arc(100 * scale + ox, 68 * scale + oy, 28 * scale, Math.PI, 0);
      shackle.lineTo(128 * scale + ox, 96 * scale + oy);
      ctx.lineWidth = 15 * scale;
      const gap = 11 * scale;
      cells = [];
      let idx = 0;
      for (let gy = 12 * scale + oy; gy < 190 * scale + oy; gy += gap) {
        for (let gx = 30 * scale + ox; gx < 175 * scale + ox; gx += gap) {
          const inBody = ctx.isPointInPath(body, gx, gy);
          const inShackle = ctx.isPointInStroke(shackle, gx, gy);
          if (!inBody && !inShackle) continue;
          const a = Math.atan2(gy - (100 * scale + oy), gx - (100 * scale + ox));
          const dist = Math.hypot(gx - (100 * scale + ox), gy - (100 * scale + oy));
          cells.push({
            x: gx, y: gy,
            ox: Math.cos(a) * (60 + dist * 0.9), oy: Math.sin(a) * (60 + dist * 0.9),
            byte: bytes[idx % bytes.length], idx: idx % bytes.length,
            s: 6.5 * scale,
          });
          idx++;
        }
      }
    };

    const easeOutQuart = (t: number) => 1 - Math.pow(1 - t, 4);

    const draw = (now: number) => {
      const t = Math.min(1, (now - start) / SETTLE_MS);
      const prog = still ? 0 : progressRef.current;
      ctx.clearRect(0, 0, W, H);
      if (settled && settledDrawn && prog === 0 && hoverRef.current < 0 && t >= 1) {
        ctx.drawImage(settled, 0, 0, W, H);
        return;
      }
      const e = still ? 1 : easeOutQuart(t);
      for (let i = 0; i < cells.length; i++) {
        const c = cells[i];
        const fx = c.x + c.ox * (1 - e) + c.ox * prog * 1.6;
        const fy = c.y + c.oy * (1 - e) + c.oy * prog * 1.6;
        const hot = i === hoverRef.current;
        const alpha = Math.max(0, 0.28 + (c.byte % 64) / 64 * 0.55) * (hot ? 1 : 1 - prog * 0.75);
        ctx.fillStyle = hot ? '#6d5213' : `rgba(140,106,31,${alpha.toFixed(3)})`;
        const s = c.s * (hot ? 1.7 : 1);
        ctx.fillRect(fx - s / 2, fy - s / 2, s, s);
      }
      // Keyhole
      const scale = Math.min(W, H) / 210;
      const ox = (W - 200 * scale) / 2, oy = (H - 200 * scale) / 2;
      ctx.fillStyle = '#fbfaf5';
      ctx.beginPath(); ctx.arc(100 * scale + ox, 122 * scale + oy, 9 * scale, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath();
      ctx.moveTo((100 - 6) * scale + ox, 128 * scale + oy);
      ctx.lineTo((100 + 6) * scale + ox, 128 * scale + oy);
      ctx.lineTo(100 * scale + ox, 152 * scale + oy);
      ctx.closePath(); ctx.fill();
      if (t >= 1 && prog === 0 && hoverRef.current < 0 && !settledDrawn) {
        settled = document.createElement('canvas');
        settled.width = cv.width; settled.height = cv.height;
        settled.getContext('2d')!.drawImage(cv, 0, 0);
        settledDrawn = true;
      }
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      if (touch && now - last < 33) return;
      last = now;
      progressRef.current = getProgress();
      draw(now);
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const r = cv.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      let best = -1, bestD = 18;
      for (let i = 0; i < cells.length; i++) {
        const d = Math.hypot(cells[i].x - mx, cells[i].y - my);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best !== hoverRef.current) {
        hoverRef.current = best;
        if (best >= 0) setProbe(`byte #${cells[best].idx} · 0x${cells[best].byte.toString(16).padStart(2, '0')} · of 4,627 fixture bytes`);
        else setProbe('Hover the lock to inspect a byte.');
        settledDrawn = false;
      }
    };
    const onLeave = () => { hoverRef.current = -1; setProbe('Hover the lock to inspect a byte.'); };

    build();
    const ro = new ResizeObserver(build);
    ro.observe(wrapRef.current!);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(cv);
    if (still) draw(performance.now());
    else raf = requestAnimationFrame(loop);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      cv.removeEventListener('pointermove', onMove);
      cv.removeEventListener('pointerleave', onLeave);
    };
  }, [bytes, scrollProgress]);

  return (
    <div>
      <div ref={wrapRef} style={{ position: 'relative', height: 340, cursor: 'crosshair' }}>
        <canvas ref={canvasRef} aria-hidden style={{ width: '100%', height: '100%', display: 'block' }} />
      </div>
      <p className="lk-byteprobe" aria-live="polite">{probe}</p>
    </div>
  );
}
