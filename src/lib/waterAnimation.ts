import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { asset, fetchJson } from './data';
import type { DataStatus } from './types';

/* ------------------------------------------------------------------ types */
export interface AnimFrame {
  t: number;
  minute: number;
  label: string;
  rain_cumulative_mm: number;
  rain_rate_mm_h: number;
  wet_area_km2: { 'gt_0.1ft': number; 'gt_0.5ft': number; gt_1ft: number };
  max_depth_m: number;
  flow_speed_ms: { p50: number; p95: number };
}

export interface AnimMeta {
  status: DataStatus;
  title: string;
  scenario: string;
  source: string;
  data_date: string;
  method: string;
  caveats: string[];
  depth_grid: { width: number; height: number; encoding: string; coordinates: [number, number][] };
  flow_grid: { width: number; height: number; vmax_ms: number; encoding: string; coordinates: [number, number][] };
  frames: AnimFrame[];
  depth_max?: { path: string; max_m: number; source: string };
}

const BASE = 'data/animation/s1/';

/** Colour ramp for animated water: [depth in cm, r, g, b, alpha 0-1]. */
// Starts at 3 cm (0.1 ft), the 'flooded' threshold used everywhere else: below it,
// rain-on-grid leaves a film of a few millimetres over the whole district, and
// drawing that would paint the entire map blue instead of showing where water collects.
export const WATER_RAMP: [number, number, number, number, number][] = [
  [3, 186, 230, 253, 0.38],
  [6, 125, 211, 252, 0.52],
  [15, 56, 189, 248, 0.64],
  [30, 14, 165, 233, 0.72],
  [60, 3, 105, 161, 0.82],
  [120, 12, 74, 110, 0.9],
  [300, 8, 47, 73, 0.95],
];

function buildLut(maxCm: number): Uint8ClampedArray {
  const lut = new Uint8ClampedArray((maxCm + 1) * 4);
  for (let cm = 0; cm <= maxCm; cm++) {
    if (cm < WATER_RAMP[0][0]) continue;
    let i = WATER_RAMP.findIndex((s) => s[0] > cm);
    if (i === -1) i = WATER_RAMP.length - 1;
    const a = WATER_RAMP[Math.max(0, i - 1)];
    const b = WATER_RAMP[i];
    const f = b[0] === a[0] ? 1 : Math.min(1, Math.max(0, (cm - a[0]) / (b[0] - a[0])));
    lut[cm * 4] = a[1] + (b[1] - a[1]) * f;
    lut[cm * 4 + 1] = a[2] + (b[2] - a[2]) * f;
    lut[cm * 4 + 2] = a[3] + (b[3] - a[3]) * f;
    lut[cm * 4 + 3] = 255 * (a[4] + (b[4] - a[4]) * f);
  }
  return lut;
}

function loadPixels(url: string): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return reject(new Error('Canvas is not available in this browser'));
      ctx.drawImage(img, 0, 0);
      resolve(ctx.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = () => reject(new Error(`Could not load ${url}`));
    img.src = url;
  });
}

/** Decode a value-encoded depth PNG (cm = R*256 + G, alpha = wet) to centimetres. */
function decodeDepth(img: ImageData): Uint16Array {
  const out = new Uint16Array(img.width * img.height);
  const d = img.data;
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = d[j + 3] ? d[j] * 256 + d[j + 1] : 0;
  return out;
}

function decodeFlow(img: ImageData, vmax: number) {
  const n = img.width * img.height;
  const vx = new Float32Array(n);
  const vy = new Float32Array(n);
  const d = img.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    if (!d[j + 3]) continue;
    vx[i] = ((d[j] - 128) / 127) * vmax;
    vy[i] = ((d[j + 1] - 128) / 127) * vmax;
  }
  return { vx, vy };
}

/** lon/lat → fractional pixel in a north-up grid given its four corners. */
function toPixel(coords: [number, number][], w: number, h: number, lng: number, lat: number) {
  const [[west, north], [east], [, south]] = [coords[0], coords[1], coords[2]];
  const x = ((lng - west) / (east - west)) * w;
  const y = ((north - lat) / (north - south)) * h;
  return { x, y, inside: x >= 0 && y >= 0 && x < w && y < h };
}

