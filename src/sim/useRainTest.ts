import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FeatureCollection, Polygon, MultiPolygon } from 'geojson';
import { fetchJson } from '../lib/data';
import type { LayerConfig, TerrainMeta } from '../lib/types';
import { loadElevation, planDomain, pointInRing, pxToLat, pxToLon, rasterizeRing, ringAreaKm2, type Domain, type Ring } from './grid';
import type { SimStats } from './localInertial';
import type { WorkerMessage, WorkerRequest } from './floodWorker';

export type Losses = 'none' | 'cn85' | 'cn90';
export const LOSS_CN: Record<Losses, number | null> = { none: null, cn85: 85, cn90: 90 };

interface Snapshot {
  t: number;
  depth: Uint16Array;
  speed: Uint8Array;
  stats: SimStats;
}

export interface Pond {
  rank: number;
  lng: number;
  lat: number;
  volume: number;
  maxDepth: number;
  areaKm2: number;
}

/* Blue ramp for the rain test: depth sets the colour, from 1 cm. Flowing water is
   blended towards light blue and ponded water stays deep blue, so the streams and
   the pools read apart at a glance. */
const RAMP: [number, number, number, number, number][] = [
  [1, 186, 230, 253, 0.42],
  [3, 125, 211, 252, 0.58],
  [10, 56, 189, 248, 0.7],
  [30, 14, 165, 233, 0.8],
  [60, 3, 105, 161, 0.88],
  [120, 12, 74, 110, 0.93],
  [300, 8, 47, 73, 0.96],
];
export const RAIN_TEST_RAMP = RAMP;
const LIGHT = [224, 242, 254];

