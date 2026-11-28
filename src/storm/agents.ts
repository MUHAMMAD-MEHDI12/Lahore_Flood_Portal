/**
 * Illustrative people and vehicles for the close-up view.
 *
 * NOT DATA: positions are generated along the OpenStreetMap roads in view at a
 * fixed spacing, only to show the scale of the water against a car or a person.
 * Their colour comes from the model water where they stand (ARR 2019 limits:
 * small vehicles unsafe from H2, people from H3).
 */
import type { Map as MlMap } from 'maplibre-gl';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import { insideDistrict } from './StormMap';

export type DepthAt = (lng: number, lat: number) => { d: number; v: number } | null;

const CAR_COLS = ['#f8fafc', '#1f2937', '#9ca3af', '#b91c1c', '#1d4ed8', '#e5e7eb'];
const MATATU = '#facc15'; // a rickshaw/van colour

function hash(x: number) {
  const s = Math.sin(x * 12.9898) * 43758.5453;
  return s - Math.floor(s);
}

function box(lng: number, lat: number, ang: number, len: number, wid: number): Polygon {
  const mLat = 111320, mLng = 111320 * Math.cos((lat * Math.PI) / 180);
  const c = Math.cos(ang), s = Math.sin(ang);
  const pts = [[-len / 2, -wid / 2], [len / 2, -wid / 2], [len / 2, wid / 2], [-len / 2, wid / 2], [-len / 2, -wid / 2]].map(([x, y]) => [
    lng + (x * c - y * s) / mLng,
    lat + (x * s + y * c) / mLat,
  ]);
  return { type: 'Polygon', coordinates: [pts] };
}

export interface AgentSummary { cars: number; carsUnsafe: number; people: number; peopleUnsafe: number; worst: { lng: number; lat: number; d: number; v: number; kind: 'car' | 'person' } | null }

export function buildAgents(m: MlMap, depthAt: DepthAt): { fc: FeatureCollection; sum: AgentSummary } {
  const sum: AgentSummary = { cars: 0, carsUnsafe: 0, people: 0, peopleUnsafe: 0, worst: null };
  const feats: Feature[] = [];
  if (m.getZoom() < 14.5 || !m.getLayer('roads-q')) return { fc: { type: 'FeatureCollection', features: feats }, sum };
  const roads = m.queryRenderedFeatures({ layers: ['roads-q'] } as never);
  const seen = new Set<string>();
  for (const r of roads) {
    if (r.geometry.type !== 'LineString') continue;
    const key = JSON.stringify(r.geometry.coordinates[0]);
    if (seen.has(key)) continue;
    seen.add(key);
    const hw = String(r.properties?.hw ?? '');
    const big = /motorway|trunk|primary|secondary/.test(hw);
    const coords = r.geometry.coordinates as [number, number][];
    let carry = hash(coords[0][0] * 1e5) * 40;
    for (let i = 0; i + 1 < coords.length; i++) {
      const [x0, y0] = coords[i], [x1, y1] = coords[i + 1];
      const mLng = 111320 * Math.cos((y0 * Math.PI) / 180);
      const dxm = (x1 - x0) * mLng, dym = (y1 - y0) * 111320;
      const L = Math.hypot(dxm, dym);
      const ang = Math.atan2(dym, dxm);
      let t = carry;
      while (t < L) {
        const f = t / L;
        const lng = x0 + (x1 - x0) * f, lat = y0 + (y1 - y0) * f;
        const rnd = hash(lng * 7e4 + lat * 3e4);
        const side = rnd > 0.5 ? 1 : -1;
        const off = (big ? 3.5 : 1.8) * side;
        const pl = lng + (-Math.sin(ang) * off) / mLng, pa = lat + (Math.cos(ang) * off) / 111320;
        if (!insideDistrict(pl, pa)) { t += 40; continue; }
        const w = depthAt(pl, pa);
        const isPerson = rnd < 0.28;
        if (isPerson) {
          const unsafe = !!w && w.d >= 0.01 && (w.d * w.v > 0.6 || w.d > 0.5);
          const po = (big ? 6.5 : 3.6) * side;
          const pp = [lng + (-Math.sin(ang) * po) / mLng, lat + (Math.cos(ang) * po) / 111320];
          feats.push({ type: 'Feature', geometry: box(pp[0], pp[1], ang, 0.5, 0.45), properties: { col: unsafe ? '#dc2626' : ['#334155', '#7c3aed', '#0f766e', '#be185d'][Math.floor(rnd * 100) % 4], h: 1.7, b: 0 } });
          sum.people++;
          if (unsafe) sum.peopleUnsafe++;
          if (w && unsafe && (!sum.worst || w.d > sum.worst.d)) sum.worst = { lng: pp[0], lat: pp[1], d: w.d, v: w.v, kind: 'person' };
        } else {
          const van = rnd > 0.9;
          const unsafe = !!w && w.d >= 0.01 && (w.d * w.v > 0.3 || w.d > 0.3);
          const col = unsafe ? '#ef4444' : van ? MATATU : CAR_COLS[Math.floor(rnd * 1000) % CAR_COLS.length];
          feats.push({ type: 'Feature', geometry: box(pl, pa, ang, van ? 5.2 : 4.4, van ? 2.0 : 1.8), properties: { col, h: van ? 2.2 : 1.5, b: 0.25 } });
          sum.cars++;
          if (unsafe) sum.carsUnsafe++;
          if (w && unsafe && (!sum.worst || (sum.worst.kind === 'car' && w.d > sum.worst.d))) sum.worst = { lng: pl, lat: pa, d: w.d, v: w.v, kind: 'car' };
        }
        t += (big ? 28 : 45) + rnd * 50;
        if (feats.length > 4000) break;
      }
      carry = t - L;
    }
    if (feats.length > 4000) break;
  }
  return { fc: { type: 'FeatureCollection', features: feats }, sum };
}
