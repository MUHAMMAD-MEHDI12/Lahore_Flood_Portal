import { useEffect, useRef } from 'react';

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Falling rain over the whole map, as dense as the storm's current intensity,
 * plus an occasional lightning flash in heavy rain when `lightning` is on.
 * Decoration only: the water on the map comes from the simulation.
 */
export default function RainSky({ rateMmH, lightning, wetness = 0, lowPower = false }: { rateMmH: number; lightning: boolean; wetness?: number; lowPower?: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const flash = useRef<HTMLDivElement | null>(null);
  const live = useRef({ rateMmH, lightning, lowPower });
  live.current = { rateMmH, lightning, lowPower };

  useEffect(() => {
    const c = ref.current;
    if (!c || reduced()) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    type Drop = { x: number; y: number; l: number; v: number };
    const drops: Drop[] = [];
    let raf = 0;
    let last = performance.now();
    let nextFlash = performance.now() + 4000;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = c.parentElement?.clientWidth ?? 0, h = c.parentElement?.clientHeight ?? 0;
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const { rateMmH: r, lightning: lt } = live.current;
      // the same intensity everywhere: the design storms are uniform over the district
      const want = Math.round(Math.min(900, r <= 0 ? 0 : 40 + r * 9) * (w * h) / (1400 * 800) * (live.current.lowPower ? 0.5 : 1));
      while (drops.length < want) drops.push({ x: Math.random() * w, y: Math.random() * h, l: 10 + Math.random() * 16, v: 900 + Math.random() * 500 });
      if (drops.length > want) drops.length = want;
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const d of drops) {
        d.y += d.v * dt;
        d.x += d.v * dt * 0.08;
        if (d.y > h) { d.y = -d.l; d.x = Math.random() * w; }
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x + d.l * 0.08, d.y + d.l);
      }
      ctx.stroke();
      if (lt && r > 40 && now > nextFlash && flash.current) {
        const f = flash.current;
        f.style.opacity = '0.55';
        setTimeout(() => (f.style.opacity = '0'), 90);
        setTimeout(() => (f.style.opacity = '0.35'), 180);
        setTimeout(() => (f.style.opacity = '0'), 260);
        nextFlash = now + 2500 + Math.random() * 6000 * (60 / r);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // clouds darken with the rain rate; the ground looks wet while it rains and dries after (display only)
  const cloud = rateMmH > 0 ? Math.min(0.55, 0.18 + rateMmH / 120) : 0;
  return (
    <>
      <div className="pointer-events-none absolute inset-0 transition-opacity duration-1000" aria-hidden="true"
        style={{ opacity: wetness * 0.22, background: 'rgba(38,56,74,1)', mixBlendMode: 'multiply' }} />
      <div className="lfsa-clouds pointer-events-none absolute inset-x-0 top-0 h-[45%] transition-opacity duration-1000" aria-hidden="true"
        style={{ opacity: cloud, animationPlayState: lowPower ? 'paused' : 'running' }} />
      <canvas ref={ref} className="pointer-events-none absolute inset-0" aria-hidden="true" />
      <div ref={flash} className="pointer-events-none absolute inset-0 bg-white opacity-0 transition-opacity duration-75" aria-hidden="true" />
    </>
  );
}
