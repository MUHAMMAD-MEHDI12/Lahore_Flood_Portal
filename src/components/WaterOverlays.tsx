import { useEffect, useRef } from 'react';
import type { Map as MlMap } from 'maplibre-gl';

/** Size a canvas to its parent at device pixel ratio; returns the CSS size. */
function fit(canvas: HTMLCanvasElement) {
  const parent = canvas.parentElement;
  const w = parent?.clientWidth ?? 0;
  const h = parent?.clientHeight ?? 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  return { w, h, dpr };
}

const reducedMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/* ======================================================= flow particles */
/**
 * Particles carried by the modelled velocity field. Direction and relative speed
 * come from HEC-RAS; on-screen speed is scaled to the zoom so the motion is visible
 * (real velocities are a few cm/s).
 */
export function FlowParticles({
  map,
  flowAt,
  depthAt,
  bounds,
  enabled,
  minDepthM = 0.03,
}: {
  map: MlMap | null;
  flowAt: (lng: number, lat: number) => [number, number] | null;
  depthAt: (lng: number, lat: number) => number | null;
  bounds: [number, number, number, number]; // west, south, east, north
  enabled: boolean;
  minDepthM?: number;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const fns = useRef({ flowAt, depthAt });
  fns.current = { flowAt, depthAt };

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !map || !enabled) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const [W, S, E, N] = bounds;
    const COUNT = reducedMotion() ? 600 : 2600;

    type P = { lng: number; lat: number; age: number; life: number };
    const spawn = (p?: P): P => {
      const q = p ?? { lng: 0, lat: 0, age: 0, life: 0 };
      for (let tries = 0; tries < 25; tries++) {
        // spawn inside the current view where possible, so zoomed-in views stay busy
        const b = map.getBounds();
        const w = Math.max(W, b.getWest());
        const e = Math.min(E, b.getEast());
        const s = Math.max(S, b.getSouth());
        const n = Math.min(N, b.getNorth());
        if (e <= w || n <= s) break;
        q.lng = w + Math.random() * (e - w);
        q.lat = s + Math.random() * (n - s);
        if ((fns.current.depthAt(q.lng, q.lat) ?? 0) >= minDepthM) break;
      }
      q.age = 0;
      q.life = 50 + Math.random() * 90;
      return q;
    };
    const ps: P[] = Array.from({ length: COUNT }, () => spawn());

    const clear = () => ctx.clearRect(0, 0, canvas.width, canvas.height);
    map.on('move', clear);
    map.on('resize', clear);

    let raf = 0;
    const frame = () => {
      const { dpr } = fit(canvas);
      // fade the previous frame → short trails
      ctx.globalCompositeOperation = 'destination-in';
      ctx.fillStyle = 'rgba(0,0,0,0.88)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineCap = 'round';

      const zoom = map.getZoom();
      for (const p of ps) {
        p.age++;
        const d = fns.current.depthAt(p.lng, p.lat) ?? 0;
        const v = fns.current.flowAt(p.lng, p.lat);
        if (p.age > p.life || d < minDepthM || !v) {
          spawn(p);
          continue;
        }
        const cosLat = Math.cos((p.lat * Math.PI) / 180);
        const mpp = (40075016.686 * cosLat) / (512 * 2 ** zoom); // metres per CSS pixel
        const k = 30 * mpp; // 0.05 m/s → ~1.5 px per frame at any zoom
        const nlng = p.lng + (v[0] * k) / (111320 * cosLat);
        const nlat = p.lat + (v[1] * k) / 110540;
        const a = map.project([p.lng, p.lat]);
        const b = map.project([nlng, nlat]);
        p.lng = nlng;
        p.lat = nlat;
        const speed = Math.hypot(v[0], v[1]);
        const alpha = Math.min(0.85, 0.25 + speed / 0.25);
        ctx.strokeStyle = `rgba(240,249,255,${alpha.toFixed(2)})`;
        ctx.lineWidth = (speed > 0.2 ? 1.8 : 1.2) * dpr;
        ctx.beginPath();
        ctx.moveTo(a.x * dpr, a.y * dpr);
        ctx.lineTo(b.x * dpr, b.y * dpr);
        ctx.stroke();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      map.off('move', clear);
      map.off('resize', clear);
      clear();
    };
  }, [map, enabled, bounds, minDepthM]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden="true" />;
}

/* ================================================================ rain */
/**
 * Rain drawn over the map. Drop count follows the modelled rain rate (mm/h); the
 * scene darkens slightly while it rains, and drops leave small splash rings.
 */
export function RainOverlay({ rateMmH, enabled }: { rateMmH: number; enabled: boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const rate = useRef(rateMmH);
  rate.current = rateMmH;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !enabled) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const calm = reducedMotion();

    type Drop = { x: number; y: number; len: number; v: number; o: number };
    type Ring = { x: number; y: number; r: number; life: number };
    const drops: Drop[] = [];
    const rings: Ring[] = [];
    let shade = 0;
    let raf = 0;

    const newDrop = (w: number, h: number, top = false): Drop => ({
      x: Math.random() * (w + 120) - 60,
      y: top ? -Math.random() * 60 : Math.random() * h,
      len: 10 + Math.random() * 16,
      v: 13 + Math.random() * 11,
      o: 0.25 + Math.random() * 0.35,
    });

    const frame = () => {
      const { w, h, dpr } = fit(canvas);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const r = Math.max(0, rate.current);
      const target = calm ? 0 : Math.min(1600, Math.round(r * 75));
      // ease the darkening in and out
      shade += ((r > 0 ? Math.min(0.16, 0.06 + r / 150) : 0) - shade) * 0.05;
      if (shade > 0.003) {
        ctx.fillStyle = `rgba(30,41,59,${shade.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }
      while (drops.length < target) drops.push(newDrop(w, h, drops.length > target * 0.5));
      const wind = 0.22;
      ctx.lineWidth = 1;
      ctx.lineCap = 'round';
      for (let i = drops.length - 1; i >= 0; i--) {
        const d = drops[i];
        d.y += d.v;
        d.x += d.v * wind;
        if (d.y > h) {
          if (Math.random() < 0.25) rings.push({ x: d.x, y: h * (0.15 + Math.random() * 0.85), r: 1, life: 1 });
          if (drops.length > target) {
            drops.splice(i, 1);
            continue;
          }
          Object.assign(d, newDrop(w, h, true));
        }
        ctx.strokeStyle = `rgba(214,228,255,${d.o})`;
        ctx.beginPath();
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * wind, d.y - d.len);
        ctx.stroke();
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const g = rings[i];
        g.r += 0.6;
        g.life -= 0.05;
        if (g.life <= 0) {
          rings.splice(i, 1);
          continue;
        }
        ctx.strokeStyle = `rgba(226,236,255,${(g.life * 0.45).toFixed(2)})`;
        ctx.beginPath();
        ctx.ellipse(g.x, g.y, g.r * 1.8, g.r * 0.7, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [enabled]);

  return <canvas ref={ref} className="absolute inset-0 h-full w-full" aria-hidden="true" />;
}
