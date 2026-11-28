import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchJson } from '../lib/data';
import StormMap, { type Camera, type MapLabel } from './StormMap';
import Timeline from './Timeline';
import RainSky from './RainSky';
import type { Map as MlMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { buildAgents, type AgentSummary } from './agents';
import { mapillaryToken } from '../config/mapillaryToken';
import InputsTab from './InputsTab';
import Raindrops, { type FlowSample } from './Raindrops';
import { loadElevation } from '../sim/grid';
import RainTestPanel from '../components/RainTestPanel';
import { AreaRain } from '../components/WaterOverlays';
import { useRainTest } from '../sim/useRainTest';
import type { LayerConfig } from '../lib/types';
import CompareTab, { type CompareState } from './CompareTab';

const MLY = mapillaryToken();
import { DEPTH_STOPS, HAZARD, hazardClass, loadFrame, loadMaxDepth, paintDifference, paint, type Frame, type PaintMode, type StormIndex, type StormStats } from './frames';

/* ---------- helpers ---------- */
const BUILD = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'dev';
const fmtT = (m: number) => `T+${Math.floor(m / 60)}h ${String(Math.floor(m % 60)).padStart(2, '0')}m`;
const clock = (startH: number, m: number) => {
  const t = startH * 60 + m;
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
};
const rpLabel = (rp?: number) => (rp ? `1 in ${rp} years` : '');
const TILE = 256;
const lonToPx = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const latToPx = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z;
};

interface AreaRow { name: string; parent?: string; lon?: number; lat?: number; level: 'severe' | 'warning' | 'watch'; first50_min?: number | null; first15_min?: number | null; people_flooded?: number | null; people_total?: number | null }
interface Crossing { kind: string; name: string | null; osm: string; lon: number; lat: number; peak_m: number; cut: boolean; cut_from_min: number | null }
interface AreasFile {
  unit_label: string; source: string; rule: string; areas: AreaRow[];
  tehsils: { name: string; people_total: number; people_flooded: number; people_deep: number; flooded15_km2: number }[];
  lead_time: { note: string; by_lead: { lead_min: number; people_at_risk: number; reach_safety: number[] }[] };
  crossings: { rule: string; source: string; items: Crossing[] };
}

type Chip = 'flow' | 'hazard' | 'natural' | 'people' | 'satellite' | 'ground' | 'realistic' | 'lightning' | 'photos' | 'zones' | 'depth' | 'drops';

interface StoryStep { caption: string; camera: Camera; mode?: PaintMode; realistic?: boolean; people?: boolean; tab?: Tab; sub?: 'areas' | 'crossings' | 'lead'; holdMs?: number; playFrom?: number; atMin?: number; label?: MapLabel }
type Tab = 'example' | 'mine' | 'draw' | 'alerts' | 'data';

const TERRAIN: LayerConfig = { id: 'gem15_terrain', name: 'GEM-15', group: 'Terrain', path: 'data/terrain/{z}/{x}/{y}.png', metaPath: 'data/terrain/terrain.json', type: 'raster-dem', units: 'm', source: 'GEM-15', data_date: null, status: 'verified', crs: 'EPSG:3857 tiles', defaultOn: true } as unknown as LayerConfig;
const DISTRICT_BOUNDS: [[number, number], [number, number]] = [[74.0, 31.2], [74.655, 31.715]];

