/**
 * Web-Mercator helpers and the terrain mosaic for the rain test.
 *
 * The simulation grid is laid out in global Web-Mercator pixels at a tile zoom,
 * so each grid cell is exactly one pixel of the GEM-15 terrain tiles and the
 * result drops straight onto the map as a canvas overlay.
 */
import { asset, fetchJson } from '../lib/data';
import type { TerrainMeta } from '../lib/types';

export const TILE = 256;
const worldPx = (z: number) => TILE * 2 ** z;

export const lonToPx = (lon: number, z: number) => ((lon + 180) / 360) * worldPx(z);
export const latToPx = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * worldPx(z);
};
export const pxToLon = (x: number, z: number) => (x / worldPx(z)) * 360 - 180;
export const pxToLat = (y: number, z: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / worldPx(z)))) * 180) / Math.PI;

/** ground size of one tile pixel at a latitude, metres */
export const groundPx = (lat: number, z: number) =>
  (40075016.686 * Math.cos((lat * Math.PI) / 180)) / worldPx(z);

export type Ring = [number, number][]; // [lng, lat]

/** polygon area in km² (spherical excess approximation) */
export function ringAreaKm2(ring: Ring): number {
  if (ring.length < 3) return 0;
  const R = 6371008.8;
  const rad = (d: number) => (d * Math.PI) / 180;
  let t = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    t += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((t * R * R) / 2) / 1e6;
}

export function pointInRing(x: number, y: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface Domain {
  z: number; // tile zoom of the grid
  px0: number; // global pixel of the top-left cell
  py0: number;
  nx: number;
  ny: number;
  dx: number; // metres per cell
  /** four corners [lng, lat], clockwise from top-left, for the map overlay */
  coordinates: [number, number][];
}

export const MAX_CELLS_PER_SIDE = 460;

/**
 * Grid for a rain polygon: its bounding box plus a margin for the water to run
 * into, at the finest terrain zoom that keeps the grid a workable size.
 */
export function planDomain(ring: Ring, maxZoom: number, bounds: [number, number, number, number]): Domain | { error: string } {
  for (let z = maxZoom; z >= maxZoom - 1; z--) {
    const xs = ring.map(([lng]) => lonToPx(lng, z));
    const ys = ring.map(([, lat]) => latToPx(lat, z));
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const margin = Math.round(Math.min(160, Math.max(70, 0.6 * Math.max(w, h))));
    // keep the grid inside the terrain tiles
    const bx0 = Math.ceil(lonToPx(bounds[0], z));
    const bx1 = Math.floor(lonToPx(bounds[2], z));
    const by0 = Math.ceil(latToPx(bounds[3], z));
    const by1 = Math.floor(latToPx(bounds[1], z));
    const px0 = Math.max(bx0, Math.floor(Math.min(...xs) - margin));
    const py0 = Math.max(by0, Math.floor(Math.min(...ys) - margin));
    const px1 = Math.min(bx1, Math.ceil(Math.max(...xs) + margin));
    const py1 = Math.min(by1, Math.ceil(Math.max(...ys) + margin));
    const nx = px1 - px0;
    const ny = py1 - py0;
    if (nx <= MAX_CELLS_PER_SIDE && ny <= MAX_CELLS_PER_SIDE) {
      const latc = pxToLat(py0 + ny / 2, z);
      return {
        z,
        px0,
        py0,
        nx,
        ny,
        dx: groundPx(latc, z),
        coordinates: [
          [pxToLon(px0, z), pxToLat(py0, z)],
          [pxToLon(px1, z), pxToLat(py0, z)],
          [pxToLon(px1, z), pxToLat(py1, z)],
          [pxToLon(px0, z), pxToLat(py1, z)],
        ],
      };
    }
  }
  return { error: 'This area is too large for a quick test. Draw something smaller — up to about 25 km².' };
}

export function rasterizeRing(ring: Ring, d: Domain): Uint8Array {
  const px = ring.map(([lng, lat]) => [lonToPx(lng, d.z) - d.px0, latToPx(lat, d.z) - d.py0] as [number, number]);
  const mask = new Uint8Array(d.nx * d.ny);
  const ys = px.map((p) => p[1]);
  const j0 = Math.max(0, Math.floor(Math.min(...ys)));
  const j1 = Math.min(d.ny - 1, Math.ceil(Math.max(...ys)));
  for (let j = j0; j <= j1; j++) for (let i = 0; i < d.nx; i++) if (pointInRing(i + 0.5, j + 0.5, px)) mask[j * d.nx + i] = 1;
  return mask;
}

function loadImageData(url: string): Promise<ImageData | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0);
      resolve(ctx.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = () => resolve(null); // a missing tile becomes a wall, not a failure
    img.src = url;
  });
}

/** Elevation (true metres, EGM96) for every cell of the domain, from the GEM-15 tiles. */
export async function loadElevation(d: Domain, terrainPath: string, metaPath: string): Promise<Float32Array> {
  const meta = await fetchJson<TerrainMeta>(metaPath);
  const z = new Float32Array(d.nx * d.ny).fill(NaN);
  const tx0 = Math.floor(d.px0 / TILE);
  const tx1 = Math.floor((d.px0 + d.nx - 1) / TILE);
  const ty0 = Math.floor(d.py0 / TILE);
  const ty1 = Math.floor((d.py0 + d.ny - 1) / TILE);
  const jobs: Promise<void>[] = [];
  for (let tx = tx0; tx <= tx1; tx++) {
    for (let ty = ty0; ty <= ty1; ty++) {
      const url = asset(terrainPath.replace('{z}', String(d.z)).replace('{x}', String(tx)).replace('{y}', String(ty)));
      jobs.push(
        loadImageData(url).then((img) => {
          if (!img) return;
          const p = img.data;
          for (let j = 0; j < d.ny; j++) {
            const gy = d.py0 + j - ty * TILE;
            if (gy < 0 || gy >= TILE) continue;
            for (let i = 0; i < d.nx; i++) {
              const gx = d.px0 + i - tx * TILE;
              if (gx < 0 || gx >= TILE) continue;
              const o = (gy * TILE + gx) * 4;
              z[j * d.nx + i] = p[o] * 256 + p[o + 1] + p[o + 2] / 256 - 32768 + meta.datum_offset_m;
            }
          }
        }),
      );
    }
  }
  await Promise.all(jobs);
  return z;
}
