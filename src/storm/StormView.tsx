import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchJson } from '../lib/data';
import StormMap, { type Camera, type MapLabel } from './StormMap';
import Timeline from './Timeline';
import RainSky from './RainSky';
import { DEPTH_STOPS, HAZARD, hazardClass, loadFrame, paint, type Frame, type PaintMode, type StormIndex, type StormStats } from './frames';

/* ---------- helpers ---------- */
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

interface AreaRow { name: string; parent?: string; level: 'severe' | 'warning' | 'watch'; first50_min?: number | null; first15_min?: number | null; people_flooded?: number | null; people_total?: number | null }
interface AreasFile { unit_label: string; source: string; rule: string; areas: AreaRow[] }

type Chip = 'flow' | 'hazard' | 'natural' | 'people' | 'satellite' | 'ground' | 'realistic' | 'lightning';

interface StoryStep { caption: string; camera: Camera; mode?: PaintMode; realistic?: boolean; tab?: 'example' | 'mine' | 'alerts' }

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
  const [tab, setTab] = useState<'example' | 'mine' | 'alerts'>('example');
  const [chips, setChips] = useState<Record<Chip, boolean>>({ flow: true, hazard: false, natural: true, people: false, satellite: false, ground: true, realistic: false, lightning: true });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [caption, setCaption] = useState<string | null>(null);
  const [canvasVersion, setCanvasVersion] = useState(0);
  const toggle = (c: Chip) => setChips((s) => ({ ...s, [c]: !s[c] }));

  /* ---- data ---- */
  useEffect(() => {
    fetchJson<StormIndex>('data/storms/index.json').then(setIndex).catch((e) => setErr(String(e)));
  }, []);
  useEffect(() => {
    setStats(null);
    setAreas(null);
    setTMin(0);
    const s = index?.storms.find((x) => x.id === stormId);
    if (!s?.has_results) return;
    fetchJson<StormStats>(`data/storms/${stormId}/stats.json`).then(setStats).catch((e) => setErr(String(e)));
    fetchJson<AreasFile>(`data/storms/${stormId}/areas.json`).then(setAreas).catch(() => setAreas(null));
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
    const fa = Math.min(last, Math.floor(tMin / step));
    const fb = Math.min(last, fa + 1);
    const w = fb === fa ? 0 : Math.min(1, (tMin - fa * step) / step);
    Promise.all([loadFrame(stats.storm.id, fa), loadFrame(stats.storm.id, fb)]).then(([a, b]) => {
      if (cancelled) return;
      pair.current = { a, b, w };
      drawNow(performance.now() / 1000);
      // look ahead so playback does not stall
      for (let k = 2; k <= 4; k++) if (fa + k <= last) void loadFrame(stats.storm.id, fa + k).catch(() => {});
    }).catch((e) => setErr(String(e)));
    return () => { cancelled = true; };
  }, [tMin, stats, canvas, drawNow]);

  // flowing-water shimmer keeps moving even when paused
  useEffect(() => {
    if (!chips.flow || mode !== 'depth' || !stats) return;
    let raf = 0, lastPaint = 0;
    const tick = (now: number) => {
      if (now - lastPaint > 90) { lastPaint = now; drawNow(now / 1000); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [chips.flow, mode, stats, drawNow]);

  /* ---- click: depth, speed and hazard at a point ---- */
  const onProbe = useCallback((ll: [number, number]) => {
    const pr = pair.current;
    if (!stats || !pr) return null;
    const { z, nx, ny } = stats.grid;
    const [x0, y0] = [lonToPx(stats.grid.coordinates[0][0], z), latToPx(stats.grid.coordinates[0][1], z)];
    const i = Math.floor(lonToPx(ll[0], z) - x0), j = Math.floor(latToPx(ll[1], z) - y0);
    if (i < 0 || j < 0 || i >= nx || j >= ny) return '<b>Outside the model area</b>';
    const k = j * nx + i;
    const cm = pr.a.depthCm[k] + (pr.b.depthCm[k] - pr.a.depthCm[k]) * pr.w;
    const v = (pr.a.speed[k] + (pr.b.speed[k] - pr.a.speed[k]) * pr.w) / 50;
    if (cm < 1) return `<b>Dry</b> at ${fmtT(tMin)}<br><span style="color:#64748b">less than 1 cm of water</span>`;
    const hc = hazardClass(cm / 100, v);
    const hz = HAZARD[hc - 1];
    return `<b>${(cm / 100).toFixed(2)} m deep</b>, moving ${v.toFixed(2)} m/s<br>at ${fmtT(tMin)} (${clock(startH, tMin)})<br><span style="display:inline-block;width:9px;height:9px;background:${hz.color};margin-right:4px"></span>${hz.label}: ${hz.who}<br><span style="color:#64748b;font-size:11px">Model cell ${stats.grid.dx_m.toFixed(0)} m — uncalibrated</span>`;
  }, [stats, tMin, startH]);

  /* ---- labels ---- */
  const labels = useMemo<MapLabel[]>(() => {
    if (!fNow || fNow.deepest_m < 0.05) return [];
    return [{ id: 'deepest', lngLat: [fNow.deepest_lon, fNow.deepest_lat], text: `Deepest: ${fNow.deepest_m.toFixed(1)} m`, tone: 'red' }];
  }, [fNow]);

  /* ---- guided tour ---- */
  const story = useMemo<StoryStep[]>(() => {
    if (!storm) return [];
    const peak = stats?.frames.reduce((b, f) => (f.deepest_m > b.deepest_m ? f : b), stats.frames[0]);
    const focus: [number, number] = peak && peak.deepest_m > 0 ? [peak.deepest_lon, peak.deepest_lat] : [74.33, 31.52];
    const severe = areas?.areas.filter((a) => a.level === 'severe').length;
    const warn = areas?.areas.filter((a) => a.level === 'warning').length;
    return [
      { caption: `A ${rpLabel(storm.rp) ? rpLabel(storm.rp).replace('1 in', '1-in-').replace(' years', '-year') + ', ' : ''}${storm.duration_h}-hour storm over the whole of Lahore District: rain, soil, land cover and terrain, simulated as the storm passes.`, camera: { center: [74.33, 31.46], zoom: 10.1, pitch: 35, bearing: -10 }, mode: 'depth' },
      { caption: 'Closer: the ground in 3D from GEM-15 terrain, and the water running across it to the low ground.', camera: { center: focus, zoom: 13.4, pitch: 62, bearing: 25 }, realistic: true, mode: 'depth' },
      { caption: 'The same water by who it is dangerous for: depth and speed together (Australian Rainfall and Runoff 2019 hazard classes).', camera: { center: focus, zoom: 14.2, pitch: 55, bearing: -20 }, mode: 'hazard', realistic: true },
      { caption: areas ? `Which areas to warn first: ${severe} reach severe and ${warn} warning level in this storm.` : 'Which areas to warn first: the area list for this storm is not built yet.', camera: { center: [74.33, 31.46], zoom: 10.2, pitch: 0, bearing: 0 }, mode: 'depth', realistic: false, tab: 'alerts' },
    ];
  }, [storm, stats, areas]);
  const [step, setStep] = useState(-1);
  useEffect(() => {
    if (step < 0 || step >= story.length) { setCaption(null); return; }
    const s = story[step];
    setCaption(s.caption);
    setCamera({ ...s.camera });
    setChips((c) => ({ ...c, hazard: s.mode === 'hazard', realistic: s.realistic ?? c.realistic }));
    if (s.tab) setTab(s.tab);
    const id = setTimeout(() => setStep((x) => (x + 1 < story.length ? x + 1 : -1)), 9000);
    return () => clearTimeout(id);
  }, [step, story]);
  const startTour = () => {
    setTMin(Math.min(total, (storm?.duration_h ?? 3) * 60 * 0.55));
    setPlaying(true);
    setStep(0);
  };

  /* realistic = 3D ground, tilted view */
  useEffect(() => {
    if (chips.realistic && step < 0) setCamera((c) => ({ center: c?.center ?? [74.33, 31.5], zoom: Math.max(12, c?.zoom ?? 12), pitch: 60, bearing: 20 }));
  }, [chips.realistic, step]);

  const examples = index?.storms.filter((s) => s.group === 'example') ?? [];
  const project = index?.storms.filter((s) => s.group === 'project') ?? [];

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-200 text-slate-800">
      <StormMap
        canvas={canvas}
        coordinates={stats?.grid.coordinates ?? null}
        canvasVersion={canvasVersion}
        satellite={chips.satellite}
        terrain3d={chips.realistic}
        ground={chips.ground}
        buildings={chips.realistic}
        naturalWater={chips.natural}
        camera={camera}
        labels={labels}
        onProbe={onProbe}
      />
      <RainSky rateMmH={playing || tMin > 0 ? rainNow : 0} lightning={chips.lightning} />

      {/* ---------- caption ---------- */}
      {caption && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-20 w-[min(560px,60vw)] -translate-x-1/2 rounded-lg bg-slate-950/90 px-5 py-3 text-center text-[15px] leading-snug text-white shadow-lg">
          {caption}
        </div>
      )}

      {/* ---------- left panel ---------- */}
      <aside className="absolute left-3 top-3 z-10 w-[290px] max-h-[calc(100vh-230px)] overflow-y-auto rounded-lg bg-white/95 p-3 shadow-lg backdrop-blur">
        <div className="flex items-center justify-between">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Lahore District</p>
          <Link to="/map" className="text-[11px] text-brand-700 underline">All atlas pages</Link>
        </div>
        <h1 className="text-[17px] font-semibold leading-tight text-slate-900">Flood depth and warnings</h1>
        <div role="tablist" className="mt-2 flex gap-3 border-b border-slate-200 text-[12px]">
          {([['example', 'Example storms'], ['mine', 'My simulations'], ['alerts', 'Alerts']] as const).map(([k, l]) => (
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
            <Link to="/map" className="mt-1 inline-block rounded-full border border-slate-300 px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-50">What if… (draw your own rain area)</Link>
          </div>
        )}

        {tab === 'mine' && (
          <div className="mt-2 space-y-1.5">
            <p className="text-[11px] text-slate-500">Project scenarios (the storms set for this study; S1 is also run in HEC-RAS).</p>
            {project.map((s) => (
              <StormCard key={s.id} s={s} active={s.id === stormId} onClick={() => { setStormId(s.id); setPlaying(false); setStep(-1); }} />
            ))}
            <p className="pt-1 text-[11px] text-slate-500">
              Your own storms: draw an area and a rain amount in the <Link to="/map" className="underline">rain test</Link>, or save scenarios in the <Link to="/scenarios" className="underline">Scenario Lab</Link>.
            </p>
          </div>
        )}

        {tab === 'alerts' && <AlertsTab areas={areas} />}
      </aside>

      {/* ---------- right panel ---------- */}
      <aside className="absolute right-3 top-3 z-10 w-[178px] rounded-lg bg-white/95 p-3 text-[11px] shadow-lg">
        <p className="text-[15px] font-semibold text-slate-900">{fmtT(tMin)} <span className="text-[11px] font-normal text-slate-500">{clock(startH, tMin)}</span></p>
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
              <p className="mb-1 text-slate-500">Water depth</p>
              <div className="flex h-2.5 overflow-hidden rounded">{DEPTH_STOPS.map((s) => <span key={s.m} className="flex-1" style={{ background: s.color }} />)}</div>
              <div className="mt-0.5 flex justify-between text-[9px] text-slate-500">{DEPTH_STOPS.map((s) => <span key={s.m}>{s.label}</span>)}</div>
            </div>
          )}
        </div>
      </aside>

      {/* ---------- bottom: controls + timeline ---------- */}
      <section className="absolute inset-x-3 bottom-3 z-10 rounded-lg bg-white/95 px-3 pb-1 pt-2 shadow-lg">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button aria-label={playing ? 'Pause' : 'Play'} onClick={() => { if (tMin >= total) setTMin(0); setPlaying((p) => !p); }} className="flex h-7 w-7 items-center justify-center rounded-full bg-blue-600 text-white shadow disabled:opacity-40" disabled={!stats}>
            {playing ? '❚❚' : '▶'}
          </button>
          {[5, 10, 20].map((s) => (
            <ChipBtn key={s} on={speed === s} onClick={() => setSpeed(s)}>{s} min/s</ChipBtn>
          ))}
          <span className="mx-1 h-4 w-px bg-slate-200" />
          <ChipBtn on={chips.flow} onClick={() => toggle('flow')}>Flow</ChipBtn>
          <ChipBtn on={false} disabled title="Ravi river inflow is not in these rain-only runs (next model step)">River overflow</ChipBtn>
          <ChipBtn on={chips.hazard} onClick={() => toggle('hazard')}>Hazard</ChipBtn>
          <ChipBtn on={chips.natural} onClick={() => toggle('natural')}>Natural water</ChipBtn>
          <ChipBtn on={chips.people} onClick={() => toggle('people')} title="Illustrative people and vehicles on flooded roads (not real positions)">People &amp; vehicles</ChipBtn>
          <ChipBtn on={chips.satellite} onClick={() => toggle('satellite')}>Satellite</ChipBtn>
          <label className="flex items-center gap-1 rounded-full border border-slate-300 px-2 py-0.5">
            Starts
            <select value={startH} onChange={(e) => setStartH(Number(e.target.value))} className="bg-transparent text-[11px] outline-none">
              {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
            </select>
          </label>
          <ChipBtn on={chips.ground} onClick={() => toggle('ground')}>Ground</ChipBtn>
          <ChipBtn on={chips.realistic} onClick={() => toggle('realistic')}>Realistic</ChipBtn>
          <ChipBtn on={chips.lightning} onClick={() => toggle('lightning')}>Lightning</ChipBtn>
          <span className="ml-auto" />
          <button onClick={startTour} disabled={!stats} className="rounded-full bg-slate-900 px-3 py-1 text-[11px] font-medium text-white disabled:opacity-40">▶ Guided tour</button>
        </div>
        {storm && stats ? (
          <Timeline storm={storm} frames={stats.frames} tMin={tMin} onSeek={(t) => { setTMin(t); }} />
        ) : (
          <p className="py-6 text-center text-sm text-slate-500">{storm && !storm.has_results ? 'This storm has not been simulated yet — Data not available.' : 'Loading…'}</p>
        )}
        <p className="truncate pb-0.5 text-[9px] text-slate-400">
          Uncalibrated design storms on a {stats ? stats.grid.dx_m.toFixed(0) : '33'} m grid over GEM-15 terrain (Google, CC-BY 4.0); land cover ESA WorldCover 2021 (CC-BY 4.0); boundary: Lahore District. Not a forecast or warning service.
          {stats && ` Mass balance error ${stats.mass_balance.error_pct}%.`}
        </p>
      </section>
    </div>
  );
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

function AlertsTab({ areas }: { areas: AreasFile | null }) {
  if (!areas) return <p className="mt-3 text-[12px] text-slate-500">Data not available: the list of areas to warn is built from official boundaries and population data, which are being prepared for this storm.</p>;
  const order = { severe: 0, warning: 1, watch: 2 } as const;
  const rows = [...areas.areas].sort((a, b) => order[a.level] - order[b.level] || (a.first50_min ?? 1e9) - (b.first50_min ?? 1e9));
  return (
    <div className="mt-2 space-y-1.5 text-[11px]">
      {rows.slice(0, 40).map((a) => (
        <div key={a.name + a.parent} className="rounded border border-slate-200 p-2">
          <p className="flex items-center gap-2"><span className={`rounded border px-1 text-[10px] ${a.level === 'severe' ? 'border-red-400 text-red-700' : a.level === 'warning' ? 'border-amber-400 text-amber-700' : 'border-slate-300 text-slate-600'}`}>{a.level[0].toUpperCase() + a.level.slice(1)}</span><b className="text-slate-900">{a.name}</b></p>
          {a.parent && <p className="text-slate-500">{a.parent}</p>}
          {a.first50_min != null && <p>over 50 cm by {fmtT(a.first50_min)}</p>}
          {a.people_flooded != null && a.people_total != null && <p>≈ {a.people_flooded.toLocaleString()} of {a.people_total.toLocaleString()} people live where it floods</p>}
        </div>
      ))}
      <p className="text-[10px] leading-snug text-slate-500">{areas.rule} Units: {areas.unit_label}. Source: {areas.source}.</p>
    </div>
  );
}