/* ------------------------------------------------- static max-depth probe */
export function useDepthMaxProbe(enabled: boolean) {
  const [state, setState] = useState<{ meta: AnimMeta; cm: Uint16Array } | null>(null);
  useEffect(() => {
    if (!enabled || state) return;
    let alive = true;
    void (async () => {
      try {
        const meta = await fetchJson<AnimMeta>(`${BASE}meta.json`);
        if (!meta.depth_max) return;
        const img = await loadPixels(asset(BASE + meta.depth_max.path));
        if (alive) setState({ meta, cm: decodeDepth(img) });
      } catch {
        /* probe is optional: a failure only means clicks show nothing */
      }
    })();
    return () => {
      alive = false;
    };
  }, [enabled, state]);

  return useCallback(
    (lng: number, lat: number): number | null => {
      if (!state) return null;
      const g = state.meta.depth_grid;
      const p = toPixel(g.coordinates, g.width, g.height, lng, lat);
      if (!p.inside) return null;
      return state.cm[Math.floor(p.y) * g.width + Math.floor(p.x)] / 100;
    },
    [state],
  );
}

/* ------------------------------------------------------ the animation hook */
export interface WaterAnimation {
  status: 'idle' | 'loading' | 'ready' | 'error';
  progress: number;
  error: string | null;
  meta: AnimMeta | null;
  minute: number;
  setMinute: (m: number) => void;
  playing: boolean;
  setPlaying: (p: boolean) => void;
  loopSeconds: number;
  setLoopSeconds: (s: number) => void;
  canvas: HTMLCanvasElement | null;
  /** depth in metres at the current moment, null outside the model */
  depthAt: (lng: number, lat: number) => number | null;
  /** velocity [east, north] in m/s at the current moment */
  flowAt: (lng: number, lat: number) => [number, number] | null;
  /** live read of the current minute, without waiting for React */
  minuteRef: React.MutableRefObject<number>;
  stats: {
    label: string;
    rainSoFar: number;
    rainRate: number;
    wet01: number;
    wet05: number;
    wet1: number;
    maxDepth: number;
  } | null;
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

export function useWaterAnimation(enabled: boolean): WaterAnimation {
  const [status, setStatus] = useState<WaterAnimation['status']>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<AnimMeta | null>(null);
  const [minute, setMinuteState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loopSeconds, setLoopSeconds] = useState(30);

  const depth = useRef<Uint16Array[]>([]);
  const flow = useRef<{ vx: Float32Array; vy: Float32Array }[]>([]);
  const cur = useRef<Uint16Array | null>(null);
  const minuteRef = useRef(0);
  const lastDrawn = useRef(-1);
  const lut = useMemo(() => buildLut(1000), []);
  const canvas = useMemo(() => (typeof document === 'undefined' ? null : document.createElement('canvas')), []);

  /* ---- load once, on first enable ----
     A ref (not `status`) guards the start: putting `status` in the dependency list
     would re-run this effect the moment it sets 'loading', and the cleanup would
     cancel the very load it had just begun. */
  const started = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!enabled || started.current) return;
    started.current = true;
    setStatus('loading');
    void (async () => {
      try {
        const m = await fetchJson<AnimMeta>(`${BASE}meta.json`);
        const n = m.frames.length;
        let done = 0;
        const tick = () => mounted.current && setProgress(++done / (2 * n));
        const pad = (i: number) => String(i).padStart(2, '0');
        const [d, f] = await Promise.all([
          Promise.all(m.frames.map((_, i) => loadPixels(asset(`${BASE}depth_${pad(i)}.png`)).then((img) => (tick(), decodeDepth(img))))),
          Promise.all(m.frames.map((_, i) => loadPixels(asset(`${BASE}flow_${pad(i)}.png`)).then((img) => (tick(), decodeFlow(img, m.flow_grid.vmax_ms))))),
        ]);
        if (!mounted.current) return;
        depth.current = d;
        flow.current = f;
        cur.current = new Uint16Array(m.depth_grid.width * m.depth_grid.height);
        if (canvas) {
          canvas.width = m.depth_grid.width;
          canvas.height = m.depth_grid.height;
        }
        setMeta(m);
        setStatus('ready');
      } catch (e) {
        if (!mounted.current) return;
        started.current = false;
        setError((e as Error).message);
        setStatus('error');
      }
    })();
  }, [enabled, canvas]);

  const total = meta ? meta.frames[meta.frames.length - 1].minute : 120;
  const step = meta && meta.frames.length > 1 ? meta.frames[1].minute - meta.frames[0].minute : 10;

  /* ---- draw the water for a given minute (interpolated between outputs) ---- */
  const draw = useCallback(
    (min: number) => {
      if (!meta || !canvas || !cur.current) return;
      const n = meta.frames.length;
      const pos = Math.min(Math.max(min / step, 0), n - 1);
      const i = Math.min(Math.floor(pos), n - 2);
      const fr = pos - i;
      const a = depth.current[i];
      const b = depth.current[i + 1];
      const out = cur.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const img = ctx.createImageData(canvas.width, canvas.height);
      const px = img.data;
      const maxCm = lut.length / 4 - 1;
      for (let k = 0; k < out.length; k++) {
        const v = a[k] + (b[k] - a[k]) * fr;
        out[k] = v;
        if (v < 1) continue;
        const c = (v > maxCm ? maxCm : v | 0) * 4;
        const o = k * 4;
        px[o] = lut[c];
        px[o + 1] = lut[c + 1];
        px[o + 2] = lut[c + 2];
        px[o + 3] = lut[c + 3];
      }
      ctx.putImageData(img, 0, 0);
      lastDrawn.current = min;
    },
    [meta, canvas, lut, step],
  );

  const setMinute = useCallback(
    (m: number) => {
      const v = Math.min(Math.max(m, 0), total);
      minuteRef.current = v;
      setMinuteState(v);
      draw(v);
    },
    [total, draw],
  );

  // first frame once loaded
  useEffect(() => {
    if (status === 'ready') draw(minuteRef.current);
  }, [status, draw]);

  /* ---- playback ---- */
  useEffect(() => {
    if (!playing || status !== 'ready') return;
    let raf = 0;
    let last = performance.now();
    let lastUi = 0;
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      let m = minuteRef.current + (dt * total) / loopSeconds;
      if (m >= total) {
        m = total;
        setPlaying(false);
      }
      minuteRef.current = m;
      if (Math.abs(m - lastDrawn.current) >= 0.2 || m === total) draw(m);
      if (now - lastUi > 100 || m === total) {
        lastUi = now;
        setMinuteState(m);
      }
      if (m < total) raf = requestAnimationFrame(loop);
    };
    if (minuteRef.current >= total) {
      minuteRef.current = 0;
      draw(0);
    }
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, status, total, loopSeconds, draw]);

  const depthAt = useCallback(
    (lng: number, lat: number) => {
      if (!meta || !cur.current) return null;
      const g = meta.depth_grid;
      const p = toPixel(g.coordinates, g.width, g.height, lng, lat);
      if (!p.inside) return null;
      return cur.current[Math.floor(p.y) * g.width + Math.floor(p.x)] / 100;
    },
    [meta],
  );

  const flowAt = useCallback(
    (lng: number, lat: number): [number, number] | null => {
      if (!meta || flow.current.length === 0) return null;
      const g = meta.flow_grid;
      const p = toPixel(g.coordinates, g.width, g.height, lng, lat);
      if (!p.inside) return null;
      const n = meta.frames.length;
      const pos = Math.min(Math.max(minuteRef.current / step, 0), n - 1);
      const i = Math.min(Math.floor(pos), n - 2);
      const fr = pos - i;
      const k = Math.floor(p.y) * g.width + Math.floor(p.x);
      const A = flow.current[i];
      const B = flow.current[i + 1];
      return [lerp(A.vx[k], B.vx[k], fr), lerp(A.vy[k], B.vy[k], fr)];
    },
    [meta, step],
  );

  const stats = useMemo(() => {
    if (!meta) return null;
    const n = meta.frames.length;
    const pos = Math.min(Math.max(minute / step, 0), n - 1);
    const i = Math.min(Math.floor(pos), n - 2);
    const fr = pos - i;
    const A = meta.frames[i];
    const B = meta.frames[i + 1];
    const mm = Math.round(minute);
    // the rain rate in force during the current 10-minute output interval
    const rate = minute <= 0 ? 0 : meta.frames[Math.min(Math.ceil(pos), n - 1)].rain_rate_mm_h;
    return {
      label: `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`,
      rainSoFar: lerp(A.rain_cumulative_mm, B.rain_cumulative_mm, fr),
      rainRate: rate,
      wet01: lerp(A.wet_area_km2['gt_0.1ft'], B.wet_area_km2['gt_0.1ft'], fr),
      wet05: lerp(A.wet_area_km2['gt_0.5ft'], B.wet_area_km2['gt_0.5ft'], fr),
      wet1: lerp(A.wet_area_km2.gt_1ft, B.wet_area_km2.gt_1ft, fr),
      maxDepth: lerp(A.max_depth_m, B.max_depth_m, fr),
    };
  }, [meta, minute, step]);

  return {
    status,
    progress,
    error,
    meta,
    minute,
    setMinute,
    playing,
    setPlaying,
    loopSeconds,
    setLoopSeconds,
    canvas,
    depthAt,
    flowAt,
    minuteRef,
    stats,
  };
}
