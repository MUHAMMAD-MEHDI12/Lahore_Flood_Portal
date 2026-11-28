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

/** 1 for grid cells whose centre is inside the polygon(s) of a GeoJSON file */
export function rasterizeFile(file: string, g: Grid): Uint8Array {
  const gj = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const out = new Uint8Array(g.nx * g.ny);
  for (const f of gj.features) {
    const geom = f.geometry;
    const polys: number[][][][] = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (const poly of polys) {
      const rings = poly.map((r) => r.map(([lo, la]) => [lonToPx(lo, g.z) - g.px0, latToPx(la, g.z) - g.py0]));
      for (let j = 0; j < g.ny; j++) {
        const y = j + 0.5;
        const xs: number[] = [];
        for (const pr of rings)
          for (let a = 0, b = pr.length - 1; a < pr.length; b = a++) {
            const [xa, ya] = pr[a], [xb, yb] = pr[b];
            if ((ya > y) !== (yb > y)) xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
          }
        xs.sort((p, q) => p - q);
        for (let k = 0; k + 1 < xs.length; k += 2)
          for (let i = Math.max(0, Math.ceil(xs[k] - 0.5)); i <= Math.min(g.nx - 1, Math.floor(xs[k + 1] - 0.5)); i++) out[j * g.nx + i] = 1;
      }
    }
  }
  return out;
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

/** depth → 8-bit code: 1 cm steps to 2 m, then 10 cm steps to 7.5 m. 0 = dry (< 1 cm). */
export function depthCode(m: number): number {
  const cm = Math.round(m * 100);
  if (cm < 1) return 0;
  if (cm <= 200) return cm;
  return Math.min(255, 200 + Math.round((cm - 200) / 10));
}

function writeRaw(file: string, w: number, h: number, rgba: Buffer) {
  const png = new PNG({ width: w, height: h, colorType: 6 });
  rgba.copy(png.data);
  fs.writeFileSync(file, PNG.sync.write(png, { deflateLevel: 9, colorType: 2, inputHasAlpha: true }));
}

function writePng(file: string, w: number, h: number, fill: (o: number, k: number, d: Buffer) => void) {
  const png = new PNG({ width: w, height: h, colorType: 6 });
  for (let k = 0; k < w * h; k++) fill(k * 4, k, png.data);
  // RGB, no alpha: the browser never premultiplies, so the codes decode exactly
  fs.writeFileSync(file, PNG.sync.write(png, { deflateLevel: 9, colorType: 2, inputHasAlpha: true }));
}


/* ------------------------------------------------------------ areas to warn */
interface Units {
  loc: Uint16Array;
  tehsil: Uint8Array;
  pop: Float32Array;
  meta: {
    tehsils: string[];
    localities: { name: string; name_local: string; place: string; lon: number; lat: number; tehsil: string | null; cells: number }[];
    crossings: { kind: string; name: string | null; osm: string; lon: number; lat: number; cells: number[] }[];
    sources: Record<string, string>;
  };
}
let UNITS: Units;
function loadUnits(z: number, N: number): Units {
  const c = (f: string) => path.join(ROOT, `scripts/citysim/cache/${f}_z${z}`);
  const buf = (f: string) => fs.readFileSync(c(f) + '.bin');
  const lb = buf('locality');
  const pb = buf('pop');
  const u: Units = {
    loc: new Uint16Array(lb.buffer, lb.byteOffset, lb.byteLength / 2),
    tehsil: new Uint8Array(buf('tehsil')),
    pop: new Float32Array(pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.byteLength)),
    meta: JSON.parse(fs.readFileSync(c('units') + '.json', 'utf8')),
  };
  if (u.loc.length !== N || u.tehsil.length !== N || u.pop.length !== N) throw new Error('unit grids do not match the model grid');
  return u;
}

/** Euclidean-ish distance (m) from every cell to the nearest cell where safe[k] (3-4 chamfer). */
function distanceTo(safe: Uint8Array, nx: number, ny: number, dx: number): Float32Array {
  const INF = 1e12;
  const d = new Float32Array(nx * ny);
  for (let k = 0; k < d.length; k++) d[k] = safe[k] ? 0 : INF;
  const a = dx, b = dx * Math.SQRT2;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + a);
      if (j > 0) {
        v = Math.min(v, d[k - nx] + a);
        if (i > 0) v = Math.min(v, d[k - nx - 1] + b);
        if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + b);
      }
      d[k] = v;
    }
  for (let j = ny - 1; j >= 0; j--)
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      let v = d[k];
      if (i < nx - 1) v = Math.min(v, d[k + 1] + a);
      if (j < ny - 1) {
        v = Math.min(v, d[k + nx] + a);
        if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + b);
        if (i > 0) v = Math.min(v, d[k + nx - 1] + b);
      }
      d[k] = v;
    }
  return d;
}

