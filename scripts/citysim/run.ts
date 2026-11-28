/**
 * City-wide storm simulation for the "Storm view" page.
 *
 *   npx tsx scripts/citysim/run.ts <stormId|all> [zoom=12]
 *
 * Runs the same local-inertial solver the browser rain test uses, over the whole
 * Lahore model area (district + 3 km), on GEM-15 terrain resampled to the
 * Web-Mercator pixels of one tile zoom (z12 ≈ 33 m at Lahore). Inputs:
 *   - terrain:    public/data/terrain/<z>/x/y.png (GEM-15, tilt-corrected)
 *   - land cover: scripts/citysim/cache/landcover_z<z>.bin (ESA WorldCover 2021,
 *                 majority class per cell) → curve number and Manning's n from
 *                 public/data/real/runoff.json. Missing file → run refuses.
 *   - channels:   scripts/citysim/cache/channel_z<z>.bin (1 on OSM river/canal/drain
 *                 cells, ESA water) — only used for "out of bank" statistics.
 * Writes public/data/storms/<id>/: frames every 5 minutes as PNG (R,G = depth in
 * cm, 16 bit; B = speed in 2 cm/s steps; A = 255 where wet ≥ 1 cm), max depth,
 * max hazard class, first time over 15/50 cm, and stats.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { LocalInertial } from '../../src/sim/localInertial';
import { STORMS } from './storms.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const TILE = 256;
const worldPx = (z: number) => TILE * 2 ** z;
const lonToPx = (lon: number, z: number) => ((lon + 180) / 360) * worldPx(z);
const latToPx = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * worldPx(z);
};
const pxToLon = (x: number, z: number) => (x / worldPx(z)) * 360 - 180;
const pxToLat = (y: number, z: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldPx(z)))) * 180) / Math.PI;

export interface Grid {
  z: number; px0: number; py0: number; nx: number; ny: number; dx: number;
  coordinates: [number, number][];
}

export function modelGrid(z: number): { g: Grid; mask: Uint8Array } {
  const gj = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/boundary/lahore_model_3km.geojson'), 'utf8'));
  const geom = gj.features[0].geometry;
  const rings: [number, number][][] = geom.type === 'Polygon' ? [geom.coordinates[0]] : geom.coordinates.map((p: number[][][]) => p[0]);
  const all = rings.flat();
  const px0 = Math.floor(Math.min(...all.map((c) => lonToPx(c[0], z))));
  const px1 = Math.ceil(Math.max(...all.map((c) => lonToPx(c[0], z))));
  const py0 = Math.floor(Math.min(...all.map((c) => latToPx(c[1], z))));
  const py1 = Math.ceil(Math.max(...all.map((c) => latToPx(c[1], z))));
  const nx = px1 - px0, ny = py1 - py0;
  const mask = new Uint8Array(nx * ny);
  for (const ring of rings) {
    const pr = ring.map(([lo, la]) => [lonToPx(lo, z) - px0, latToPx(la, z) - py0]);
    for (let j = 0; j < ny; j++) {
      const y = j + 0.5;
      const xs: number[] = [];
      for (let a = 0, b = pr.length - 1; a < pr.length; b = a++) {
        const [xa, ya] = pr[a], [xb, yb] = pr[b];
        if ((ya > y) !== (yb > y)) xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let i = Math.max(0, Math.ceil(xs[k] - 0.5)); i <= Math.min(nx - 1, Math.floor(xs[k + 1] - 0.5)); i++) mask[j * nx + i] = 1;
    }
  }
  const latc = pxToLat(py0 + ny / 2, z);
  const dx = (40075016.686 * Math.cos((latc * Math.PI) / 180)) / worldPx(z);
  return {
    g: {
      z, px0, py0, nx, ny, dx,
      coordinates: [
        [pxToLon(px0, z), pxToLat(py0, z)], [pxToLon(px1, z), pxToLat(py0, z)],
        [pxToLon(px1, z), pxToLat(py1, z)], [pxToLon(px0, z), pxToLat(py1, z)],
      ],
    },
    mask,
  };
}

export function loadTerrain(g: Grid): Float32Array {
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/terrain/terrain.json'), 'utf8'));
  const zf = new Float32Array(g.nx * g.ny).fill(NaN);
  for (let tx = Math.floor(g.px0 / TILE); tx <= Math.floor((g.px0 + g.nx - 1) / TILE); tx++) {
    for (let ty = Math.floor(g.py0 / TILE); ty <= Math.floor((g.py0 + g.ny - 1) / TILE); ty++) {
      const f = path.join(ROOT, `public/data/terrain/${g.z}/${tx}/${ty}.png`);
      if (!fs.existsSync(f)) continue;
      const p = PNG.sync.read(fs.readFileSync(f)).data;
      for (let gy = 0; gy < TILE; gy++) {
        const j = ty * TILE + gy - g.py0;
        if (j < 0 || j >= g.ny) continue;
        for (let gx = 0; gx < TILE; gx++) {
          const i = tx * TILE + gx - g.px0;
          if (i < 0 || i >= g.nx) continue;
          const o = (gy * TILE + gx) * 4;
          if (p[o + 3] === 0) continue;
          zf[j * g.nx + i] = p[o] * 256 + p[o + 1] + p[o + 2] / 256 - 32768 + meta.datum_offset_m;
        }
      }
    }
  }
  return zf;
}

/** ARR 2019 (Book 6, Ch 7) combined hazard class 1..6 from depth (m) and speed (m/s) */
export function hazardClass(d: number, v: number): number {
  if (d < 0.01) return 0;
  const dv = d * v;
  if (dv <= 0.3 && v <= 2 && d <= 0.3) return 1;
  if (dv <= 0.6 && v <= 2 && d <= 0.5) return 2;
  if (dv <= 0.6 && v <= 2 && d <= 1.2) return 3;
  if (dv <= 1.0 && v <= 2 && d <= 2.0) return 4;
  if (dv <= 4.0 && v <= 4 && d <= 4.0) return 5;
  return 6;
}

