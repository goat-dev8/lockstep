import { MotionConfig } from 'framer-motion';
import Lenis from 'lenis';
import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Cursor } from './components/bits';
import AppPage from './pages/AppPage';
import Landing from './pages/Landing';

export default function App() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('nolenis')) return;
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -80 } });
    let r = 0;
    const raf = (t: number) => { lenis.raf(t); r = requestAnimationFrame(raf); };
    r = requestAnimationFrame(raf);
    return () => { cancelAnimationFrame(r); lenis.destroy(); };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <Cursor />
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/app" element={<AppPage />} />
          <Route path="/about" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </MotionConfig>
  );
}
