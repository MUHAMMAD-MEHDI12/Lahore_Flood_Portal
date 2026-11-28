import { useEffect, useRef } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { insideDistrict } from './StormMap';

export interface FlowSample {
  /** water depth here now, m */
  depth: number;
  /** modelled water velocity, m/s (east, north) */
  east: number;
  north: number;
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * Live raindrops. While it rains, drops land at random places in view; each then
 * moves with the modelled water where it landed — its speed from the model, its
 * direction down the slope of the water surface — so you watch the water run to
 * the low ground and collect. Where the ground is dry (under 1 cm of water) a drop
 * soaks in or stays as a film and fades. After the rain, drops are released on wet
 * ground so the remaining flow stays visible. Time runs at the playback speed.
 * Drops are a way of showing the model's flow, not extra data.
 */
export default function Raindrops({
  map, sample, rateMmH, simSecPerSec, density,
}: {
  map: MlMap | null;
  sample: (lng: number, lat: number) => FlowSample | null;
  rateMmH: number;
  simSecPerSec: number;
  density: number;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const live = useRef({ sample, rateMmH, simSecPerSec, density });
  live.current = { sample, rateMmH, simSecPerSec, density };

  useEffect(() => {
    const c = ref.current;
    if (!c || !map || reduced()) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    type Drop = { lng: number; lat: number; age: number; life: number; moved: boolean };
    let drops: Drop[] = [];
    let raf = 0;
    let last = performance.now();
    let moving = false;
    const onMove = () => { moving = true; ctx.clearRect(0, 0, c.width, c.height); };
    const onEnd = () => { moving = false; };
    map.on('move', onMove);
    map.on('moveend', onEnd);

    const spawn = (n: number, wetOnly: boolean) => {
      const w = c.width, h = c.height;
      let tries = 0;
      while (n > 0 && tries < n * 6) {
        tries++;
        const p = map.unproject([Math.random() * w, Math.random() * h]);
        if (!insideDistrict(p.lng, p.lat)) continue;
        if (wetOnly) {
          const s = live.current.sample(p.lng, p.lat);
          if (!s || s.depth < 0.03) continue;
        }
        drops.push({ lng: p.lng, lat: p.lat, age: 0, life: 4 + Math.random() * 6, moved: false });
        n--;
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const parent = c.parentElement;
      const W = parent?.clientWidth ?? 0, H = parent?.clientHeight ?? 0;
      if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
      const { rateMmH: r, simSecPerSec: k, density: N } = live.current;
      // new drops: with the rain, or on wet ground once it has stopped
      const room = N - drops.length;
      if (room > 0) spawn(Math.min(room, Math.ceil(N * dt * (r > 0 ? 0.6 : 0.25))), r <= 0);

      // fade the trails a little each frame
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = 'round';

      const next: Drop[] = [];
      const simDt = dt * k; // simulated seconds this frame
      ctx.beginPath();
      for (const d of drops) {
        d.age += dt;
        if (d.age > d.life) continue;
        const s = live.current.sample(d.lng, d.lat);
        if (!s) continue;
        if (s.depth < 0.01) {
          // dry ground: the drop soaks in (or stays as a thin film) — let it fade sooner
          d.age += dt * 3;
          if (!moving) {
            const p = map.project([d.lng, d.lat]);
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(p.x + 0.6, p.y + 0.6);
          }
          next.push(d);
          continue;
        }
        const p0 = map.project([d.lng, d.lat]);
        const mLng = 111320 * Math.cos((d.lat * Math.PI) / 180);
        d.lng += (s.east * simDt) / mLng;
        d.lat += (s.north * simDt) / 111320;
        const p1 = map.project([d.lng, d.lat]);
        if (!moving) {
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
        }
        d.moved = true;
        next.push(d);
      }
      // a dark-blue edge under a white core: visible on water and on the light map
      ctx.strokeStyle = 'rgba(12,74,140,0.55)';
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(240,250,255,0.98)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      drops = next;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', onMove);
      map.off('moveend', onEnd);
      ctx.clearRect(0, 0, c.width, c.height);
    };
  }, [map]);

  return <canvas ref={ref} className="pointer-events-none absolute inset-0" aria-hidden="true" />;
}
