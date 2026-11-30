import { MotionConfig } from 'framer-motion';
import Lenis from 'lenis';
import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Landing from './pages/Landing';

/* Route-split: the dashboard chunk loads only when /app is visited. */
const AppPage = lazy(() => import('./pages/AppPage'));

/* Lenis smooth scrolling belongs to the LANDING only: its scroll storytelling
   (pinned hero, pinned story, scroll-drawn diagrams) needs it. Inside /app
   the dashboard must scroll natively and instantly — tab switches jump to
   the top and section links land at once, and Lenis's interpolation would
   fight every programmatic scrollTo. So Lenis lives only while the route
   is the landing, and is destroyed the moment /app mounts. */
function ScrollManager() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname !== '/') return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis')) return;
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: 0 } });
    let r = 0;
    const raf = (t: number) => { lenis.raf(t); r = requestAnimationFrame(raf); };
    r = requestAnimationFrame(raf);
    return () => { cancelAnimationFrame(r); lenis.destroy(); };
  }, [pathname]);
  return null;
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <ScrollManager />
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
