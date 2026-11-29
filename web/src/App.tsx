import { MotionConfig } from 'framer-motion';
import Lenis from 'lenis';
import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import Landing from './pages/Landing';

/* Route-split: the dashboard chunk loads only when /app is visited. */
const AppPage = lazy(() => import('./pages/AppPage'));

export default function App() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis')) return;
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -110 } });
    let r = 0;
    const raf = (t: number) => { lenis.raf(t); r = requestAnimationFrame(raf); };
    r = requestAnimationFrame(raf);
    return () => { cancelAnimationFrame(r); lenis.destroy(); };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <a className="lk-skip" href="#main">Skip to content</a>
        <Suspense fallback={null}>
          <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/app" element={<AppPage />} />
          <Route path="/about" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </MotionConfig>
  );
}