export default function StormView() {
  const [index, setIndex] = useState<StormIndex | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [stormId, setStormId] = useState('d10_3h');
  const [stats, setStats] = useState<StormStats | null>(null);
  const [areas, setAreas] = useState<AreasFile | null>(null);
  const [tMin, setTMin] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(10); // simulated minutes per second
  const [startH, setStartH] = useState(10);
  const [tab, setTab] = useState<Tab>('example');
  // on a phone the panels start folded away so the whole district is visible
  const [dropCount, setDropCount] = useState(6000);
  const [floodType, setFloodType] = useState<'flash' | 'river'>('flash');
  const [cmp, setCmp] = useState<CompareState>({ a: 'S1', b: 'S2', showMap: false });
  const [diffCanvas, setDiffCanvas] = useState<HTMLCanvasElement | null>(null);
  // default look: plain light map, 3D terrain and buildings, tilted (the 'Realistic' view)
  const [chips, setChips] = useState<Record<Chip, boolean>>({ flow: true, hazard: false, natural: true, people: false, satellite: false, ground: true, realistic: true, lightning: true, photos: false, zones: false, depth: true, drops: false });
  const [basemap, setBasemap] = useState<'styled' | 'street' | 'satellite'>('styled');
  // slow device: fewer details and effects (decided at start, and again if the map runs slowly)
  const [lowPower, setLowPower] = useState(() => {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & { deviceMemory?: number };
    return (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
  });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [canvasVersion, setCanvasVersion] = useState(0);
  const [alertSub, setAlertSub] = useState<'areas' | 'crossings' | 'lead'>('areas');
  const toggle = (c: Chip) => setChips((s) => ({ ...s, [c]: !s[c] }));

  /* ---- data ---- */
  useEffect(() => {
    fetchJson<StormIndex>(`data/storms/index.json?b=${BUILD}`).then(setIndex).catch((e) => setErr(String(e)));
  }, []);
  useEffect(() => {
    setStats(null);
    setAreas(null);
    setTMin(0);
    const s = index?.storms.find((x) => x.id === stormId);
    if (!s?.has_results) return;
    fetchJson<StormStats>(`data/storms/${stormId}/stats.json?b=${BUILD}`).then(setStats).catch((e) => setErr(String(e)));
    fetchJson<AreasFile>(`data/storms/${stormId}/areas.json?b=${BUILD}`).then(setAreas).catch(() => setAreas(null));
  }, [stormId, index]);

  const storm = index?.storms.find((s) => s.id === stormId) ?? null;
  const total = (storm?.sim_hours ?? 6) * 60;
  const fIdx = Math.min(Math.floor(tMin / 5), (stats?.frames.length ?? 1) - 1);
  const fNow = stats?.frames[Math.max(0, fIdx)];
  const rainNow = storm ? (storm.hyeto[Math.floor(tMin / storm.block_min)] ?? 0) * (60 / storm.block_min) : 0;

  /* ---- playback clock ---- */
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      setTMin((t) => {
        const n = t + dt * speed;
        if (n >= total) { setPlaying(false); return total; }
        return n;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total]);

  /* ---- paint the water canvas ---- */
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const lastDraw = useRef(0);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const imgRef = useRef<ImageData | null>(null);
  const pair = useRef<{ a: Frame; b: Frame; w: number } | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!stats) { setCanvas(null); return; }
    const c = document.createElement('canvas');
    c.width = stats.grid.nx;
    c.height = stats.grid.ny;
    canvasRef.current = c;
    imgRef.current = c.getContext('2d')!.createImageData(c.width, c.height);
    setCanvas(c);
  }, [stats]);

  // scenario comparison map (difference of maximum depth, B − A)
  useEffect(() => {
    if (!cmp.showMap || !stats) { setDiffCanvas(null); return; }
    let cancelled = false;
    Promise.all([loadMaxDepth(cmp.a), loadMaxDepth(cmp.b)]).then(([a, b]) => {
      if (cancelled || a.length !== b.length || a.length !== stats.grid.nx * stats.grid.ny) return;
      const c = document.createElement('canvas');
      c.width = stats.grid.nx;
      c.height = stats.grid.ny;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(c.width, c.height);
      paintDifference(img, a, b);
      ctx.putImageData(img, 0, 0);
      setDiffCanvas(c);
    }).catch((e) => setErr(String(e)));
    return () => { cancelled = true; };
  }, [cmp.showMap, cmp.a, cmp.b, stats]);

  const mode: PaintMode = chips.hazard ? 'hazard' : 'depth';
  const drawNow = useCallback((phase: number) => {
    const c = canvasRef.current, img = imgRef.current, pr = pair.current;
    if (!c || !img || !pr) return;
    paint(img, pr.a, pr.b, pr.w, mode, chips.flow && mode === 'depth', phase);
    c.getContext('2d')!.putImageData(img, 0, 0);
    setCanvasVersion((v) => v + 1);
  }, [mode, chips.flow]);

  useEffect(() => {
    if (!stats || !canvas) return;
    let cancelled = false;
    const step = stats.image_minutes ?? 10;
    const last = Math.floor(((stats.frames.length - 1) * stats.frame_minutes) / step);
    const fa = Math.max(0, Math.min(last, Math.floor(Math.max(0, tMin) / step)));
    const fb = Math.min(last, fa + 1);
    const w = fb === fa ? 0 : Math.max(0, Math.min(1, (tMin - fa * step) / step));
    Promise.all([loadFrame(stats.storm.id, fa), loadFrame(stats.storm.id, fb)]).then(([a, b]) => {
      if (cancelled) return;
      pair.current = { a, b, w };
      // while playing, repaint at most ~7 times a second: smooth enough to watch, light on the GPU
      const now = performance.now();
      if (playingRef.current && now - lastDraw.current < 140) return;
      lastDraw.current = now;
      drawNow(now / 1000);
      // look ahead so playback does not stall
      for (let k = 2; k <= 4; k++) if (fa + k <= last) void loadFrame(stats.storm.id, fa + k).catch(() => {});
    }).catch((e) => setErr(String(e)));
    return () => { cancelled = true; };
  }, [tMin, stats, canvas, drawNow]);

  // flowing-water shimmer keeps moving even when paused
  // (only when zoomed in enough to see it, and never while the map is being dragged)
  const moving = useRef(false);
  useEffect(() => {
    if (!chips.flow || lowPower || mode !== 'depth' || !stats || !mapObjRef.current) return;
    const m = mapObjRef.current;
    const start = () => (moving.current = true);
    const stop = () => (moving.current = false);
    m.on('movestart', start);
    m.on('moveend', stop);
    let raf = 0, lastPaint = 0;
    const tick = (now: number) => {
      if (!moving.current && m.getZoom() >= 12.5 && now - lastPaint > 140) { lastPaint = now; drawNow(now / 1000); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); m.off('movestart', start); m.off('moveend', stop); };
  }, [chips.flow, lowPower, mode, stats, drawNow]);

  /* ---- water at a point (current time) ---- */
  const depthAt = useCallback((lng: number, lat: number) => {
    const pr = pair.current;
    if (!stats || !pr) return null;
    const { z, nx, ny } = stats.grid;
    const x0 = lonToPx(stats.grid.coordinates[0][0], z), y0 = latToPx(stats.grid.coordinates[0][1], z);
    const i = Math.floor(lonToPx(lng, z) - x0), j = Math.floor(latToPx(lat, z) - y0);
    if (i < 0 || j < 0 || i >= nx || j >= ny) return null;
    const k = j * nx + i;
    return {
      d: (pr.a.depthCm[k] + (pr.b.depthCm[k] - pr.a.depthCm[k]) * pr.w) / 100,
      v: (pr.a.speed[k] + (pr.b.speed[k] - pr.a.speed[k]) * pr.w) / 50,
    };
  }, [stats]);

  /* ---- ground height on the model grid, for the direction the raindrops move ---- */
  const elev = useRef<Float32Array | null>(null);
  useEffect(() => {
    elev.current = null;
    if (!stats) return;
    const { z, nx, ny, dx_m, coordinates } = stats.grid;
    const px0 = Math.round(lonToPx(coordinates[0][0], z)), py0 = Math.round(latToPx(coordinates[0][1], z));
    let cancelled = false;
    loadElevation({ z, px0, py0, nx, ny, dx: dx_m, coordinates }, 'data/terrain/{z}/{x}/{y}.png', 'data/terrain/terrain.json')
      .then((e) => { if (!cancelled) elev.current = e; })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [stats]);

  /** Water at a point now, and which way it moves: down the slope of the water surface (ground + depth). */
  const sampleFlow = useCallback((lng: number, lat: number): FlowSample | null => {
    const pr = pair.current, zg = elev.current;
    if (!stats || !pr || !zg) return null;
    const { z, nx, ny } = stats.grid;
    const x0 = lonToPx(stats.grid.coordinates[0][0], z), y0 = latToPx(stats.grid.coordinates[0][1], z);
    const i = Math.floor(lonToPx(lng, z) - x0), j = Math.floor(latToPx(lat, z) - y0);
    if (i < 1 || j < 1 || i >= nx - 1 || j >= ny - 1) return null;
    const dAt = (k: number) => (pr.a.depthCm[k] + (pr.b.depthCm[k] - pr.a.depthCm[k]) * pr.w) / 100;
    const k = j * nx + i;
    const d = dAt(k);
    const v = (pr.a.speed[k] + (pr.b.speed[k] - pr.a.speed[k]) * pr.w) / 50;
    const eta = (q: number) => (Number.isFinite(zg[q]) ? zg[q] : zg[k]) + dAt(q);
    const gx = (eta(k + 1) - eta(k - 1)) / 2, gy = (eta(k + nx) - eta(k - nx)) / 2; // per cell, +x east, +y south
    const g = Math.hypot(gx, gy);
    if (g < 1e-6) return { depth: d, east: 0, north: 0 };
    // move against the gradient (downhill); +y on the grid is south, so north = +gy
    return { depth: d, east: (-gx / g) * v, north: (gy / g) * v };
  }, [stats]);

  /* ---- click: depth, speed and hazard at a point ---- */
  const onProbe = useCallback((ll: [number, number]) => {
    if (!stats || !pair.current) return null;
    const w = depthAt(ll[0], ll[1]);
    if (!w) return '<b>Outside the model area</b>';
    const cm = w.d * 100, v = w.v;
    if (cm < 1) return `<b>Dry</b> at ${fmtT(tMin)}<br><span style="color:#64748b">less than 1 cm of water</span>`;
    const hc = hazardClass(cm / 100, v);
    const hz = HAZARD[hc - 1];
    return `<b>${(cm / 100).toFixed(2)} m deep</b>, moving ${v.toFixed(2)} m/s<br>at ${fmtT(tMin)} (${clock(startH, tMin)})<br><span style="display:inline-block;width:9px;height:9px;background:${hz.color};margin-right:4px"></span>${hz.label}: ${hz.who}<br><span style="color:#64748b;font-size:11px">Model cell ${stats.grid.dx_m.toFixed(0)} m — uncalibrated</span>`;
  }, [stats, tMin, startH, depthAt]);

  /* ---- illustrative people & vehicles ---- */
  const [mapObj, setMapObjState] = useState<MlMap | null>(null);
  const mapObjRef = useRef<MlMap | null>(null);
  const setMapObj = useCallback((m: MlMap | null) => { mapObjRef.current = m; setMapObjState(m); }, []);
  const [agents, setAgents] = useState<FeatureCollection | null>(null);
  const [agentSum, setAgentSum] = useState<AgentSummary | null>(null);
  const depthAtRef = useRef(depthAt);
  depthAtRef.current = depthAt;
  useEffect(() => {
    if (!mapObj || !chips.people) { setAgents(null); setAgentSum(null); return; }
    let timer = 0;
    const rebuild = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const r = buildAgents(mapObj, depthAtRef.current);
        setAgents(r.fc);
        setAgentSum(r.sum);
      }, 250);
    };
    rebuild();
    mapObj.on('moveend', rebuild);
    mapObj.on('idle', rebuild);
    const iv = window.setInterval(rebuild, 1500); // follow the water as time moves
    return () => { mapObj.off('moveend', rebuild); mapObj.off('idle', rebuild); window.clearInterval(iv); window.clearTimeout(timer); };
  }, [mapObj, chips.people]);

  /* ---- labels ---- */
  /* ---- slow device check: measured only while the map is idle (not while tiles load),
     and twice in a row before the detail is lowered; the user can switch it back ---- */
  const userDetail = useRef(false);
  useEffect(() => {
    if (lowPower || !mapObj || userDetail.current) return;
    let raf = 0, slow = 0, cancelled = false;
    const measure = () => {
      if (cancelled || document.hidden || !mapObj.loaded()) return;
      let n = 0;
      const t0 = performance.now();
      const f = () => {
        n++;
        if (performance.now() - t0 < 2500) raf = requestAnimationFrame(f);
        else if (n / 2.5 < 20) { slow++; if (slow >= 2 && !userDetail.current) setLowPower(true); }
        else slow = 0;
      };
      raf = requestAnimationFrame(f);
    };
    const onIdle = () => window.setTimeout(measure, 1500);
    mapObj.on('idle', onIdle);
    return () => { cancelled = true; mapObj.off('idle', onIdle); cancelAnimationFrame(raf); };
  }, [mapObj, lowPower]);

  const labels = useMemo<MapLabel[]>(() => {
    const out: MapLabel[] = [];
    if (fNow && fNow.deepest_m >= 0.05) out.push({ id: 'deepest', lngLat: [fNow.deepest_lon, fNow.deepest_lat], text: `Deepest: ${fNow.deepest_m.toFixed(1)} m`, tone: 'red' });
    const w = agentSum?.worst;
    if (chips.people && w) out.push({ id: 'agent', lngLat: [w.lng, w.lat], text: `${w.kind === 'car' ? 'Car could be swept away' : 'Person unsafe'}: ${w.d.toFixed(1)} m deep, ${w.v.toFixed(1)} m/s`, tone: 'red' });
    return out;
  }, [fNow, agentSum, chips.people]);

  /* ---- guided tour ---- */
  const story = useMemo<StoryStep[]>(() => {
    if (!storm) return [];
    const peak = stats?.frames.reduce((b, f) => (f.deepest_m > b.deepest_m ? f : b), stats.frames[0]);
    const focus: [number, number] = peak && peak.deepest_m > 0 ? [peak.deepest_lon, peak.deepest_lat] : [74.33, 31.52];
    const severe = areas?.areas.filter((a) => a.level === 'severe').length;
    const warn = areas?.areas.filter((a) => a.level === 'warning').length;
    return [
      { caption: `A ${rpLabel(storm.rp) ? rpLabel(storm.rp).replace('1 in', '1-in-').replace(' years', '-year') + ', ' : ''}${storm.duration_h}-hour storm over the whole of Lahore District: rain, soil, land cover and terrain, simulated as the storm passes.`, camera: { center: [74.36, 31.45], zoom: 9.9, pitch: 35, bearing: -10 }, mode: 'depth' },
      { caption: 'Closer: the ground in 3D from GEM-15 terrain, and the water running across it to the low ground.', camera: { center: focus, zoom: 13.4, pitch: 62, bearing: 25 }, realistic: true, mode: 'depth' },
      { caption: 'The same water by who it is dangerous for: depth and speed together (Australian Rainfall and Runoff 2019 hazard classes).', camera: { center: focus, zoom: 14.2, pitch: 55, bearing: -20 }, mode: 'hazard', realistic: true },
      { caption: 'Down to the street: people and vehicles at true size on the roads this storm floods (illustrative positions).', camera: { center: focus, zoom: 16.2, pitch: 65, bearing: 40 }, mode: 'depth', realistic: true, people: true },
      { caption: areas ? `Which areas to warn first: ${severe} localities reach severe and ${warn} warning level in this storm.` : 'Which areas to warn first: the area list for this storm is not built yet.', camera: { center: [74.33, 31.46], zoom: 10.2, pitch: 0, bearing: 0 }, mode: 'depth', realistic: false, people: false, tab: 'alerts', sub: 'areas' },
      ...(areas ? [{
        caption: `Footbridges, fords and culvert crossings the water cuts: ${areas.crossings.items.filter((c) => c.kind === 'footbridge' && c.cut).length} of ${areas.crossings.items.filter((c) => c.kind === 'footbridge').length} footbridges, ${areas.crossings.items.filter((c) => c.kind === 'ford' && c.cut).length} of ${areas.crossings.items.filter((c) => c.kind === 'ford').length} fords.`,
        camera: { center: [74.33, 31.46] as [number, number], zoom: 10.4, pitch: 0, bearing: 0 }, mode: 'depth' as PaintMode, tab: 'alerts' as const, sub: 'crossings' as const,
      }, (() => {
        const l30 = areas.lead_time.by_lead.find((x) => x.lead_min === 30)!, l0 = areas.lead_time.by_lead.find((x) => x.lead_min === 0)!;
        return { caption: `30 minutes' more warning: ${(l30.reach_safety[0] - l0.reach_safety[0]).toLocaleString()} to ${(l30.reach_safety[2] - l0.reach_safety[2]).toLocaleString()} more people reach safety (under assumed response rates).`, camera: { center: [74.33, 31.46] as [number, number], zoom: 10.4, pitch: 0, bearing: 0 }, mode: 'depth' as PaintMode, tab: 'alerts' as const, sub: 'lead' as const };
      })()] : []),
    ];
  }, [storm, stats, areas]);
  const flight = useMemo<StoryStep[]>(() => {
    const sev = [...(areas?.areas ?? [])].filter((a) => a.level === 'severe' && a.lon != null)
      .sort((x, y) => (y.people_flooded ?? 0) - (x.people_flooded ?? 0)).slice(0, 3);
    const peak = stats?.frames.reduce((b, f) => (f.deepest_m > b.deepest_m ? f : b), stats.frames[0]);
    const cut = areas?.crossings.items.filter((c) => c.cut).sort((x, y) => y.peak_m - x.peak_m)[0];
    const v = (center: [number, number], zoom: number, pitch: number, bearing: number): Camera => ({ center, zoom, pitch, bearing, duration: 6500 });
    const out: StoryStep[] = [
      { caption: "Bird's-eye flight over the whole model: Lahore District, its red boundary and the water from this storm.", camera: v([74.36, 31.45], 10.3, 60, -20), realistic: true, mode: 'depth' },
      { caption: 'North: the Ravi and Shahdara, where the river meets the city (river flooding itself is coming soon).', camera: v([74.30, 31.62], 12.6, 65, 40), realistic: true },
      { caption: 'The Walled City and the old drains around it — low, dense and slow to drain.', camera: v([74.315, 31.582], 14.6, 66, 80), realistic: true },
      { caption: 'Along the Lahore Canal through the middle of the city.', camera: v([74.335, 31.52], 13.4, 64, 140), realistic: true },
      { caption: 'Punjab University: the storm starts here now. Watch the rain fall and the water run to the low ground and collect (we stop here for 20 seconds).', camera: { ...v([74.2985, 31.495], 15.3, 62, 110), duration: 5000 }, realistic: true, holdMs: 24000, playFrom: 0,
        label: { id: 'pu', lngLat: [74.2985, 31.495], text: 'University of the Punjab', tone: 'dark' } },
      { atMin: Math.min(total, (storm?.duration_h ?? 3) * 60 + 30), caption: 'South and east: Model Town, DHA and the farmland towards Raiwind — where rain soaks in more and ponds in fields.', camera: v([74.40, 31.40], 11.8, 62, 200), realistic: true },
    ];
    if (peak && peak.deepest_m > 0) out.push({ caption: `The deepest water in this storm: ${peak.deepest_m.toFixed(1)} m at its peak.`, camera: v([peak.deepest_lon, peak.deepest_lat], 15.2, 65, 250), realistic: true });
    sev.forEach((a, i) => out.push({ caption: `Severe area ${i + 1}: ${a.name}${a.parent ? `, ${a.parent}` : ''} — about ${(a.people_flooded ?? 0).toLocaleString()} people live where it floods.`, camera: v([a.lon!, a.lat!], 15, 64, 300 + i * 30), realistic: true, people: i === 0 }));
    if (cut) out.push({ caption: `A crossing the water cuts: ${cut.name ?? 'unnamed ' + cut.kind}, up to ${cut.peak_m.toFixed(1)} m of water.`, camera: v([cut.lon, cut.lat], 15.4, 62, 20), realistic: true, people: false });
    out.push({ caption: 'Back up over the whole district: the hazard to people and vehicles (ARR 2019 classes).', camera: v([74.36, 31.45], 10.4, 55, 0), mode: 'hazard', realistic: true, people: false });
    out.push({ caption: 'End of the flight. Explore any place yourself — click the map for depth and speed.', camera: v([74.36, 31.45], 9.75, 0, 0), mode: 'depth', realistic: false });
    return out;
  }, [areas, stats, total, storm]);
  const [tourKind, setTourKind] = useState<'story' | 'flight'>('story');
  const [stepLabel, setStepLabel] = useState<MapLabel | null>(null);
  const steps = tourKind === 'flight' ? flight : story;
  const [step, setStep] = useState(-1);
  useEffect(() => {
    if (step < 0 || step >= steps.length) { setCaption(null); return; }
    const s = steps[step];
    setCaption(s.caption);
    setCamera({ ...s.camera });
    setChips((c) => ({ ...c, hazard: s.mode === 'hazard', realistic: s.realistic ?? c.realistic, people: s.people ?? c.people }));
    if (s.tab) setTab(s.tab);
    if (s.sub) setAlertSub(s.sub);
    setStepLabel(s.label ?? null);
    if (s.playFrom != null) { setTMin(s.playFrom); setSpeed(10); setPlaying(true); }
    else if (s.atMin != null) { setPlaying(false); setTMin(s.atMin); }
    const id = setTimeout(() => setStep((x) => (x + 1 < steps.length ? x + 1 : -1)), s.holdMs ?? (tourKind === 'flight' ? 8000 : 9000));
    return () => clearTimeout(id);
  }, [step, steps, tourKind]);
  const startFlight = () => {
    setTourKind('flight');
    setFloodType('flash');
    setTMin(Math.min(total, (storm?.duration_h ?? 3) * 60 + 30)); // just after the rain: most water on the ground
    setPlaying(false);
    setStep(0);
  };
  const startTour = () => {
    setTourKind('story');
    setTMin(Math.min(total, (storm?.duration_h ?? 3) * 60 * 0.55));
    setPlaying(true);
    setStep(0);
  };

  /* ---- panels leave this much of the screen covered: the map centres in the rest ---- */
  const bottomRef = useRef<HTMLElement | null>(null);
  const [bottomH, setBottomH] = useState(220);
  useEffect(() => {
    const el = bottomRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBottomH(el.offsetHeight + 12));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // panels no longer sit on the map, so only a small margin is kept
  const padding = useMemo(() => ({ top: 8, bottom: 8 + 0 * bottomH, left: 8, right: 8 }), [bottomH]);

  /* ---- whole district in view on first load, tilted ---- */
  const fitted = useRef(false);
  const fitDistrict = useCallback((pitch: number, duration = 1200) => {
    const m = mapObjRef.current;
    if (!m) return;
    const bearing = pitch > 0 ? -12 : 0;
    // the map already keeps the panels' space as padding, so only a small margin here
    m.setPadding(padding);
    const cam = m.cameraForBounds(DISTRICT_BOUNDS, { padding: 24 });
    if (!cam?.center) return;
    const c = cam.center as unknown as { lng: number; lat: number };
    // A tilted view squeezes the north-south extent, so the height allows more zoom than a flat fit;
    // the east-west width still has to fit.
    const midLat = (DISTRICT_BOUNDS[0][1] + DISTRICT_BOUNDS[1][1]) / 2;
    const wOnly = m.cameraForBounds([[DISTRICT_BOUNDS[0][0], midLat - 0.001], [DISTRICT_BOUNDS[1][0], midLat + 0.001]], { padding: 24 });
    const flatZoom = cam.zoom ?? 10;
    const tiltGain = pitch > 0 ? Math.log2(1 / Math.cos((pitch * Math.PI) / 180)) * 0.85 : 0;
    const fitZoom = Math.min(wOnly?.zoom ?? flatZoom, flatZoom + tiltGain);
    // a tilted view shows less of the far side, so step back a little
    setCamera({ center: [c.lng, c.lat], zoom: fitZoom - (pitch > 0 ? 0.1 : 0), pitch, bearing, duration });
  }, [padding]);
  useEffect(() => {
    if (!mapObj || fitted.current) return;
    fitted.current = true;
    setTimeout(() => fitDistrict(50, 0), 400);
  }, [mapObj, fitDistrict]);

  /* ---- Realistic on/off: switching off returns to the view you had before ---- */
  const prevView = useRef<Camera | null>(null);
  const toggleRealistic = () => {
    const m = mapObjRef.current;
    const now: Camera | null = m ? { center: [m.getCenter().lng, m.getCenter().lat], zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), duration: 1200 } : null;
    if (chips.realistic) {
      setChips((c) => ({ ...c, realistic: false }));
      if (prevView.current) setCamera({ ...prevView.current, duration: 1200 });
      else if (now) setCamera({ ...now, pitch: 0, bearing: 0 });
      prevView.current = now;
    } else {
      setChips((c) => ({ ...c, realistic: true }));
      if (prevView.current) setCamera({ ...prevView.current, duration: 1200 });
      else if (now) setCamera({ ...now, pitch: 55, bearing: now.bearing || -12 });
      prevView.current = now;
    }
  };

  /* ---- draw your own rain area (the browser model) ---- */
  const test = useRainTest(TERRAIN, 'data/boundary/lahore_district.geojson');
  const testLive = (test.status === 'running' || test.status === 'done') && !!test.domain && !!test.canvas;
  const shapes = useMemo<FeatureCollection | null>(() => {
    const f: FeatureCollection['features'] = [];
    const r = test.ring;
    if (r.length >= 3 && !test.drawing) f.push({ type: 'Feature', properties: { kind: 'area' }, geometry: { type: 'Polygon', coordinates: [[...r, r[0]]] } });
    if (test.drawing && r.length >= 2) f.push({ type: 'Feature', properties: { kind: 'path' }, geometry: { type: 'LineString', coordinates: r } });
    if (test.drawing) r.forEach((pt) => f.push({ type: 'Feature', properties: { kind: 'vertex' }, geometry: { type: 'Point', coordinates: pt } }));
    if (test.status === 'done') test.ponds.forEach((pd) => f.push({ type: 'Feature', properties: { kind: 'pond', rank: pd.rank }, geometry: { type: 'Point', coordinates: [pd.lng, pd.lat] } }));
    return f.length ? { type: 'FeatureCollection', features: f } : null;
  }, [test.ring, test.drawing, test.status, test.ponds]);
  const [testVersion, setTestVersion] = useState(0);
  useEffect(() => { if (testLive) setTestVersion((v) => v + 1); }, [testLive, test.minute, test.status]);

  /* ---- where the water collects: maximum depth of the whole storm, deepest pools labelled ---- */
  const [zoneCanvas, setZoneCanvas] = useState<HTMLCanvasElement | null>(null);
  const [pools, setPools] = useState<MapLabel[]>([]);
  useEffect(() => {
    if (!chips.zones || !stats) { setZoneCanvas(null); setPools([]); return; }
    let cancelled = false;
    loadMaxDepth(stats.storm.id).then((mx) => {
      if (cancelled) return;
      const { nx, ny, z } = stats.grid;
      const c = document.createElement('canvas');
      c.width = nx; c.height = ny;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(nx, ny);
      const d = img.data;
      for (let k = 0; k < mx.length; k++) {
        const cm = mx[k];
        if (cm < 15) continue;
        const o = k * 4;
        const t = Math.min(1, (cm - 15) / 150);
        d[o] = 30 + 90 * (1 - t); d[o + 1] = 20 + 40 * (1 - t); d[o + 2] = 160 + 60 * (1 - t); d[o + 3] = 150 + 90 * t;
      }
      ctx.putImageData(img, 0, 0);
      // deepest pools, at least ~1.5 km apart
      const x0 = lonToPx(stats.grid.coordinates[0][0], z), y0 = latToPx(stats.grid.coordinates[0][1], z);
      const idx = Array.from(mx.keys()).filter((k) => mx[k] >= 50).sort((a, b) => mx[b] - mx[a]);
      const picked: number[] = [];
      const sep = 1500 / stats.grid.dx_m;
      for (const k of idx) {
        const i = k % nx, j = Math.floor(k / nx);
        if (picked.every((q) => Math.hypot((q % nx) - i, Math.floor(q / nx) - j) > sep)) picked.push(k);
        if (picked.length >= 10) break;
      }
      const W = 256 * 2 ** z;
      setPools(picked.map((k, n) => {
        const px = x0 + (k % nx) + 0.5, py = y0 + Math.floor(k / nx) + 0.5;
        const lng = (px / W) * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / W))) * 180) / Math.PI;
        return { id: `pool${n}`, lngLat: [lng, lat] as [number, number], text: `Pool ${n + 1}: up to ${(mx[k] / 100).toFixed(1)} m`, tone: 'red' as const };
      }));
      setZoneCanvas(c);
      setCanvasVersion((v) => v + 1);
    }).catch((e) => setErr(String(e)));
    return () => { cancelled = true; };
  }, [chips.zones, stats]);

  const examples = index?.storms.filter((s) => s.group === 'example') ?? [];
  const project = index?.storms.filter((s) => s.group === 'project') ?? [];

  /* ---- slow device check: measured only while the map is idle (not while tiles load),
     and twice in a row before the detail is lowered; the user can switch it back ---- */
  const userDetail = useRef(false);
  useEffect(() => {
    if (lowPower || !mapObj || userDetail.current) return;
    let raf = 0, slow = 0, cancelled = false;
    const measure = () => {
      if (cancelled || document.hidden || !mapObj.loaded()) return;
      let n = 0;
      const t0 = performance.now();
      const f = () => {
        n++;
        if (performance.now() - t0 < 2500) raf = requestAnimationFrame(f);
        else if (n / 2.5 < 20) { slow++; if (slow >= 2 && !userDetail.current) setLowPower(true); }
        else slow = 0;
      };
      raf = requestAnimationFrame(f);
    };
    const onIdle = () => window.setTimeout(measure, 1500);
    mapObj.on('idle', onIdle);
    return () => { cancelled = true; mapObj.off('idle', onIdle); cancelAnimationFrame(raf); };
  }, [mapObj, lowPower]);

  const labels = useMemo<MapLabel[]>(() => {
    const out: MapLabel[] = [];
    if (fNow && fNow.deepest_m >= 0.05) out.push({ id: 'deepest', lngLat: [fNow.deepest_lon, fNow.deepest_lat], text: `Deepest: ${fNow.deepest_m.toFixed(1)} m`, tone: 'red' });
    const w = agentSum?.worst;
    if (chips.people && w) out.push({ id: 'agent', lngLat: [w.lng, w.lat], text: `${w.kind === 'car' ? 'Car could be swept away' : 'Person unsafe'}: ${w.d.toFixed(1)} m deep, ${w.v.toFixed(1)} m/s`, tone: 'red' });
    return out;
  }, [fNow, agentSum, chips.people]);

  /* ---- guided tour ---- */
  const story = useMemo<StoryStep[]>(() => {
    if (!storm) return [];
    const peak = stats?.frames.reduce((b, f) => (f.deepest_m > b.deepest_m ? f : b), stats.frames[0]);
    const focus: [number, number] = peak && peak.deepest_m > 0 ? [peak.deepest_lon, peak.deepest_lat] : [74.33, 31.52];
    const severe = areas?.areas.filter((a) => a.level === 'severe').length;
    const warn = areas?.areas.filter((a) => a.level === 'warning').length;
    return [
      { caption: `A ${rpLabel(storm.rp) ? rpLabel(storm.rp).replace('1 in', '1-in-').replace(' years', '-year') + ', ' : ''}${storm.duration_h}-hour storm over the whole of Lahore District: rain, soil, land cover and terrain, simulated as the storm passes.`, camera: { center: [74.36, 31.45], zoom: 9.9, pitch: 35, bearing: -10 }, mode: 'depth' },
      { caption: 'Closer: the ground in 3D from GEM-15 terrain, and the water running across it to the low ground.', camera: { center: focus, zoom: 13.4, pitch: 62, bearing: 25 }, realistic: true, mode: 'depth' },
      { caption: 'The same water by who it is dangerous for: depth and speed together (Australian Rainfall and Runoff 2019 hazard classes).', camera: { center: focus, zoom: 14.2, pitch: 55, bearing: -20 }, mode: 'hazard', realistic: true },
      { caption: 'Down to the street: people and vehicles at true size on the roads this storm floods (illustrative positions).', camera: { center: focus, zoom: 16.2, pitch: 65, bearing: 40 }, mode: 'depth', realistic: true, people: true },
      { caption: areas ? `Which areas to warn first: ${severe} localities reach severe and ${warn} warning level in this storm.` : 'Which areas to warn first: the area list for this storm is not built yet.', camera: { center: [74.33, 31.46], zoom: 10.2, pitch: 0, bearing: 0 }, mode: 'depth', realistic: false, people: false, tab: 'alerts', sub: 'areas' },
      ...(areas ? [{
        caption: `Footbridges, fords and culvert crossings the water cuts: ${areas.crossings.items.filter((c) => c.kind === 'footbridge' && c.cut).length} of ${areas.crossings.items.filter((c) => c.kind === 'footbridge').length} footbridges, ${areas.crossings.items.filter((c) => c.kind === 'ford' && c.cut).length} of ${areas.crossings.items.filter((c) => c.kind === 'ford').length} fords.`,
        camera: { center: [74.33, 31.46] as [number, number], zoom: 10.4, pitch: 0, bearing: 0 }, mode: 'depth' as PaintMode, tab: 'alerts' as const, sub: 'crossings' as const,
      }, (() => {
        const l30 = areas.lead_time.by_lead.find((x) => x.lead_min === 30)!, l0 = areas.lead_time.by_lead.find((x) => x.lead_min === 0)!;
        return { caption: `30 minutes' more warning: ${(l30.reach_safety[0] - l0.reach_safety[0]).toLocaleString()} to ${(l30.reach_safety[2] - l0.reach_safety[2]).toLocaleString()} more people reach safety (under assumed response rates).`, camera: { center: [74.33, 31.46] as [number, number], zoom: 10.4, pitch: 0, bearing: 0 }, mode: 'depth' as PaintMode, tab: 'alerts' as const, sub: 'lead' as const };
      })()] : []),
    ];
  }, [storm, stats, areas]);
  const flight = useMemo<StoryStep[]>(() => {
    const sev = [...(areas?.areas ?? [])].filter((a) => a.level === 'severe' && a.lon != null)
      .sort((x, y) => (y.people_flooded ?? 0) - (x.people_flooded ?? 0)).slice(0, 3);
    const peak = stats?.frames.reduce((b, f) => (f.deepest_m > b.deepest_m ? f : b), stats.frames[0]);
    const cut = areas?.crossings.items.filter((c) => c.cut).sort((x, y) => y.peak_m - x.peak_m)[0];
    const v = (center: [number, number], zoom: number, pitch: number, bearing: number): Camera => ({ center, zoom, pitch, bearing, duration: 6500 });
    const out: StoryStep[] = [
      { caption: "Bird's-eye flight over the whole model: Lahore District, its red boundary and the water from this storm.", camera: v([74.36, 31.45], 10.3, 60, -20), realistic: true, mode: 'depth' },
      { caption: 'North: the Ravi and Shahdara, where the river meets the city (river flooding itself is coming soon).', camera: v([74.30, 31.62], 12.6, 65, 40), realistic: true },
      { caption: 'The Walled City and the old drains around it — low, dense and slow to drain.', camera: v([74.315, 31.582], 14.6, 66, 80), realistic: true },
      { caption: 'Along the Lahore Canal through the middle of the city.', camera: v([74.335, 31.52], 13.4, 64, 140), realistic: true },
      { caption: 'Punjab University: the storm starts here now. Watch the rain fall and the water run to the low ground and collect (we stop here for 20 seconds).', camera: { ...v([74.2985, 31.495], 15.3, 62, 110), duration: 5000 }, realistic: true, holdMs: 24000, playFrom: 0,
        label: { id: 'pu', lngLat: [74.2985, 31.495], text: 'University of the Punjab', tone: 'dark' } },
      { atMin: Math.min(total, (storm?.duration_h ?? 3) * 60 + 30), caption: 'South and east: Model Town, DHA and the farmland towards Raiwind — where rain soaks in more and ponds in fields.', camera: v([74.40, 31.40], 11.8, 62, 200), realistic: true },
    ];
    if (peak && peak.deepest_m > 0) out.push({ caption: `The deepest water in this storm: ${peak.deepest_m.toFixed(1)} m at its peak.`, camera: v([peak.deepest_lon, peak.deepest_lat], 15.2, 65, 250), realistic: true });
    sev.forEach((a, i) => out.push({ caption: `Severe area ${i + 1}: ${a.name}${a.parent ? `, ${a.parent}` : ''} — about ${(a.people_flooded ?? 0).toLocaleString()} people live where it floods.`, camera: v([a.lon!, a.lat!], 15, 64, 300 + i * 30), realistic: true, people: i === 0 }));
    if (cut) out.push({ caption: `A crossing the water cuts: ${cut.name ?? 'unnamed ' + cut.kind}, up to ${cut.peak_m.toFixed(1)} m of water.`, camera: v([cut.lon, cut.lat], 15.4, 62, 20), realistic: true, people: false });
    out.push({ caption: 'Back up over the whole district: the hazard to people and vehicles (ARR 2019 classes).', camera: v([74.36, 31.45], 10.4, 55, 0), mode: 'hazard', realistic: true, people: false });
    out.push({ caption: 'End of the flight. Explore any place yourself — click the map for depth and speed.', camera: v([74.36, 31.45], 9.75, 0, 0), mode: 'depth', realistic: false });
    return out;
  }, [areas, stats, total, storm]);
  const [tourKind, setTourKind] = useState<'story' | 'flight'>('story');
  const [stepLabel, setStepLabel] = useState<MapLabel | null>(null);
  const steps = tourKind === 'flight' ? flight : story;
  const [step, setStep] = useState(-1);
  useEffect(() => {
    if (step < 0 || step >= steps.length) { setCaption(null); return; }
    const s = steps[step];
    setCaption(s.caption);
    setCamera({ ...s.camera });
    setChips((c) => ({ ...c, hazard: s.mode === 'hazard', realistic: s.realistic ?? c.realistic, people: s.people ?? c.people }));
    if (s.tab) setTab(s.tab);
    if (s.sub) setAlertSub(s.sub);
    setStepLabel(s.label ?? null);
    if (s.playFrom != null) { setTMin(s.playFrom); setSpeed(10); setPlaying(true); }
    else if (s.atMin != null) { setPlaying(false); setTMin(s.atMin); }
    const id = setTimeout(() => setStep((x) => (x + 1 < steps.length ? x + 1 : -1)), s.holdMs ?? (tourKind === 'flight' ? 8000 : 9000));
    return () => clearTimeout(id);
  }, [step, steps, tourKind]);
  const startFlight = () => {
    setTourKind('flight');
    setFloodType('flash');
    setTMin(Math.min(total, (storm?.duration_h ?? 3) * 60 + 30)); // just after the rain: most water on the ground
    setPlaying(false);
    setStep(0);
  };
  const startTour = () => {
    setTourKind('story');
    setTMin(Math.min(total, (storm?.duration_h ?? 3) * 60 * 0.55));
    setPlaying(true);
    setStep(0);
  };

  /* ---- panels leave this much of the screen covered: the map centres in the rest ---- */
  const bottomRef = useRef<HTMLElement | null>(null);
  const [bottomH, setBottomH] = useState(220);
  useEffect(() => {
    const el = bottomRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBottomH(el.offsetHeight + 12));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // panels no longer sit on the map, so only a small margin is kept
  const padding = useMemo(() => ({ top: 8, bottom: 8 + 0 * bottomH, left: 8, right: 8 }), [bottomH]);

  /* ---- whole district in view on first load, tilted ---- */
  const fitted = useRef(false);
  const fitDistrict = useCallback((pitch: number, duration = 1200) => {
    const m = mapObjRef.current;
    if (!m) return;
    const bearing = pitch > 0 ? -12 : 0;
    // the map already keeps the panels' space as padding, so only a small margin here
    m.setPadding(padding);
    const cam = m.cameraForBounds(DISTRICT_BOUNDS, { padding: 24 });
    if (!cam?.center) return;
    const c = cam.center as unknown as { lng: number; lat: number };
    // A tilted view squeezes the north-south extent, so the height allows more zoom than a flat fit;
    // the east-west width still has to fit.
    const midLat = (DISTRICT_BOUNDS[0][1] + DISTRICT_BOUNDS[1][1]) / 2;
    const wOnly = m.cameraForBounds([[DISTRICT_BOUNDS[0][0], midLat - 0.001], [DISTRICT_BOUNDS[1][0], midLat + 0.001]], { padding: 24 });
    const flatZoom = cam.zoom ?? 10;
    const tiltGain = pitch > 0 ? Math.log2(1 / Math.cos((pitch * Math.PI) / 180)) * 0.85 : 0;
    const fitZoom = Math.min(wOnly?.zoom ?? flatZoom, flatZoom + tiltGain);
    // a tilted view shows less of the far side, so step back a little
    setCamera({ center: [c.lng, c.lat], zoom: fitZoom - (pitch > 0 ? 0.1 : 0), pitch, bearing, duration });
  }, [padding]);
  useEffect(() => {
    if (!mapObj || fitted.current) return;
    fitted.current = true;
    setTimeout(() => fitDistrict(50, 0), 400);
  }, [mapObj, fitDistrict]);

  /* ---- Realistic on/off: switching off returns to the view you had before ---- */
  const prevView = useRef<Camera | null>(null);
  const toggleRealistic = () => {
    const m = mapObjRef.current;
    const now: Camera | null = m ? { center: [m.getCenter().lng, m.getCenter().lat], zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), duration: 1200 } : null;
    if (chips.realistic) {
      setChips((c) => ({ ...c, realistic: false }));
      if (prevView.current) setCamera({ ...prevView.current, duration: 1200 });
      else if (now) setCamera({ ...now, pitch: 0, bearing: 0 });
      prevView.current = now;
    } else {
      setChips((c) => ({ ...c, realistic: true }));
      if (prevView.current) setCamera({ ...prevView.current, duration: 1200 });
      else if (now) setCamera({ ...now, pitch: 55, bearing: now.bearing || -12 });
      prevView.current = now;
    }
  };

  /* ---- draw your own rain area (the browser model) ---- */
  const test = useRainTest(TERRAIN, 'data/boundary/lahore_district.geojson');
  const testLive = (test.status === 'running' || test.status === 'done') && !!test.domain && !!test.canvas;
  const shapes = useMemo<FeatureCollection | null>(() => {
    const f: FeatureCollection['features'] = [];
    const r = test.ring;
    if (r.length >= 3 && !test.drawing) f.push({ type: 'Feature', properties: { kind: 'area' }, geometry: { type: 'Polygon', coordinates: [[...r, r[0]]] } });
    if (test.drawing && r.length >= 2) f.push({ type: 'Feature', properties: { kind: 'path' }, geometry: { type: 'LineString', coordinates: r } });
    if (test.drawing) r.forEach((pt) => f.push({ type: 'Feature', properties: { kind: 'vertex' }, geometry: { type: 'Point', coordinates: pt } }));
    if (test.status === 'done') test.ponds.forEach((pd) => f.push({ type: 'Feature', properties: { kind: 'pond', rank: pd.rank }, geometry: { type: 'Point', coordinates: [pd.lng, pd.lat] } }));
    return f.length ? { type: 'FeatureCollection', features: f } : null;
  }, [test.ring, test.drawing, test.status, test.ponds]);
  const [testVersion, setTestVersion] = useState(0);
  useEffect(() => { if (testLive) setTestVersion((v) => v + 1); }, [testLive, test.minute, test.status]);

  /* ---- where the water collects: maximum depth of the whole storm, deepest pools labelled ---- */
  const [zoneCanvas, setZoneCanvas] = useState<HTMLCanvasElement | null>(null);
  const [pools, setPools] = useState<MapLabel[]>([]);
  useEffect(() => {
    if (!chips.zones || !stats) { setZoneCanvas(null); setPools([]); return; }
    let cancelled = false;
    loadMaxDepth(stats.storm.id).then((mx) => {
      if (cancelled) return;
      const { nx, ny, z } = stats.grid;
      const c = document.createElement('canvas');
      c.width = nx; c.height = ny;
      const ctx = c.getContext('2d')!;
      const img = ctx.createImageData(nx, ny);
      const d = img.data;
      for (let k = 0; k < mx.length; k++) {
        const cm = mx[k];
        if (cm < 15) continue;
        const o = k * 4;
        const t = Math.min(1, (cm - 15) / 150);
        d[o] = 30 + 90 * (1 - t); d[o + 1] = 20 + 40 * (1 - t); d[o + 2] = 160 + 60 * (1 - t); d[o + 3] = 150 + 90 * t;
      }
      ctx.putImageData(img, 0, 0);
      // deepest pools, at least ~1.5 km apart
      const x0 = lonToPx(stats.grid.coordinates[0][0], z), y0 = latToPx(stats.grid.coordinates[0][1], z);
      const idx = Array.from(mx.keys()).filter((k) => mx[k] >= 50).sort((a, b) => mx[b] - mx[a]);
      const picked: number[] = [];
      const sep = 1500 / stats.grid.dx_m;
      for (const k of idx) {
        const i = k % nx, j = Math.floor(k / nx);
        if (picked.every((q) => Math.hypot((q % nx) - i, Math.floor(q / nx) - j) > sep)) picked.push(k);
        if (picked.length >= 10) break;
      }
      const W = 256 * 2 ** z;
      setPools(picked.map((k, n) => {
        const px = x0 + (k % nx) + 0.5, py = y0 + Math.floor(k / nx) + 0.5;
        const lng = (px / W) * 360 - 180;
        const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / W))) * 180) / Math.PI;
        return { id: `pool${n}`, lngLat: [lng, lat] as [number, number], text: `Pool ${n + 1}: up to ${(mx[k] / 100).toFixed(1)} m`, tone: 'red' as const };
      }));
      setZoneCanvas(c);
      setCanvasVersion((v) => v + 1);
    }).catch((e) => setErr(String(e)));
    return () => { cancelled = true; };
  }, [chips.zones, stats]);

  const examples = index?.storms.filter((s) => s.group === 'example') ?? [];
  const project = index?.storms.filter((s) => s.group === 'project') ?? [];

  /* ---- labels on the flooded places in view, from the model depth now (no overlaps) ---- */
  const [placeLabels, setPlaceLabels] = useState<MapLabel[]>([]);
  useEffect(() => {
    const m = mapObj;
    if (!m || !areas || !stats || testLive) { setPlaceLabels([]); return; }
    let timer = 0;
    const build = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (m.getZoom() < 12.8) { setPlaceLabels([]); return; }
        const b = m.getBounds();
        const cands: { a: (typeof areas.areas)[number]; d: number }[] = [];
        for (const a of areas.areas) {
          if (a.lon == null || a.lat == null || !b.contains([a.lon, a.lat])) continue;
          // deepest model water within ~150 m of the place point
          let d = 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const w = depthAtRef.current(a.lon + dx * 0.0007, a.lat + dy * 0.0006);
            if (w && w.d > d) d = w.d;
          }
          if (d >= 0.15) cands.push({ a, d });
        }
        cands.sort((x, y) => y.d - x.d);
        const placed: { x: number; y: number }[] = [];
        const out: MapLabel[] = [];
        for (const c of cands) {
          const p = m.project([c.a.lon!, c.a.lat!]);
          if (placed.some((q) => Math.abs(q.x - p.x) < 170 && Math.abs(q.y - p.y) < 46)) continue;
          placed.push(p);
          out.push({ id: `pl-${c.a.name}`, lngLat: [c.a.lon!, c.a.lat!], text: `<b>${c.a.name}</b><br><span style="opacity:.8">Model depth ${c.d.toFixed(1)} m</span>`, tone: 'callout' });
          if (out.length >= 7) break;
        }
        setPlaceLabels(out);
      }, 250);
    };
    build();
    m.on('moveend', build);
    const iv = window.setInterval(build, 2000);
    return () => { m.off('moveend', build); window.clearInterval(iv); window.clearTimeout(timer); };
  }, [mapObj, areas, stats, testLive]);

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800">
      {/* first screen: nothing sits on top of the map */}
      <div className="grid gap-2 p-2 lg:h-screen lg:grid-cols-[300px_minmax(0,1fr)_190px]">
        {/* ---------- map + controls ---------- */}
        <div className="flex min-h-[72vh] flex-col gap-2 lg:order-2 lg:min-h-0">
          <div className="relative min-h-[60vh] flex-1 overflow-hidden rounded-lg shadow lg:min-h-0">
            <StormMap
              canvas={floodType === 'river' ? null : testLive ? test.canvas : diffCanvas ?? zoneCanvas ?? (chips.depth ? canvas : null)}
              coordinates={testLive && test.domain ? test.domain.coordinates : stats?.grid.coordinates ?? null}
              canvasVersion={canvasVersion + testVersion}
              padding={padding}
              drawing={test.drawing}
              shapes={shapes}
              onMapClick={(lng, lat) => { if (!test.drawing) return false; test.addPoint(lng, lat); return true; }}
              onMapDblClick={() => { if (test.drawing && test.ring.length >= 4) test.finishDrawing(true); }}
              basemap={basemap}
              lowPower={lowPower}
              terrain3d={chips.realistic}
              ground={chips.ground}
              buildings
              naturalWater={chips.natural}
              agents={chips.people ? agents : null}
              mapillaryToken={MLY}
              streetPhotos={chips.photos}
              onMap={setMapObj}
              camera={camera}
              labels={[...labels, ...(chips.zones ? pools : []), ...(stepLabel && step >= 0 ? [stepLabel] : [])]}
              onProbe={(ll) => {
                if (testLive) {
                  const d = test.depthAt(ll[0], ll[1]);
                  if (d === null) return null;
                  return d < 0.01 ? '<b>Dry here</b> in your rain test' : `<b>${d.toFixed(2)} m deep</b> (${(d * 3.2808).toFixed(2)} ft) in your rain test at T+${Math.floor(test.minute / 60)}:${String(Math.round(test.minute % 60)).padStart(2, '0')}`;
                }
                return onProbe(ll);
              }}
            />
            <RainSky rateMmH={testLive ? 0 : playing || tMin > 0 ? rainNow : 0} lightning={chips.lightning && !lowPower} wetness={testLive || !storm ? 0 : wetness(storm, tMin)} lowPower={lowPower} />
            {/* always visible on the map: what this is, and how long the storm has been running */}
            <div className="pointer-events-none absolute left-2 top-2 z-10 flex flex-col items-start gap-1">
              <span className="rounded bg-rose-700/90 px-2 py-0.5 text-[10px] font-semibold text-white shadow">DEMO – Uncalibrated, not for decisions or emergency use</span>
            </div>
            {!testLive && storm && (
              <div className="pointer-events-none absolute right-2 top-2 z-10 rounded-lg bg-slate-900/85 px-3 py-1.5 text-white shadow-lg">
                <p className="text-[10px] uppercase tracking-wide text-slate-300">Time since the rain began</p>
                <p className="text-[20px] font-semibold leading-none tabular-nums">{Math.floor(tMin / 60)}:{String(Math.floor(tMin % 60)).padStart(2, '0')} <span className="text-[11px] font-normal text-slate-300">h:min · {clock(startH, tMin)}</span></p>
                <p className="mt-0.5 text-[10px] text-slate-300">{rainNow > 0 ? `Raining ${rainNow.toFixed(0)} mm/h` : tMin >= storm.duration_h * 60 ? 'Rain has stopped' : 'Not raining'}</p>
              </div>
            )}
            {test.ring.length >= 3 && !test.drawing && (
              <div className="pointer-events-none absolute inset-0"><AreaRain map={mapObj} ring={test.ring} rateMmH={test.rainRateMmH} enabled={test.raining} /></div>
            )}

            {/* ---------- caption ---------- */}
            {caption && (
              <div className="pointer-events-none absolute left-1/2 top-3 z-20 w-[min(560px,60vw)] -translate-x-1/2 rounded-lg bg-slate-950/90 px-5 py-3 text-center text-[15px] leading-snug text-white shadow-lg">
                {caption}
              </div>
            )}

            {chips.drops && floodType === 'flash' && !testLive && (
              <Raindrops map={mapObj} sample={sampleFlow} rateMmH={rainNow} simSecPerSec={playing ? speed * 60 : 60} density={dropCount} />
            )}
          </div>
          <div ref={bottomRef as never} className="rounded-lg bg-white px-2 py-1.5 shadow">
            <div className="flex flex-wrap items-center gap-1 text-[11px]">
              <button aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (tMin >= total) setTMin(0); setPlaying((p) => !p); }} className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white shadow disabled:opacity-40" disabled={!stats}>
                {playing ? '❚❚' : '▶'}
              </button>
              {[5, 10, 20].map((s) => (
                <ChipBtn key={s} on={speed === s} onClick={() => setSpeed(s)}>{s} min/s</ChipBtn>
              ))}
              <span className="mx-1 h-4 w-px bg-slate-200" />
              <ChipBtn on={chips.depth} onClick={() => toggle('depth')} title="The modelled water depth on the ground">Water depth</ChipBtn>
          <ChipBtn on={chips.drops} onClick={() => toggle('drops')} title="Live raindrops: each drop falls with the rain and then moves with the modelled water, downhill to where it collects">Raindrops (live flow)</ChipBtn>
          {chips.drops && (
            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] text-amber-800" title="The saved model frames have water speed but not its direction; the direction is worked out from the slope of the modelled water surface.">direction from water-surface slope</span>
          )}
          {chips.drops && (
            <label className="flex items-center gap-1 rounded-full border border-slate-300 px-2 py-0.5" title="How many raindrops are tracked at once">
              Drops
              <select value={dropCount} onChange={(e) => setDropCount(Number(e.target.value))} className="bg-transparent text-[11px] outline-none">
                {[2000, 6000, 14000].map((n) => <option key={n} value={n}>{n.toLocaleString()}</option>)}
              </select>
            </label>
          )}
          <ChipBtn on={chips.flow} onClick={() => toggle('flow')}>Flow</ChipBtn>
              <ChipBtn on={false} disabled title="Ravi river inflow is not in these rain-only runs (next model step)">River overflow</ChipBtn>
              <ChipBtn on={chips.hazard} onClick={() => toggle('hazard')}>Hazard</ChipBtn>
              <ChipBtn on={chips.zones} onClick={() => toggle('zones')} title="Where the water collects: the deepest water anywhere during the whole storm, with the 10 deepest pools labelled">Where water collects</ChipBtn>
              <ChipBtn on={chips.natural} onClick={() => toggle('natural')}>Natural water</ChipBtn>
              <ChipBtn on={chips.people} onClick={() => toggle('people')} title="Illustrative people and vehicles on flooded roads (not real positions)">People &amp; vehicles</ChipBtn>
              <span className="flex items-center overflow-hidden rounded-full border border-slate-300" role="group" aria-label="Map style">
                {([['styled', '3D city'], ['street', 'Street map'], ['satellite', 'Satellite']] as const).map(([k, l]) => (
                  <button key={k} onClick={() => setBasemap(k)} aria-pressed={basemap === k} className={`px-2 py-0.5 ${basemap === k ? 'bg-blue-50 text-blue-800' : 'text-slate-600 hover:bg-slate-50'}`}>{l}</button>
                ))}
              </span>
              <ChipBtn on={chips.photos} disabled={!MLY} onClick={() => toggle('photos')}
                title={MLY ? 'Mapillary street photos (green lines and dots; zoom in, then click a dot). Photos were taken on other days, not during this storm.' : 'Street photos need a Mapillary client token in src/config/mapillary.ts'}>
                Street photos
              </ChipBtn>
              <label className="flex items-center gap-1 rounded-full border border-slate-300 px-2 py-0.5">
                Starts
                <select value={startH} onChange={(e) => setStartH(Number(e.target.value))} className="bg-transparent text-[11px] outline-none">
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
                </select>
              </label>
              <ChipBtn on={chips.ground} onClick={() => toggle('ground')}>Ground</ChipBtn>
              <ChipBtn on={chips.realistic} onClick={toggleRealistic} title="3D ground and buildings. Click again to go back to your previous view.">Realistic</ChipBtn>
              <ChipBtn on={chips.lightning} onClick={() => toggle('lightning')}>Lightning</ChipBtn>
              <span className="ml-auto" />
              <button onClick={() => { setStep(-1); fitDistrict(chips.realistic ? 50 : 0); }} className="rounded-full border border-slate-400 bg-white px-3 py-1 text-[11px] font-medium text-slate-800" title="Back to the whole of Lahore District">⌂ Full Lahore</button>
              <button onClick={startFlight} disabled={!stats} className="rounded-full bg-sky-700 px-3 py-1 text-[11px] font-medium text-white disabled:opacity-40">✈ Bird's-eye flight</button>
              <button onClick={startTour} disabled={!stats} className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-medium text-white disabled:opacity-40">▶ Guided tour</button>
              {step >= 0 && <button onClick={() => setStep(-1)} className="rounded-full border border-slate-300 px-2 py-1 text-[11px]">■ Stop</button>}
              <ChipBtn on={!lowPower} onClick={() => { userDetail.current = true; setLowPower((v) => !v); }} title="Full detail (roofs, tree trunks, water sheen) or a lighter view for slower computers and phones">{lowPower ? 'Detail: light' : 'Detail: full'}</ChipBtn>
              <a href="#details" className="rounded-full border border-slate-300 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50" title="The chart and the details are below the map">↓ Chart &amp; details</a>
            </div>
          </div>
        </div>

        {/* ---------- left column ---------- */}
        <aside className="overflow-y-auto rounded-lg bg-white p-3 shadow lg:order-1">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Lahore District</p>
        </div>
        <h1 className="text-[17px] font-semibold leading-tight text-slate-900">Flood depth and warnings</h1>
        <p className="mt-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800">DEMO – Uncalibrated, not for decisions or emergency use</p>
        <div className="mt-1.5 flex gap-1 text-[11px]" role="group" aria-label="Flood type">
          <button onClick={() => setFloodType('flash')} aria-pressed={floodType === 'flash'} className={`flex-1 rounded border px-1.5 py-1 ${floodType === 'flash' ? 'border-blue-500 bg-blue-50 font-medium text-blue-800' : 'border-slate-300 text-slate-600'}`}>Flash flood (rain)</button>
          <button onClick={() => setFloodType('river')} aria-pressed={floodType === 'river'} className={`flex-1 rounded border px-1.5 py-1 ${floodType === 'river' ? 'border-amber-500 bg-amber-50 font-medium text-amber-800' : 'border-slate-300 text-slate-600'}`}>Riverine (Ravi) · Coming soon</button>
        </div>
        {floodType === 'river' && (
          <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 text-[11px] leading-snug text-amber-900">
            <p className="font-semibold">Riverine flooding — Coming soon</p>
            <p className="mt-1">No river flood results are shown, because the river model is not ready. It needs: Ravi inflow hydrographs (e.g. Aug 2025: 219,770 cusecs at Shahdara), surveyed channel and flood bunds, and a check against the Sentinel-1 flood map. Switch back to <button className="underline" onClick={() => setFloodType('flash')}>Flash flood</button> to see the rain results.</p>
          </div>
        )}
        <div role="tablist" className="mt-2 flex gap-2.5 border-b border-slate-200 text-[12px]">
          {([['example', 'Storms'], ['mine', 'Compare'], ['draw', 'Your rain'], ['alerts', 'Alerts'], ['data', 'About data']] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 pb-1.5 ${tab === k ? 'border-slate-900 font-medium text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{l}</button>
          ))}
        </div>

        {err && <p className="mt-2 rounded bg-rose-50 p-2 text-xs text-rose-800">{err}</p>}

        {tab === 'example' && (
          <div className="mt-2 space-y-1.5">
            {examples.map((s) => (
              <StormCard key={s.id} s={s} active={s.id === stormId} onClick={() => { setStormId(s.id); setPlaying(false); setStep(-1); }} />
            ))}
            {storm && index && (
              <p className="pt-1 text-[11px] leading-snug text-slate-500">
                {storm.rp ? `A ${rpLabel(storm.rp)}, ${storm.duration_h}-hour storm: ${storm.total_mm} mm at the PMD Jail Road gauge. ` : ''}
                Depths from {index.idf.station} ({index.idf.citation.split('(')[0].trim()} 2016, {index.idf.distribution}). Storm shape: alternating 10-minute blocks from the same curve.
              </p>
            )}
            <button onClick={() => setTab('draw')} className="mt-1 inline-block rounded-full border border-slate-300 px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-50">What if… (draw your own rain area)</button>
          </div>
        )}

        {tab === 'data' && <InputsTab />}
        {tab === 'draw' && (
          <div className="mt-2 text-[12px]">
            <p className="mb-2 text-[11px] leading-snug text-slate-600">Your own rainfall scenario: draw any area inside Lahore District, choose the rain (for example 30 mm in 2 h or 60 mm in 4 h) and watch where the water runs and collects. It runs in your browser on GEM-15 terrain (~16 m).</p>
            <RainTestPanel test={test} map={mapObj} />
          </div>
        )}

        {tab === 'mine' && (
          <div className="mt-2 space-y-1.5">
            <p className="text-[11px] text-slate-500">Project scenarios (the storms set for this study; S1 is also run in HEC-RAS).</p>
            {project.map((s) => (
              <StormCard key={s.id} s={s} active={s.id === stormId} onClick={() => { setStormId(s.id); setPlaying(false); setStep(-1); }} />
            ))}
            <p className="pt-1 text-[11px] text-slate-500">
              Add your own scenario: <button className="underline" onClick={() => setTab('draw')}>draw an area and choose the rain</button>.
            </p>
            {index && <CompareTab storms={index.storms} build={BUILD} value={cmp} onChange={setCmp} />}
          </div>
        )}

        {tab === 'alerts' && <AlertsTab areas={areas} sub={alertSub} setSub={setAlertSub} onFocus={(lng, lat) => setCamera({ center: [lng, lat], zoom: 14.5, pitch: 55, bearing: 0 })} />}
        {chips.people && agentSum && agentSum.cars + agentSum.people > 0 && (
          <p className="mt-2 rounded bg-amber-50 p-2 text-[10px] leading-snug text-amber-900">
            In view: {agentSum.carsUnsafe} of {agentSum.cars} vehicles and {agentSum.peopleUnsafe} of {agentSum.people} people stand in water unsafe for them (ARR 2019). People and vehicles are illustrative — placed along OpenStreetMap roads, not real positions.
          </p>
        )}
        {chips.photos && MLY && <p className="mt-2 text-[10px] text-slate-500">Street photos: click any green line or dot to open the nearest street photo (zoom in for dots). Photos are from other days, not this storm. © Mapillary contributors, CC BY-SA 4.0.</p>}
        {chips.people && (!agentSum || agentSum.cars + agentSum.people === 0) && <p className="mt-2 text-[10px] text-slate-500">Zoom in to street level (zoom 14.5+) to see people and vehicles.</p>}
        </aside>

        {/* ---------- right column: numbers ---------- */}
        <aside className="overflow-y-auto rounded-lg bg-white p-3 text-[11px] shadow lg:order-3">
        <p className="text-[15px] font-semibold text-slate-900">{fmtT(tMin)} <span className="text-[11px] font-normal text-slate-500">{clock(startH, tMin)}</span></p>
        {testLive && <p className="mt-1 rounded bg-sky-50 p-1 text-[10px] text-sky-800">Map shows your rain test. These numbers are for the city-wide storm.</p>}
        <Stat label="Raining now" v={rainNow.toFixed(1)} u="mm/h" />
        <Stat label="Rain so far" v={storm ? cumRain(storm, tMin).toFixed(0) : '—'} u="mm" />
        <Stat label="Flooded ≥ 15 cm" v={fNow ? fNow.flooded15_km2.toFixed(1) : '—'} u="km²" />
        <Stat label="Deep water ≥ 50 cm" v={fNow ? fNow.deep50_km2.toFixed(2) : '—'} u="km²" />
        <Stat label="Out of bank ≥ 15 cm" v={fNow ? fNow.out_of_bank15_km2.toFixed(1) : '—'} u="km²" />
        {fNow?.built15_km2 != null && <Stat label="Built-up ground ≥ 15 cm" v={fNow.built15_km2.toFixed(1)} u="km²" />}
        <Stat label="Deepest point" v={fNow ? fNow.deepest_m.toFixed(1) : '—'} u="m" />
        <div className="mt-2 border-t border-slate-200 pt-2">
          {mode === 'hazard' ? (
            <div className="space-y-0.5">
              {HAZARD.map((h) => (
                <p key={h.cls} className="flex items-start gap-1.5 leading-tight"><span className="mt-0.5 h-2.5 w-2.5 shrink-0" style={{ background: h.color }} /><span><b>{h.label}</b> {h.who}</span></p>
              ))}
            </div>
          ) : (
            <div>
              <p className="mb-1 text-slate-500">Flood water depth (model)</p>
              <div className="flex h-2.5 overflow-hidden rounded">{DEPTH_STOPS.map((s) => <span key={s.m} className="flex-1" style={{ background: s.color }} />)}</div>
              <div className="mt-0.5 flex justify-between text-[9px] text-slate-500">{DEPTH_STOPS.map((s) => <span key={s.m}>{s.label}</span>)}</div>
              <p className="mt-2 flex items-center gap-1.5 text-[10px] text-slate-600"><span className="inline-block h-2.5 w-5 rounded-sm" style={{ background: '#2f8f9e' }} />River, canal, pond (mapped — not flood)</p>
            </div>
          )}
        </div>
        </aside>
      </div>

      {/* ---------- below the map: chart and details (scroll down) ---------- */}
      <section id="details" className="space-y-2 px-2 pb-6">
        <div className="rounded-lg bg-white p-3 shadow">
          <p className="mb-1 text-[13px] font-semibold text-slate-900">Rain and flooded area over time <span className="text-[11px] font-normal text-slate-500">— click the chart to jump to that moment</span></p>
          {storm && stats ? (
            <Timeline storm={storm} frames={stats.frames} tMin={tMin} onSeek={(t) => { setTMin(t); }} tall />
          ) : (
            <p className="py-6 text-center text-sm text-slate-500">{storm && !storm.has_results ? 'This storm has not been simulated yet — Data not available.' : 'Loading…'}</p>
          )}
        </div>
        {storm && stats && <DetailsTable stats={stats} startH={startH} onSeek={(t) => { setTMin(t); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />}
        <p className="px-1 text-[10px] leading-snug text-slate-500">
          Uncalibrated design storms on a {stats ? stats.grid.dx_m.toFixed(0) : '33'} m grid over GEM-15 terrain (Google, CC-BY 4.0); land cover ESA WorldCover 2021 (CC-BY 4.0); buildings Overture Maps (Google, Microsoft, OSM) — height from OSM where mapped (under 1%), others drawn at 6 m, not measured; trees from ESA WorldCover; boundary: Lahore District. Not a forecast or warning service.
          {stats && ` Mass balance error ${stats.mass_balance.error_pct}%.`}
        </p>
      </section>
    </div>
  );
}