function writePng(file: string, w: number, h: number, fill: (o: number, k: number, d: Buffer) => void) {
  const png = new PNG({ width: w, height: h, colorType: 6 });
  for (let k = 0; k < w * h; k++) fill(k * 4, k, png.data);
  fs.writeFileSync(file, PNG.sync.write(png, { deflateLevel: 9 }));
}

function main() {
  const which = process.argv[2] ?? 'd10_3h';
  const z = Number(process.argv[3] ?? 12);
  const { g, mask } = modelGrid(z);
  const N = g.nx * g.ny;
  const zt = loadTerrain(g);
  for (let k = 0; k < N; k++) if (!mask[k]) zt[k] = NaN; // outside the model area is a wall

  const lcFile = path.join(ROOT, `scripts/citysim/cache/landcover_z${z}.bin`);
  if (!fs.existsSync(lcFile)) throw new Error(`missing ${lcFile} — run scripts/citysim/prepare_inputs.py first`);
  const lc = new Uint8Array(fs.readFileSync(lcFile));
  const chFile = path.join(ROOT, `scripts/citysim/cache/channel_z${z}.bin`);
  const channel = fs.existsSync(chFile) ? new Uint8Array(fs.readFileSync(chFile)) : new Uint8Array(N);
  const runoff = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/data/real/runoff.json'), 'utf8'));
  const byCode = new Map<number, { cn: number; n: number }>();
  for (const c of runoff.land_cover.classes) byCode.set(c.code, { cn: c.cn_c, n: c.manning_n });
  const cnGrid = new Uint8Array(N);
  const manningGrid = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const c = byCode.get(lc[k]) ?? byCode.get(40)!;
    cnGrid[k] = lc[k] === 80 ? 0 : c.cn; // open water: all rain becomes runoff
    manningGrid[k] = lc[k] === 80 ? 0.035 : c.n;
  }

  const list = which === 'all' ? STORMS : STORMS.filter((s) => s.id === which);
  if (!list.length) throw new Error(`unknown storm ${which}`);
  const cellKm2 = (g.dx * g.dx) / 1e6;
  for (const storm of list) {
    const t0 = Date.now();
    const out = path.join(ROOT, `public/data/storms/${storm.id}`);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const sim = new LocalInertial({
      nx: g.nx, ny: g.ny, dx: g.dx, z: zt, rainMask: mask,
      rainMm: storm.total_mm, rainSeconds: storm.duration_h * 3600,
      hyetoMm: storm.hyeto, hyetoIntervalSec: storm.block_min * 60,
      cn: null, cnGrid, manning: 0.05, manningGrid,
      totalSeconds: storm.sim_hours * 3600, maxDt: 10,
    });
    const frameSec = 300;
    const nFrames = (storm.sim_hours * 3600) / frameSec + 1;
    const maxD = new Float32Array(N);
    const maxHaz = new Uint8Array(N);
    const first15 = new Uint16Array(N).fill(65535);
    const first50 = new Uint16Array(N).fill(65535);
    const frames: Record<string, number>[] = [];
    for (let f = 0; f < nFrames; f++) {
      sim.runTo(f * frameSec);
      const h = sim.h;
      let a15 = 0, a50 = 0, ob15 = 0, deep = 0, deepK = -1, vol = 0;
      const haz = [0, 0, 0, 0, 0, 0, 0];
      writePng(path.join(out, `f${String(f).padStart(3, '0')}.png`), g.nx, g.ny, (o, k, d) => {
        const hk = h[k];
        if (hk < 0.01 || !mask[k]) { d[o] = d[o + 1] = d[o + 2] = d[o + 3] = 0; return; }
        const [u, w] = sim.velocity(k);
        const sp = Math.hypot(u, w);
        const cm = Math.min(65535, Math.round(hk * 100));
        d[o] = cm >> 8; d[o + 1] = cm & 255; d[o + 2] = Math.min(255, Math.round(sp * 50)); d[o + 3] = 255;
        vol += hk;
        if (hk > maxD[k]) maxD[k] = hk;
        const hc = hazardClass(hk, sp);
        haz[hc]++;
        if (hc > maxHaz[k]) maxHaz[k] = hc;
        if (hk >= 0.15) { a15++; if (!channel[k]) ob15++; if (first15[k] === 65535) first15[k] = f * 5; }
        if (hk >= 0.5) { a50++; if (first50[k] === 65535) first50[k] = f * 5; }
        if (hk > deep && !channel[k]) { deep = hk; deepK = k; }
      });
      const tMin = f * 5;
      frames.push({
        t_min: tMin,
        rain_mm_h: Math.round(sim.rainRateMmH(f * frameSec) * 10) / 10,
        rain_so_far_mm: Math.round(sim.cumRainMm(f * frameSec) * 10) / 10,
        flooded15_km2: Math.round(a15 * cellKm2 * 100) / 100,
        deep50_km2: Math.round(a50 * cellKm2 * 100) / 100,
        out_of_bank15_km2: Math.round(ob15 * cellKm2 * 100) / 100,
        deepest_m: Math.round(deep * 100) / 100,
        deepest_lon: deepK >= 0 ? Math.round(pxToLon(g.px0 + (deepK % g.nx) + 0.5, z) * 1e5) / 1e5 : 0,
        deepest_lat: deepK >= 0 ? Math.round(pxToLat(g.py0 + Math.floor(deepK / g.nx) + 0.5, z) * 1e5) / 1e5 : 0,
        stored_m3: Math.round(vol * g.dx * g.dx),
        ...Object.fromEntries(haz.slice(1).map((c, i) => [`h${i + 1}_km2`, Math.round(c * cellKm2 * 100) / 100])),
      });
      process.stdout.write(`\r${storm.id} frame ${f + 1}/${nFrames}  t=${tMin} min  flooded≥15cm ${frames[f].flooded15_km2} km²   `);
    }
    writePng(path.join(out, 'max.png'), g.nx, g.ny, (o, k, d) => {
      const cm = Math.min(65535, Math.round(maxD[k] * 100));
      d[o] = cm >> 8; d[o + 1] = cm & 255; d[o + 2] = maxHaz[k]; d[o + 3] = maxD[k] >= 0.01 ? 255 : 0;
    });
    // time (minutes) water first reaches 15 cm / 50 cm, for the "areas to warn" step
    fs.writeFileSync(path.join(out, 'first15.bin'), Buffer.from(first15.buffer));
    fs.writeFileSync(path.join(out, 'first50.bin'), Buffer.from(first50.buffer));
    const st = sim.stats();
    fs.writeFileSync(
      path.join(out, 'stats.json'),
      JSON.stringify({
        storm: { ...storm },
        grid: { z, nx: g.nx, ny: g.ny, dx_m: Math.round(g.dx * 100) / 100, coordinates: g.coordinates },
        frame_minutes: 5,
        mass_balance: {
          rain_m3: Math.round(st.rainVolume), runoff_m3: Math.round(st.effectiveRainVolume),
          stored_m3: Math.round(st.storedVolume), outflow_m3: Math.round(st.outflowVolume),
          error_pct: Math.round(((st.effectiveRainVolume - st.storedVolume - st.outflowVolume) / Math.max(1, st.effectiveRainVolume)) * 1e6) / 1e4,
        },
        runtime_s: Math.round((Date.now() - t0) / 1000),
        frames,
      }),
    );
    console.log(`\n${storm.id} done in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
}

if (process.argv[1]?.endsWith('run.ts')) main();
