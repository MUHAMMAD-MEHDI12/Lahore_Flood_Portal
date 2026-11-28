// Run the browser solver on real GEM-15 terrain tiles for a central-Lahore window,
// with rain everywhere (30 mm / 2 h, no losses, n = 0.06) — the S1 setup — and dump depth.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { PNG } from 'pngjs';
import { LocalInertial } from '../../src/sim/localInertial';

const T = new URL('../../public/data/terrain', import.meta.url).pathname;
const meta = JSON.parse(readFileSync(`${T}/terrain.json`, 'utf8'));
const Z = 13, TS = 256;
const lon2px = (lon: number) => ((lon + 180) / 360) * TS * 2 ** Z;
const lat2px = (lat: number) => ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * TS * 2 ** Z;
const [lon0, lat0, lon1, lat1] = [74.26, 31.44, 74.36, 31.53]; // ~9.5 x 10 km, central Lahore
const px0 = Math.floor(lon2px(lon0)), py0 = Math.floor(lat2px(lat1));
const nx = Math.floor(lon2px(lon1)) - px0, ny = Math.floor(lat2px(lat0)) - py0;
const z = new Float32Array(nx * ny).fill(NaN);
const cache = new Map<string, PNG | null>();
for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
  const gx = px0 + i, gy = py0 + j, tx = Math.floor(gx / TS), ty = Math.floor(gy / TS);
  const key = `${tx}/${ty}`;
  if (!cache.has(key)) { const p = `${T}/${Z}/${tx}/${ty}.png`; cache.set(key, existsSync(p) ? PNG.sync.read(readFileSync(p)) : null); }
  const png = cache.get(key); if (!png) continue;
  const o = ((gy - ty * TS) * TS + (gx - tx * TS)) * 4;
  z[j * nx + i] = png.data[o] * 256 + png.data[o + 1] + png.data[o + 2] / 256 - 32768 + meta.datum_offset_m;
}
const latc = (lat0 + lat1) / 2;
const dx = (40075016.686 * Math.cos((latc * Math.PI) / 180)) / (TS * 2 ** Z);
console.log(`grid ${nx} x ${ny}, dx ${dx.toFixed(2)} m`);
const s = new LocalInertial({ nx, ny, dx, z, rainMask: new Uint8Array(nx * ny).fill(1), rainMm: 30, rainSeconds: 7200, cn: null, manning: 0.06, totalSeconds: 7200 });
const t0 = Date.now();
let steps = 0;
while (s.t < 7200 - 1e-6) { s.step(7200 - s.t); steps++; }
const st = s.stats();
console.log(`${steps} steps in ${((Date.now() - t0) / 1000).toFixed(1)} s; mass error ${(100 * Math.abs(st.effectiveRainVolume - st.storedVolume - st.outflowVolume) / st.effectiveRainVolume).toExponential(2)} %; max ${st.maxDepth.toFixed(2)} m`);
writeFileSync('/home/claude/work/val/h.bin', Buffer.from(s.h.buffer));
writeFileSync('/home/claude/work/val/grid.json', JSON.stringify({ nx, ny, px0, py0, z: Z, dx }));