// Assumed response (stated on the page): share of people who act on a warning,
// the delay before they leave (uniform), and walking speed through shallow water.
const RESPONSE = { heed: [0.3, 0.5, 0.7], delay_min: [5, 40], walk_m_s: 1.0 };
const LEADS = [0, 15, 30, 60];

function writeAreas(
  out: string, z: number, g: Grid, mask: Uint8Array, lc: Uint8Array, maxD: Float32Array,
  first15: Uint16Array, first50: Uint16Array, nFrames: number,
  perFrame: { b15: Map<number, number>; b50: Map<number, number> }[],
) {
  const N = g.nx * g.ny;
  const cellHa = (g.dx * g.dx) / 1e4;
  const L = UNITS.meta.localities;
  const built = new Map<number, number>();
  const popTot = new Map<number, number>();
  const popWet = new Map<number, number>();
  const pop50 = new Map<number, number>();
  for (let k = 0; k < N; k++) {
    const u = UNITS.loc[k];
    if (u === 65535 || !mask[k]) continue;
    if (lc[k] === 50) built.set(u, (built.get(u) ?? 0) + 1);
    const p = UNITS.pop[k];
    popTot.set(u, (popTot.get(u) ?? 0) + p);
    if (maxD[k] >= 0.15) popWet.set(u, (popWet.get(u) ?? 0) + p);
    if (maxD[k] >= 0.5) pop50.set(u, (pop50.get(u) ?? 0) + p);
  }
  // levels: share of the locality's built-up ground under water, and at least 1 ha of it
  const areas: Record<string, unknown>[] = [];
  for (const [u, B] of built) {
    if (B < 10) continue;
    let level: 'severe' | 'warning' | 'watch' | null = null;
    let tSevere: number | null = null, tWarn: number | null = null, tWatch: number | null = null;
    for (let f = 0; f < nFrames; f++) {
      const s15 = perFrame[f].b15.get(u) ?? 0, s50 = perFrame[f].b50.get(u) ?? 0;
      if (tSevere === null && s50 / B >= 0.015 && s50 * cellHa >= 1) tSevere = f * 5;
      if (tWarn === null && s15 / B >= 0.015 && s15 * cellHa >= 1) tWarn = f * 5;
      if (tWatch === null && s15 / B >= 0.01 && s15 * cellHa >= 1) tWatch = f * 5;
    }
    if (tSevere !== null) level = 'severe';
    else if (tWarn !== null) level = 'warning';
    else if (tWatch !== null) level = 'watch';
    if (!level) continue;
    const loc = L[u];
    areas.push({
      name: loc.name, name_local: loc.name_local, parent: loc.tehsil, lon: loc.lon, lat: loc.lat, level,
      first50_min: tSevere, first15_min: tWarn ?? tWatch,
      people_flooded: Math.round((popWet.get(u) ?? 0) / 10) * 10,
      people_deep: Math.round((pop50.get(u) ?? 0) / 10) * 10,
      people_total: Math.round((popTot.get(u) ?? 0) / 10) * 10,
    });
  }

  // tehsil summary
  const teh = UNITS.meta.tehsils.map((name) => ({ name, people_total: 0, people_flooded: 0, people_deep: 0, flooded15_km2: 0 }));
  for (let k = 0; k < N; k++) {
    const t = UNITS.tehsil[k];
    if (!t || !mask[k]) continue;
    const T = teh[t - 1];
    T.people_total += UNITS.pop[k];
    if (maxD[k] >= 0.15) { T.people_flooded += UNITS.pop[k]; T.flooded15_km2 += (g.dx * g.dx) / 1e6; }
    if (maxD[k] >= 0.5) T.people_deep += UNITS.pop[k];
  }
  // a tehsil polygon that only grazes the district edge (boundary mismatch) is left out
  const tehsils = teh.filter((t) => t.people_total >= 50000).map((t) => ({
    name: t.name, people_total: Math.round(t.people_total / 100) * 100, people_flooded: Math.round(t.people_flooded / 10) * 10,
    people_deep: Math.round(t.people_deep / 10) * 10, flooded15_km2: Math.round(t.flooded15_km2 * 100) / 100,
  }));

  // warning lead time: people in cells that reach 50 cm, who must walk to ground that never reaches 15 cm
  const safe = new Uint8Array(N);
  for (let k = 0; k < N; k++) safe[k] = maxD[k] < 0.15 ? 1 : 0;
  const dist = distanceTo(safe, g.nx, g.ny, g.dx);
  const lead = LEADS.map((Lm) => {
    const got = RESPONSE.heed.map(() => 0);
    let atRisk = 0;
    for (let k = 0; k < N; k++) {
      if (!mask[k] || first50[k] === 65535 || UNITS.pop[k] <= 0) continue;
      const p = UNITS.pop[k];
      atRisk += p;
      const t15 = first15[k] === 65535 ? first50[k] : first15[k];
      const avail = Lm + Math.max(0, first50[k] - t15); // minutes from warning (or first water) to 50 cm
      const walk = dist[k] / RESPONSE.walk_m_s / 60;
      const [d0, d1] = RESPONSE.delay_min;
      const pOnTime = Math.max(0, Math.min(1, (avail - walk - d0) / (d1 - d0)));
      RESPONSE.heed.forEach((h, i) => (got[i] += p * h * pOnTime));
    }
    return { lead_min: Lm, people_at_risk: Math.round(atRisk / 10) * 10, reach_safety: got.map((v) => Math.round(v)) };
  });

  // crossings
  const crossings = UNITS.meta.crossings
    .filter((c) => c.kind !== 'road bridge')
    .map((c) => {
      let peak = 0, tCut: number | null = null;
      for (const k of c.cells) {
        if (maxD[k] > peak) peak = maxD[k];
        if (maxD[k] >= 0.3 && first50[k] !== 65535) tCut = tCut === null ? first50[k] : Math.min(tCut, first50[k]);
      }
      return { kind: c.kind, name: c.name, osm: c.osm, lon: c.lon, lat: c.lat, peak_m: Math.round(peak * 100) / 100, cut: peak >= 0.3, cut_from_min: tCut };
    });

  fs.writeFileSync(path.join(out, 'areas.json'), JSON.stringify({
    unit_label: 'locality (the area nearest each OpenStreetMap place name; not an official boundary), within OpenStreetMap tehsils',
    source: `${UNITS.meta.sources.localities}; ${UNITS.meta.sources.population}; tehsils: ${UNITS.meta.sources.tehsils}`,
    rule: 'Levels: share of the locality\'s built-up ground (ESA WorldCover) under water — severe: 1.5% at 50 cm or more; warning: 1.5% at 15 cm; watch: 1% at 15 cm; each needs at least 1 hectare. Times are the first 5-minute frame at that level. People: WorldPop 2020 count in cells that reach 15 cm.',
    areas, tehsils,
    lead_time: { response: RESPONSE, note: 'Ranges are three assumed settings (30%, 50%, 70% of people act on the warning), leaving after a delay spread evenly over 5-40 minutes, walking at 1 m/s to the nearest ground that stays under 15 cm, before water reaches 50 cm. How people in Lahore actually respond is not measured here.', by_lead: lead },
    crossings: { rule: 'A crossing counts as cut when the model water in its cell reaches 0.3 m. Deck and bank heights are not known; river inflow is not in these rain-only runs.', source: UNITS.meta.sources.crossings, items: crossings },
  }));
}

