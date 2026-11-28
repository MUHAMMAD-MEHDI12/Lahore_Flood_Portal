// Timing for a typical rain test: rain on a ~1.5 km square inside a ~4.8 km domain of real terrain.
import { readFileSync, existsSync } from 'node:fs';
import { PNG } from 'pngjs';
import { LocalInertial } from '../../src/sim/localInertial';
const T = new URL('../../public/data/terrain', import.meta.url).pathname;
const meta = JSON.parse(readFileSync(`${T}/terrain.json`, 'utf8'));
const Z = 13, TS = 256, N = TS * 2 ** Z;
const lon2px = (lon: number) => ((lon + 180) / 360) * N;
const lat2px = (lat: number) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * N;
const cx = lon2px(74.295), cy = lat2px(31.48); // around Punjab University (approx.)
const nx = 300, ny = 300, px0 = Math.floor(cx - nx / 2), py0 = Math.floor(cy - ny / 2);
const z = new Float32Array(nx * ny).fill(NaN);
const cache = new Map<string, PNG | null>();
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const gx = px0 + i, gy = py0 + j, tx = Math.floor(gx / TS), ty = Math.floor(gy / TS), key = `${tx}/${ty}`;
  if (!cache.has(key)) { const p = `${T}/${Z}/${tx}/${ty}.png`; cache.set(key, existsSync(p) ? PNG.sync.read(readFileSync(p)) : null); }
  const png = cache.get(key); if (!png) continue;
  const o = ((gy - ty * TS) * TS + (gx - tx * TS)) * 4;
  z[j * nx + i] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768 + meta.datum_offset_m;
}
const mask = new Uint8Array(nx * ny);
for (let j = 105; j < 195; j++) for (let i = 105; i < 195; i++) mask[j * nx + i] = 1; // 90 cells ≈ 1.5 km
const s = new LocalInertial({ nx, ny, dx: 16.3, z, rainMask: mask, rainMm: 30, rainSeconds: 7200, cn: null, manning: 0.06, totalSeconds: 3 * 3600 });
const t0 = Date.now(); let n = 0;
while (s.t < 3 * 3600 - 1e-6) { s.step(3 * 3600 - s.t); n++; }
const st = s.stats();
console.log(`3 h simulated, ${n} steps, ${((Date.now() - t0) / 1000).toFixed(1)} s; stored ${(st.storedVolume / 1e3).toFixed(1)}k m3, out ${(st.outflowVolume / 1e3).toFixed(1)}k m3, rain ${(st.effectiveRainVolume / 1e3).toFixed(1)}k m3; max ${st.maxDepth.toFixed(2)} m`);
