import { useEffect, useRef } from 'react';
import type { Map as MlMap } from 'maplibre-gl';

const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Rain that falls only over the area being tested. The polygon is re-projected
 * every frame, so the shower follows the map as it pans, zooms and tilts, and the
 * number of drops follows the rain rate and the area's size on screen.
 */
export function AreaRain({
  map,
  ring,
  rateMmH,
  enabled,
}: {
  map: MlMap | null;
  ring: [number, number][];
  rateMmH: number;
  enabled: boolean;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const live = useRef({ ring, rateMmH });
  live.current = { ring, rateMmH };

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !map || !enabled || reducedMotion()) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    type Drop = { x: number; y: number; len: number; v: number; o: number };
    const drops: Drop[] = [];
    let raf = 0;

    const frame = () => {
      const parent = canvas.parentElement;
      const w = parent?.clientWidth ?? 0;
      const h = parent?.clientHeight ?? 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const { ring: r, rateMmH: rate } = live.current;
      if (r.length >= 3 && rate > 0) {
        const pts = r.map((p) => map.project(p));
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        const x0 = Math.max(0, Math.min(...xs));
        const x1 = Math.min(w, Math.max(...xs));
        const y0 = Math.max(0, Math.min(...ys));
        const y1 = Math.min(h, Math.max(...ys));
        const bw = x1 - x0;
        const bh = y1 - y0;
        if (bw > 2 && bh > 2) {
          ctx.save();
          ctx.beginPath();
          pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.closePath();
          ctx.clip();
          // a faint grey veil under the cloud
          ctx.fillStyle = 'rgba(51,65,85,0.10)';
          ctx.fillRect(x0, y0, bw, bh);
          // drop count: rate × on-screen area, bounded
          const target = Math.min(900, Math.round((rate / 15) * (bw * bh) / 900));
          while (drops.length < target) drops.push(newDrop());
          if (drops.length > target) drops.length = target;
          ctx.lineCap = 'round';
          ctx.lineWidth = 1;
          for (const d of drops) {
            d.y += d.v;
            d.x += d.v * 0.18;
            if (d.y > 1 || d.x > 1.1) Object.assign(d, newDrop(true));
            const X = x0 + d.x * bw;
            const Y = y0 + d.y * bh;
            ctx.strokeStyle = `rgba(186,230,253,${d.o})`;
            ctx.beginPath();
            ctx.moveTo(X, Y);
            ctx.lineTo(X - d.len * 0.18, Y - d.len);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
      raf = requestAnimationFrame(frame);
    };
    function newDrop(top = false): Drop {
      return { x: Math.random() * 1.1 - 0.1, y: top ? -Math.random() * 0.1 : Math.random(), len: 7 + Math.random() * 9, v: 0.012 + Math.random() * 0.01, o: 0.35 + Math.random() * 0.35 };
    }
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [map, enabled]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden="true" />;
}