/** 0..1: how wet the ground looks — builds with rain, dries over ~1 h after it stops (display only) */
function wetness(s: { hyeto: number[]; block_min: number; duration_h: number }, t: number) {
  const fallen = cumRain(s, t);
  if (fallen <= 0) return 0;
  const end = s.duration_h * 60;
  const dry = t > end ? Math.max(0, 1 - (t - end) / 60) : 1;
  return Math.min(1, fallen / 20) * dry;
}

function cumRain(s: { hyeto: number[]; block_min: number }, t: number) {
  let acc = 0;
  for (let i = 0; i < s.hyeto.length; i++) {
    const a = i * s.block_min, b = a + s.block_min;
    if (t >= b) acc += s.hyeto[i];
    else if (t > a) { acc += (s.hyeto[i] * (t - a)) / s.block_min; break; }
    else break;
  }
  return acc;
}

function Stat({ label, v, u }: { label: string; v: string; u: string }) {
  return (
    <div className="mt-1.5">
      <p className="text-[10px] text-slate-500">{label}</p>
      <p className="text-[15px] font-semibold leading-none text-slate-900">{v} <span className="text-[10px] font-normal text-slate-500">{u}</span></p>
    </div>
  );
}

function ChipBtn({ on, onClick, children, disabled, title }: { on: boolean; onClick?: () => void; children: React.ReactNode; disabled?: boolean; title?: string }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} disabled={disabled} title={title}
      className={`rounded-full border px-2 py-0.5 transition ${on ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 text-slate-600 hover:bg-slate-50'} disabled:cursor-not-allowed disabled:opacity-45`}>
      {children}
    </button>
  );
}