function lut(): Uint8ClampedArray {
  const max = 1000;
  const out = new Uint8ClampedArray((max + 1) * 4);
  for (let cm = 1; cm <= max; cm++) {
    let i = RAMP.findIndex((s) => s[0] > cm);
    if (i === -1) i = RAMP.length - 1;
    const a = RAMP[Math.max(0, i - 1)];
    const b = RAMP[i];
    const f = b[0] === a[0] ? 1 : Math.min(1, Math.max(0, (cm - a[0]) / (b[0] - a[0])));
    for (let c = 0; c < 3; c++) out[cm * 4 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
    out[cm * 4 + 3] = 255 * (a[4] + (b[4] - a[4]) * f);
  }
  return out;
}

export function useRainTest(terrain: LayerConfig | undefined, districtPath: string) {
  const [ring, setRing] = useState<Ring>([]);
  const [drawing, setDrawing] = useState(false);
  const [rainMm, setRainMm] = useState(30);
  const [hours, setHours] = useState(2);
  const [afterHours, setAfterHours] = useState(1);
  const [losses, setLosses] = useState<Losses>('none');
  const [status, setStatus] = useState<'idle' | 'loading' | 'running' | 'done' | 'error'>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [minute, setMinuteState] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ponds, setPonds] = useState<Pond[]>([]);
  const [runtime, setRuntime] = useState<number | null>(null);
  const [series, setSeries] = useState<{ minute: number; stored: number; out: number }[]>([]);
  const [domain, setDomain] = useState<Domain | null>(null);
  const [nSnaps, setNSnaps] = useState(0);
  const [terrainMeta, setTerrainMeta] = useState<TerrainMeta | null>(null);
  const [district, setDistrict] = useState<[number, number][][]>([]);

  const snaps = useRef<Snapshot[]>([]);
  const worker = useRef<Worker | null>(null);
  const minuteRef = useRef(0);
  const shown = useRef<Uint16Array | null>(null);
  const colours = useMemo(lut, []);
  const canvas = useMemo(() => (typeof document === 'undefined' ? null : document.createElement('canvas')), []);
  const SNAP_S = 120;

  useEffect(() => {
    if (!terrain?.metaPath) return;
    void fetchJson<TerrainMeta>(terrain.metaPath).then(setTerrainMeta).catch(() => {});
  }, [terrain]);
  useEffect(() => {
    void fetchJson<FeatureCollection<Polygon | MultiPolygon>>(districtPath)
      .then((fc) => {
        const rings: [number, number][][] = [];
        fc.features.forEach((f) => {
          if (f.geometry.type === 'Polygon') rings.push(f.geometry.coordinates[0] as [number, number][]);
          else f.geometry.coordinates.forEach((p) => rings.push(p[0] as [number, number][]));
        });
        setDistrict(rings);
      })
      .catch(() => {});
  }, [districtPath]);
  useEffect(() => () => worker.current?.terminate(), []);

  const areaKm2 = ringAreaKm2(ring);
  const closed = !drawing && ring.length >= 3;

  const check = useMemo((): { ok: boolean; message: string | null; plan: Domain | null } => {
    if (!closed) return { ok: false, message: null, plan: null };
    if (!terrainMeta) return { ok: false, message: 'Terrain is still loading.', plan: null };
    const c: [number, number] = [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
    if (district.length && !district.some((r) => pointInRing(c[0], c[1], r)))
      return { ok: false, message: 'The area must lie inside Lahore District.', plan: null };
    if (areaKm2 < 0.005) return { ok: false, message: 'The area is too small — draw at least a few hundred metres across.', plan: null };
    if (areaKm2 > 25) return { ok: false, message: `The area is ${areaKm2.toFixed(1)} km². Keep it under 25 km² for a quick test.`, plan: null };
    const p = planDomain(ring, terrainMeta.maxzoom, terrainMeta.bounds);
    if ('error' in p) return { ok: false, message: p.error, plan: null };
    return { ok: true, message: null, plan: p };
  }, [closed, terrainMeta, ring, district, areaKm2]);

  /* ---- drawing ---- */
  const startDrawing = useCallback(() => {
    worker.current?.terminate();
    snaps.current = [];
    setNSnaps(0);
    setStatus('idle');
    setPonds([]);
    setRing([]);
    setDrawing(true);
  }, []);
  const addPoint = useCallback((lng: number, lat: number) => setRing((r) => [...r, [lng, lat]]), []);
  const finishDrawing = useCallback((fromDoubleClick = false) => {
    // a double-click also fires two clicks; the second one added a duplicate corner
    if (fromDoubleClick) setRing((r) => r.slice(0, -1));
    setDrawing(false);
  }, []);
  const useOutline = useCallback((r: Ring) => {
    worker.current?.terminate();
    snaps.current = [];
    setNSnaps(0);
    setStatus('idle');
    setPonds([]);
    setDrawing(false);
    setRing(r);
  }, []);
  const clear = useCallback(() => {
    worker.current?.terminate();
    snaps.current = [];
    setNSnaps(0);
    setRing([]);
    setDrawing(false);
    setStatus('idle');
    setPonds([]);
    setPlaying(false);
    setDomain(null);
  }, []);

  /* ---- drawing the water for a moment ---- */
  const draw = useCallback(
    (min: number) => {
      const s = snaps.current;
      if (!canvas || !domain || s.length === 0) return;
      const pos = Math.min(Math.max((min * 60) / SNAP_S, 0), s.length - 1);
      const i = Math.min(Math.floor(pos), Math.max(0, s.length - 2));
      const f = s.length > 1 ? pos - i : 0;
      const A = s[i];
      const B = s[Math.min(i + 1, s.length - 1)];
      const n = domain.nx * domain.ny;
      if (!shown.current || shown.current.length !== n) shown.current = new Uint16Array(n);
      const out = shown.current;
      if (canvas.width !== domain.nx) canvas.width = domain.nx;
      if (canvas.height !== domain.ny) canvas.height = domain.ny;
      const c2 = canvas.getContext('2d');
      if (!c2) return;
      const img = c2.createImageData(domain.nx, domain.ny);
      const px = img.data;
      for (let k = 0; k < n; k++) {
        const d = A.depth[k] + (B.depth[k] - A.depth[k]) * f;
        out[k] = d;
        if (d < 1) continue;
        const c = (d > 1000 ? 1000 : d | 0) * 4;
        const sp = A.speed[k] + (B.speed[k] - A.speed[k]) * f;
        const mix = Math.min(1, sp / 35) * 0.6; // flowing water lightens
        const o = k * 4;
        px[o] = colours[c] + (LIGHT[0] - colours[c]) * mix;
        px[o + 1] = colours[c + 1] + (LIGHT[1] - colours[c + 1]) * mix;
        px[o + 2] = colours[c + 2] + (LIGHT[2] - colours[c + 2]) * mix;
        px[o + 3] = colours[c + 3];
      }
      c2.putImageData(img, 0, 0);
    },
    [canvas, domain, colours],
  );

  const totalMin = (hours + afterHours) * 60;
  const lastMin = nSnaps > 0 ? ((nSnaps - 1) * SNAP_S) / 60 : 0;

  const setMinute = useCallback(
    (m: number) => {
      const v = Math.min(Math.max(m, 0), lastMin);
      minuteRef.current = v;
      setMinuteState(v);
      draw(v);
    },
    [draw, lastMin],
  );

  /* ---- run ---- */
  const run = useCallback(async () => {
    if (!check.ok || !check.plan || !terrain) return;
    const d = check.plan;
    worker.current?.terminate();
    snaps.current = [];
    setNSnaps(0);
    setPonds([]);
    setError(null);
    setPlaying(false);
    setProgress(0);
    setDomain(d);
    setStatus('loading');
    try {
      const z = await loadElevation(d, terrain.path, terrain.metaPath!);
      const mask = rasterizeRing(ring, d);
      const req: WorkerRequest = {
        input: {
          nx: d.nx,
          ny: d.ny,
          dx: d.dx,
          z,
          rainMask: mask,
          rainMm,
          rainSeconds: hours * 3600,
          cn: LOSS_CN[losses],
          manning: 0.06,
          totalSeconds: (hours + afterHours) * 3600,
        },
        snapshotSeconds: SNAP_S,
      };
      const w = new Worker(new URL('./floodWorker.ts', import.meta.url), { type: 'module' });
      worker.current = w;
      setStatus('running');
      w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
        const m = ev.data;
        if (m.kind === 'snapshot') {
          snaps.current.push({ t: m.t, depth: m.depth, speed: m.speed, stats: m.stats });
          const count = snaps.current.length;
          setNSnaps(count);
          setProgress(m.progress);
          const live = ((count - 1) * SNAP_S) / 60;
          minuteRef.current = live;
          setMinuteState(live);
        } else if (m.kind === 'done') {
          setRuntime(m.seconds);
          setSeries(snaps.current.map((x) => ({ minute: x.t / 60, stored: x.stats.storedVolume, out: x.stats.outflowVolume })));
          setPonds(
            m.ponds.map((p, i) => {
              // mark the deepest cell, not the centroid: an irregular pool's centroid can be dry
              const cj = Math.floor(p.maxCell / d.nx);
              const ci = p.maxCell - cj * d.nx;
              const gx = d.px0 + ci + 0.5;
              const gy = d.py0 + cj + 0.5;
              return { rank: i + 1, lng: pxToLon(gx, d.z), lat: pxToLat(gy, d.z), volume: p.volume, maxDepth: p.maxDepth, areaKm2: (p.cells * d.dx * d.dx) / 1e6 };
            }),
          );
          setStatus('done');
          w.terminate();
        } else {
          setError(m.message);
          setStatus('error');
        }
      };
      w.onerror = (ev) => {
        setError(ev.message || 'The simulation stopped unexpectedly.');
        setStatus('error');
      };
      w.postMessage(req, [z.buffer, mask.buffer]);
    } catch (e) {
      setError((e as Error).message);
      setStatus('error');
    }
  }, [check, terrain, ring, rainMm, hours, afterHours, losses]);

  // redraw whenever a new snapshot arrives during the run, or the domain changes
  useEffect(() => {
    if (nSnaps > 0) draw(minuteRef.current);
  }, [nSnaps, draw]);

  /* ---- playback ---- */
  useEffect(() => {
    if (!playing || status !== 'done') return;
    let raf = 0;
    let last = performance.now();
    let ui = 0;
    const loopSeconds = 30;
    if (minuteRef.current >= lastMin) minuteRef.current = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      let m = minuteRef.current + (dt * lastMin) / loopSeconds;
      if (m >= lastMin) {
        m = lastMin;
        setPlaying(false);
      }
      minuteRef.current = m;
      draw(m);
      if (now - ui > 100 || m === lastMin) {
        ui = now;
        setMinuteState(m);
      }
      if (m < lastMin) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, status, lastMin, draw]);

  const depthAt = useCallback(
    (lng: number, lat: number): number | null => {
      if (!domain || !shown.current || snaps.current.length === 0) return null;
      const x = Math.floor(((lng - domain.coordinates[0][0]) / (domain.coordinates[1][0] - domain.coordinates[0][0])) * domain.nx);
      // the grid is uniform in Mercator, not in latitude
      const toY = (la: number) => Math.log(Math.tan(Math.PI / 4 + (la * Math.PI) / 360));
      const y0 = toY(domain.coordinates[0][1]);
      const y1 = toY(domain.coordinates[2][1]);
      const y = Math.floor(((y0 - toY(lat)) / (y0 - y1)) * domain.ny);
      if (x < 0 || y < 0 || x >= domain.nx || y >= domain.ny) return null;
      return shown.current[y * domain.nx + x] / 100;
    },
    [domain],
  );

  const stats = useMemo(() => {
    const s = snaps.current;
    if (!s.length || !domain) return null;
    const i = Math.min(s.length - 1, Math.round((minute * 60) / SNAP_S));
    const st = s[i].stats;
    const cell = (domain.dx * domain.dx) / 1e6;
    return {
      rainVolume: st.rainVolume,
      runoffVolume: st.effectiveRainVolume,
      stored: st.storedVolume,
      out: st.outflowVolume,
      wet1: st.wetCells1cm * cell,
      wet3: st.wetCells3cm * cell,
      maxDepth: st.maxDepth,
      maxSpeed: st.maxSpeed,
    };
    // minute and nSnaps drive the recalculation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minute, nSnaps, domain]);

  const raining = minute < hours * 60 && (status === 'running' || status === 'done');
  const rainRateMmH = raining ? rainMm / hours : 0;

  return {
    ring,
    drawing,
    closed,
    areaKm2,
    startDrawing,
    addPoint,
    finishDrawing,
    useOutline,
    clear,
    rainMm,
    setRainMm,
    hours,
    setHours,
    afterHours,
    setAfterHours,
    losses,
    setLosses,
    check,
    run,
    status,
    progress,
    error,
    minute,
    setMinute,
    lastMin,
    totalMin,
    playing,
    setPlaying,
    canvas,
    domain,
    depthAt,
    stats,
    ponds,
    runtime,
    series,
    rainRateMmH,
    raining,
  };
}

export type RainTest = ReturnType<typeof useRainTest>;