function main() {
  const which = process.argv[2] ?? 'd10_3h';
  const z = Number(process.argv[3] ?? 12);
  const { g, mask: rainMask } = modelGrid(z);
  // Rain falls on the whole model area (district + 3 km) so water from just
  // outside can run in, but everything shown and counted is Lahore District only.
  const mask = rasterizeFile('public/data/boundary/lahore_district.geojson', g);
  const N = g.nx * g.ny;
  const zt = loadTerrain(g);
  // Outside the model area the ground stays real but gets no rain, so water can
  // run out of the area (and leave across the grid edge) instead of piling up
  // against an artificial wall.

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

  UNITS = loadUnits(z, N);
  const list = which === 'all' ? STORMS : STORMS.filter((s) => s.id === which);
  if (!list.length) throw new Error(`unknown storm ${which}`);
  const cellKm2 = (g.dx * g.dx) / 1e6;
  for (const storm of list) {
    const t0 = Date.now();
    const out = path.join(ROOT, `public/data/storms/${storm.id}`);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const sim = new LocalInertial({
      nx: g.nx, ny: g.ny, dx: g.dx, z: zt, rainMask,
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
    // built-up cells over 15 / 50 cm in each frame, per locality (for the warning levels)
    const nFramesDepth: { b15: Map<number, number>; b50: Map<number, number> }[] = [];
    for (let f = 0; f < nFrames; f++) {
      sim.runTo(f * frameSec);
      const h = sim.h;
      let a15 = 0, a50 = 0, ob15 = 0, deep = 0, deepK = -1, vol = 0;
      const haz = [0, 0, 0, 0, 0, 0, 0];
      const img = f % 2 === 0 ? Buffer.alloc(N * 4) : null; // map frames every 10 minutes, statistics every 5
      let b15 = 0;
      for (let k = 0; k < N; k++) {
        const o = k * 4;
        const d = img;
        const hk = h[k];
        if (hk < 0.01 || !mask[k]) { if (d) d[o + 3] = 255; continue; }
        const [u, w] = sim.velocity(k);
        const sp = Math.hypot(u, w);
        if (d) { d[o] = depthCode(hk); d[o + 1] = Math.min(255, Math.round(sp * 50)); d[o + 2] = 0; d[o + 3] = 255; }
        if (hk >= 0.15 && lc[k] === 50) b15++;
        vol += hk;
        if (hk > maxD[k]) maxD[k] = hk;
        const hc = hazardClass(hk, sp);
        haz[hc]++;
        if (hc > maxHaz[k]) maxHaz[k] = hc;
        if (hk >= 0.15) { a15++; if (!channel[k]) ob15++; if (first15[k] === 65535) first15[k] = f * 5; }
        if (hk >= 0.5) { a50++; if (first50[k] === 65535) first50[k] = f * 5; }
        if (hk > deep && !channel[k]) { deep = hk; deepK = k; }
      }
      if (img) writeRaw(path.join(out, `f${String(f / 2).padStart(3, '0')}.png`), g.nx, g.ny, img);
      const tMin = f * 5;
      {
        const b15 = new Map<number, number>(), b50 = new Map<number, number>();
        for (let k = 0; k < N; k++) {
          if (lc[k] !== 50 || !mask[k] || h[k] < 0.15) continue;
          const u = UNITS.loc[k];
          if (u === 65535) continue;
          b15.set(u, (b15.get(u) ?? 0) + 1);
          if (h[k] >= 0.5) b50.set(u, (b50.get(u) ?? 0) + 1);
        }
        nFramesDepth.push({ b15, b50 });
      }
      frames.push({
        t_min: tMin,
        rain_mm_h: Math.round(sim.rainRateMmH(f * frameSec) * 10) / 10,
        rain_so_far_mm: Math.round(sim.cumRainMm(f * frameSec) * 10) / 10,
        flooded15_km2: Math.round(a15 * cellKm2 * 100) / 100,
        deep50_km2: Math.round(a50 * cellKm2 * 100) / 100,
        out_of_bank15_km2: Math.round(ob15 * cellKm2 * 100) / 100,
        built15_km2: Math.round(b15 * cellKm2 * 100) / 100,
        deepest_m: Math.round(deep * 100) / 100,
        deepest_lon: deepK >= 0 ? Math.round(pxToLon(g.px0 + (deepK % g.nx) + 0.5, z) * 1e5) / 1e5 : 0,
        deepest_lat: deepK >= 0 ? Math.round(pxToLat(g.py0 + Math.floor(deepK / g.nx) + 0.5, z) * 1e5) / 1e5 : 0,
        stored_m3: Math.round(vol * g.dx * g.dx),
        ...Object.fromEntries(haz.slice(1).map((c, i) => [`h${i + 1}_km2`, Math.round(c * cellKm2 * 100) / 100])),
      });
      process.stdout.write(`\r${storm.id} frame ${f + 1}/${nFrames}  t=${tMin} min  flooded≥15cm ${frames[f].flooded15_km2} km²   `);
    }
    writePng(path.join(out, 'max.png'), g.nx, g.ny, (o, k, d) => {
      d[o] = mask[k] ? depthCode(maxD[k]) : 0; d[o + 1] = mask[k] ? maxHaz[k] : 0; d[o + 2] = 0; d[o + 3] = 255;
    });
    writeAreas(out, z, g, mask, lc, maxD, first15, first50, frames.length, nFramesDepth);
    const st = sim.stats();
    fs.writeFileSync(
      path.join(out, 'stats.json'),
      JSON.stringify({
        storm: { ...storm },
        grid: { z, nx: g.nx, ny: g.ny, dx_m: Math.round(g.dx * 100) / 100, coordinates: g.coordinates },
        frame_minutes: 5,
        image_minutes: 10,
        depth_code: '1..200 = cm; 201..255 = 2 m + (code-200) x 10 cm; 0 = under 1 cm. Speed (G) in 2 cm/s steps.',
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