function StormCard({ s, active, onClick }: { s: { name: string; rp?: number; total_mm: number; duration_h: number; has_results: boolean }; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`block w-full rounded-md border px-2.5 py-1.5 text-left ${active ? 'border-blue-500 ring-1 ring-blue-400' : 'border-slate-200 hover:border-slate-300'}`}>
      <span className="block text-[12px] text-slate-900">{s.name}{s.rp ? ` (1 in ${s.rp} years)` : ''}</span>
      <span className="block text-[10px] text-slate-500">{s.total_mm} mm / {s.duration_h} h{!s.has_results && ' · not simulated yet'}</span>
    </button>
  );
}

function AlertsTab({ areas, onFocus, sub, setSub }: { areas: AreasFile | null; onFocus: (lng: number, lat: number) => void; sub: 'areas' | 'crossings' | 'lead'; setSub: (s: 'areas' | 'crossings' | 'lead') => void }) {
  const [lead, setLead] = useState(30);
  const [all, setAll] = useState(false);
  if (!areas) return <p className="mt-3 text-[12px] text-slate-500">Data not available: this storm has no area list yet.</p>;
  const order = { severe: 0, warning: 1, watch: 2 } as const;
  const rows = [...areas.areas].sort((a, b) => order[a.level] - order[b.level] || (a.first50_min ?? a.first15_min ?? 1e9) - (b.first50_min ?? b.first15_min ?? 1e9));
  const nSev = rows.filter((r) => r.level === 'severe').length, nWarn = rows.filter((r) => r.level === 'warning').length;
  const items = areas.crossings.items;
  const cut = items.filter((c) => c.cut).sort((a, b) => (a.cut_from_min ?? 1e9) - (b.cut_from_min ?? 1e9));
  const count = (k: string) => `${items.filter((c) => c.kind === k && c.cut).length} of ${items.filter((c) => c.kind === k).length}`;
  const L = areas.lead_time.by_lead.find((x) => x.lead_min === lead)!;
  const L0 = areas.lead_time.by_lead.find((x) => x.lead_min === 0)!;
  return (
    <div className="mt-2 text-[11px]">
      <div className="mb-2 flex gap-1">
        {([['areas', 'Areas to warn'], ['crossings', 'Crossings'], ['lead', 'Warning time']] as const).map(([k, l]) => (
          <button key={k} onClick={() => setSub(k)} className={`rounded-full border px-2 py-0.5 ${sub === k ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300 text-slate-600'}`}>{l}</button>
        ))}
      </div>
      {sub === 'areas' && (
        <div className="space-y-1.5">
          <p className="text-slate-700"><b>{nSev}</b> localities reach severe and <b>{nWarn}</b> warning in this storm.</p>
          {(all ? rows : rows.slice(0, 12)).map((a) => (
            <button key={a.name + (a.parent ?? '') + a.level} onClick={() => a.lon != null && a.lat != null && onFocus(a.lon, a.lat)} className="block w-full rounded border border-slate-200 p-2 text-left hover:border-slate-300">
              <span className="flex items-center gap-2"><span className={`rounded border px-1 text-[10px] ${a.level === 'severe' ? 'border-red-400 text-red-700' : a.level === 'warning' ? 'border-amber-400 text-amber-700' : 'border-slate-300 text-slate-600'}`}>{a.level[0].toUpperCase() + a.level.slice(1)}</span><b className="text-slate-900">{a.name}</b></span>
              {a.parent && <span className="block text-slate-500">{a.parent}</span>}
              {a.first50_min != null ? <span className="block">over 50 cm by {fmtT(a.first50_min)}</span> : a.first15_min != null && <span className="block">over 15 cm by {fmtT(a.first15_min)}</span>}
              {a.people_flooded != null && a.people_total != null && <span className="block">≈ {a.people_flooded.toLocaleString()} of {a.people_total.toLocaleString()} people live where it floods</span>}
            </button>
          ))}
          <button onClick={() => setAll((v) => !v)} className="rounded-full border border-slate-300 px-2 py-0.5">{all ? 'Show fewer' : `All ${rows.length} localities`}</button>
          <div className="mt-2 rounded bg-slate-50 p-2">
            <p className="mb-1 font-medium text-slate-700">By tehsil</p>
            {areas.tehsils.map((t) => (
              <p key={t.name} className="flex justify-between gap-2"><span>{t.name.replace(' Tehsil', '')}</span><span className="text-slate-600">{t.people_flooded.toLocaleString()} people · {t.flooded15_km2} km²</span></p>
            ))}
          </div>
          <p className="text-[10px] leading-snug text-slate-500">{areas.rule} Units: {areas.unit_label}. Sources: {areas.source}.</p>
        </div>
      )}
      {sub === 'crossings' && (
        <div className="space-y-1.5">
          <p className="text-slate-700">Footbridges: <b>{count('footbridge')}</b> cut · Fords: <b>{count('ford')}</b> · Culvert crossings: <b>{count('culvert')}</b> in this run.</p>
          {cut.slice(0, 30).map((c) => (
            <button key={c.osm} onClick={() => onFocus(c.lon, c.lat)} className="block w-full rounded border border-slate-200 p-2 text-left hover:border-slate-300">
              <span className="flex items-center gap-2"><span className="rounded border border-red-400 px-1 text-[10px] text-red-700">{c.kind[0].toUpperCase() + c.kind.slice(1)}</span><b className="text-slate-900">{c.name ?? `Unnamed ${c.kind}`}</b></span>
              {c.cut_from_min != null && <span className="block">cut from {fmtT(c.cut_from_min)}</span>}
              <span className="block">water up to {c.peak_m.toFixed(1)} m at the crossing</span>
            </button>
          ))}
          {cut.length === 0 && <p className="text-slate-500">No crossing reaches 0.3 m in this storm.</p>}
          <p className="text-[10px] leading-snug text-slate-500">{areas.crossings.rule} Source: {areas.crossings.source}.</p>
        </div>
      )}
      {sub === 'lead' && (
        <div className="space-y-1.5">
          <div className="flex gap-1">
            {areas.lead_time.by_lead.map((x) => (
              <button key={x.lead_min} onClick={() => setLead(x.lead_min)} className={`flex-1 rounded border px-1 py-1 ${lead === x.lead_min ? 'border-blue-500 bg-blue-50 text-blue-800' : 'border-slate-300'}`}>{x.lead_min === 0 ? 'No lead' : `${x.lead_min} min`}</button>
            ))}
          </div>
          <p>Of <b>{L.people_at_risk.toLocaleString()}</b> people whose homes reach 50 cm:</p>
          <p>{lead === 0 ? 'With no warning' : `Warned ${lead} minutes before`}: <b>{L.reach_safety[1].toLocaleString()}</b> reach safety ({L.reach_safety[0].toLocaleString()}–{L.reach_safety[2].toLocaleString()}){lead > 0 && <>, <b>{(L.reach_safety[1] - L0.reach_safety[1]).toLocaleString()}</b> more than with no lead ({(L.reach_safety[0] - L0.reach_safety[0]).toLocaleString()}–{(L.reach_safety[2] - L0.reach_safety[2]).toLocaleString()})</>}.</p>
          <p className="text-[10px] leading-snug text-slate-500">{areas.lead_time.note}</p>
        </div>
      )}
    </div>
  );
}

/** Every 30 minutes of the run in one table; click a row to see that moment on the map. */
function DetailsTable({ stats, startH, onSeek }: { stats: StormStats; startH: number; onSeek: (t: number) => void }) {
  const rows = stats.frames.filter((f) => f.t_min % 30 === 0);
  return (
    <div className="overflow-x-auto rounded-lg bg-white p-3 shadow">
      <p className="mb-1 text-[13px] font-semibold text-slate-900">Details, every 30 minutes <span className="text-[11px] font-normal text-slate-500">— click a row to see it on the map</span></p>
      <table className="w-full min-w-[720px] text-[11px]">
        <thead>
          <tr className="border-b border-slate-200 text-left text-slate-500">
            <th className="py-1 font-normal">Time</th><th className="font-normal">Clock</th><th className="text-right font-normal">Rain (mm/h)</th><th className="text-right font-normal">Rain so far (mm)</th>
            <th className="text-right font-normal">Flooded ≥ 15 cm (km²)</th><th className="text-right font-normal">Built-up ≥ 15 cm (km²)</th><th className="text-right font-normal">Deep ≥ 50 cm (km²)</th>
            <th className="text-right font-normal">Deepest (m)</th><th className="text-right font-normal">Unsafe for people, H3+ (km²)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.t_min} onClick={() => onSeek(f.t_min)} className="cursor-pointer border-b border-slate-100 hover:bg-sky-50">
              <td className="py-1">{fmtT(f.t_min)}</td><td>{clock(startH, f.t_min)}</td>
              <td className="text-right">{f.rain_mm_h.toFixed(1)}</td><td className="text-right">{f.rain_so_far_mm.toFixed(0)}</td>
              <td className="text-right">{f.flooded15_km2.toFixed(1)}</td><td className="text-right">{(f.built15_km2 ?? 0).toFixed(1)}</td>
              <td className="text-right">{f.deep50_km2.toFixed(2)}</td><td className="text-right">{f.deepest_m.toFixed(1)}</td>
              <td className="text-right">{(f.h3_km2 + f.h4_km2 + f.h5_km2 + f.h6_km2).toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-[10px] text-slate-500">Model run: {stats.grid.dx_m.toFixed(0)} m grid, mass balance error {stats.mass_balance.error_pct}%, computed in {Math.round(stats.runtime_s / 60)} min. Lahore District only. Uncalibrated.</p>
    </div>
  );
}
