import { useEffect, useRef, useState } from 'react';
import type { Map as MlMap, GeoJSONSource } from 'maplibre-gl';

/**
 * Illustrative traffic: cartoon cars, motorcycles, rickshaws, buses and trucks
 * driving on the OpenStreetMap drivable roads. Not real or live traffic, and
 * not linked to the rain or the flood.
 *
 *  - Left-hand traffic (Pakistan): each direction's lanes sit left of the road line.
 *  - One-way roads and roundabouts are driven one way only.
 *  - Car following with the Intelligent Driver Model (gentle braking, safe gaps).
 *  - Junctions: smooth curves between roads; one approach at a time, the one that
 *    has waited longest goes first, and a car only enters when there is room on
 *    the road it turns into, so junctions do not lock up.
 *  - Bridges and underpasses: separate road pieces (no shared junctions), so the
 *    levels never mix; cars on bridges are drawn raised, in tunnels hidden.
 *  - Only runs when zoomed in (zoom 15+) and only while the storm is playing.
 */

const MIN_ZOOM = 15;
const LAYER = 'traffic';
const LON0 = 74.35, LAT0 = 31.52;
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110574;
const toXY = (lon: number, lat: number): [number, number] => [(lon - LON0) * KX, (lat - LAT0) * KY];
const toLL = (x: number, y: number): [number, number] => [LON0 + x / KX, LAT0 + y / KY];

/* road classes: 0 motorway 1 trunk 2 primary 3 secondary 4 tertiary 5 minor 6 service */
const SPEED = [80, 60, 50, 42, 35, 25, 15].map((k) => k / 3.6); // m/s
const SPACING = [28, 30, 32, 40, 60, 110, 200]; // m of lane per vehicle (Lahore roads are busy)
const WEIGHT = [7, 6, 5, 4, 3, 1.2, 0.5]; // preference for the bigger road at junctions
const LANE_W = [3.0, 2.8, 2.2, 2.1, 1.9, 1.6, 1.5]; // lane spacing, m (kept inside the road as drawn on the map)

type Part = { l: number; w: number; off: number; b: number; h: number; c: string };
type VType = { name: string; L: number; W: number; vmax: number; acc: number; s0: number; parts: (c: string) => Part[]; colors: string[]; minCls: number };
const BODY = ['#e63946', '#f4a261', '#2a9d8f', '#457b9d', '#f7f7f2', '#1d3557', '#e9c46a', '#9aa5b1', '#ffffff', '#c0392b'];
const TYPES: Record<string, VType> = {
  car: {
    name: 'car', L: 4.3, W: 1.8, vmax: 22, acc: 1.6, s0: 2, minCls: 6, colors: BODY,
    parts: (c) => [
      { l: 4.3, w: 1.8, off: 0, b: 0.25, h: 0.95, c },
      { l: 2.3, w: 1.6, off: -0.25, b: 0.95, h: 1.5, c: '#2f3a4a' },
    ],
  },
  moto: {
    name: 'moto', L: 2.0, W: 0.75, vmax: 16, acc: 2.2, s0: 1.2, minCls: 6, colors: ['#e74c3c', '#2980b9', '#f39c12', '#16a085', '#8e44ad', '#ecf0f1'],
    parts: (c) => [
      { l: 2.0, w: 0.5, off: 0, b: 0.3, h: 0.85, c: '#222831' },
      { l: 0.6, w: 0.65, off: -0.2, b: 0.85, h: 1.65, c },
    ],
  },
  rickshaw: {
    name: 'rickshaw', L: 2.8, W: 1.4, vmax: 12, acc: 1.3, s0: 1.5, minCls: 6, colors: ['#2e9e4f', '#f1c40f', '#27ae60'],
    parts: (c) => [
      { l: 2.8, w: 1.4, off: 0, b: 0.2, h: 1.1, c },
      { l: 2.1, w: 1.45, off: -0.2, b: 1.1, h: 1.85, c: '#1e1e1e' },
    ],
  },
  bus: {
    name: 'bus', L: 11.5, W: 2.5, vmax: 17, acc: 0.9, s0: 2.5, minCls: 4, colors: ['#2b6cb0', '#c53030', '#2f855a', '#dd6b20'],
    parts: (c) => [
      { l: 11.5, w: 2.5, off: 0, b: 0.35, h: 2.0, c },
      { l: 11.3, w: 2.45, off: 0, b: 2.0, h: 2.75, c: '#cfe3f5' },
      { l: 11.5, w: 2.5, off: 0, b: 2.75, h: 3.1, c: '#f7fafc' },
    ],
  },
  truck: {
    name: 'truck', L: 9.0, W: 2.5, vmax: 16, acc: 0.8, s0: 2.5, minCls: 3, colors: ['#e53e3e', '#3182ce', '#38a169', '#d69e2e'],
    parts: (c) => [
      { l: 2.3, w: 2.4, off: 3.3, b: 0.45, h: 2.8, c },
      { l: 6.2, w: 2.5, off: -1.3, b: 0.8, h: 3.4, c: '#f6ad55' },
      { l: 6.2, w: 2.55, off: -1.3, b: 3.4, h: 3.7, c: '#e53e3e' },
    ],
  },
};
/** mix by road class (bigger roads carry buses and trucks) */
function pickType(cls: number): VType {
  const r = Math.random();
  if (cls <= 1) return r < 0.25 ? TYPES.moto : r < 0.6 ? TYPES.car : r < 0.7 ? TYPES.rickshaw : r < 0.82 ? TYPES.bus : TYPES.truck;
  if (cls <= 3) return r < 0.38 ? TYPES.moto : r < 0.7 ? TYPES.car : r < 0.86 ? TYPES.rickshaw : r < 0.94 ? TYPES.bus : TYPES.truck;
  if (cls === 4) return r < 0.42 ? TYPES.moto : r < 0.75 ? TYPES.car : r < 0.95 ? TYPES.rickshaw : TYPES.bus;
  return r < 0.5 ? TYPES.moto : r < 0.8 ? TYPES.car : TYPES.rickshaw;
}

interface Node { x: number; y: number; deg: number; outs: Lane[]; z: number; occ: Set<Veh>; occFrom: Lane | null; wait: Map<Lane, number> }
interface Lane {
  from: Node; to: Node; cls: number; level: number; tunnel: boolean; lanesDir: number; idx: number;
  xs: Float64Array; ys: Float64Array; cum: Float64Array; len: number; sA: number; sB: number;
  id: number; v0: number; veh: Veh[]; road: number; bx0: number; by0: number; bx1: number; by1: number;
}
interface Conn { pts: Float64Array; cum: Float64Array; len: number; vturn: number }
interface Veh {
  t: VType; color: string; lane: Lane; s: number; v: number; vf: number;
  conn: Conn | null; cs: number; next: Lane | null; nextConn: Conn | null;
  stuck: number; grow: number; dying: boolean; z: number; inNode: Node | null; waitingAt: Node | null;
}

function polyAt(xs: ArrayLike<number>, ys: ArrayLike<number>, cum: ArrayLike<number>, s: number): [number, number] {
  const n = cum.length;
  if (s <= 0) return [xs[0], ys[0]];
  if (s >= cum[n - 1]) return [xs[n - 1], ys[n - 1]];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const f = (s - cum[lo]) / (cum[hi] - cum[lo] || 1);
  return [xs[lo] + (xs[hi] - xs[lo]) * f, ys[lo] + (ys[hi] - ys[lo]) * f];
}
function cumOf(xs: ArrayLike<number>, ys: ArrayLike<number>): Float64Array {
  const c = new Float64Array(xs.length);
  for (let i = 1; i < xs.length; i++) c[i] = c[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
  return c;
}

class Net {
  nodes = new Map<string, Node>();
  lanes: Lane[] = [];
  tiles = new Set<string>();
  loading = new Set<string>();
  conns = new Map<string, Conn>();
  roads = 0;
  pending = 0;

  node(kx: number, ky: number): Node {
    const k = kx + ',' + ky;
    let n = this.nodes.get(k);
    if (!n) {
      const [x, y] = toXY(kx / 1e6, ky / 1e6);
      n = { x, y, deg: 0, outs: [], z: 0, occ: new Set(), occFrom: null, wait: new Map() };
      this.nodes.set(k, n);
    }
    return n;
  }

  add(edges: unknown[][]) {
    const touched = new Set<Node>();
    for (const e of edges) {
      const [ax, ay, bx, by, cls, oneway, level, lanes, tunnel, inner] = e as [number, number, number, number, number, number, number, number, number, number[]];
      const A = this.node(ax, ay), B = this.node(bx, by);
      if (A === B && inner.length < 4) continue;
      A.deg++; B.deg++;
      touched.add(A); touched.add(B);
      const pts: [number, number][] = [[A.x, A.y]];
      let px = ax, py = ay;
      for (let i = 0; i < inner.length; i += 2) { px += inner[i]; py += inner[i + 1]; pts.push(toXY(px / 1e6, py / 1e6)); }
      pts.push([B.x, B.y]);
      const road = this.roads++;
      const perDir = oneway ? (lanes || (cls <= 2 ? 2 : 1)) : lanes ? Math.max(1, Math.floor(lanes / 2)) : cls <= 2 ? 2 : 1;
      const k = Math.min(3, perDir);
      const mk = (P: [number, number][], from: Node, to: Node) => {
        for (let i = 0; i < k; i++) {
          // left-hand traffic: lanes to the left of the direction of travel
          const off = oneway ? LANE_W[cls] * (i - (k - 1) / 2) : LANE_W[cls] * (i + 0.5);
          this.lanes.push(this.lane(P, from, to, cls, level, !!tunnel, k, i, off, road));
        }
      };
      mk(pts, A, B);
      if (!oneway) mk(pts.slice().reverse(), B, A);
    }
    // node height: bridges ramp down to the height of the lowest road they join
    for (const n of touched) {
      let z = Infinity;
      for (const l of n.outs) z = Math.min(z, Math.max(0, l.level) * 5.5);
      n.z = isFinite(z) ? z : 0;
    }
    this.trim(touched);
  }

  lane(P: [number, number][], from: Node, to: Node, cls: number, level: number, tunnel: boolean, lanesDir: number, idx: number, off: number, road: number): Lane {
    const n = P.length;
    const xs = new Float64Array(n), ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const [x0, y0] = P[Math.max(0, i - 1)], [x1, y1] = P[Math.min(n - 1, i + 1)];
      const d = Math.hypot(x1 - x0, y1 - y0) || 1;
      // left normal of the direction of travel
      xs[i] = P[i][0] + (-(y1 - y0) / d) * off;
      ys[i] = P[i][1] + ((x1 - x0) / d) * off;
    }
    const cum = cumOf(xs, ys);
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (let i = 0; i < n; i++) { bx0 = Math.min(bx0, xs[i]); bx1 = Math.max(bx1, xs[i]); by0 = Math.min(by0, ys[i]); by1 = Math.max(by1, ys[i]); }
    const L: Lane = { id: this.pending++, from, to, cls, level, tunnel, lanesDir, idx, xs, ys, cum, len: cum[n - 1], sA: 0, sB: cum[n - 1], v0: SPEED[cls], veh: [], road, bx0, by0, bx1, by1 };
    from.outs.push(L);
    return L;
  }

  /** keep the corner of each junction free for the turning curves */
  trim(nodes: Set<Node>) {
    const r = (n: Node, cls: number) => (n.deg > 2 ? (cls <= 2 ? 11 : cls <= 4 ? 8 : 5.5) : 2.5);
    for (const L of this.lanes) {
      if (!nodes.has(L.from) && !nodes.has(L.to)) continue;
      const a = Math.min(r(L.from, L.cls), L.len * 0.3), b = Math.min(r(L.to, L.cls), L.len * 0.3);
      L.sA = a; L.sB = Math.max(a + 0.1, L.len - b);
    }
    this.conns.clear();
  }

  conn(a: Lane, b: Lane): Conn {
    const key = a.id + '>' + b.id;
    const hit = this.conns.get(key);
    if (hit) return hit;
    const [x0, y0] = polyAt(a.xs, a.ys, a.cum, a.sB), [x0b, y0b] = polyAt(a.xs, a.ys, a.cum, a.sB - 1);
    const [x1, y1] = polyAt(b.xs, b.ys, b.cum, b.sA), [x1b, y1b] = polyAt(b.xs, b.ys, b.cum, b.sA + 1);
    let tx0 = x0 - x0b, ty0 = y0 - y0b, tx1 = x1b - x1, ty1 = y1b - y1;
    const n0 = Math.hypot(tx0, ty0) || 1, n1 = Math.hypot(tx1, ty1) || 1;
    tx0 /= n0; ty0 /= n0; tx1 /= n1; ty1 /= n1;
    const D = Math.max(1, Math.hypot(x1 - x0, y1 - y0));
    const c1x = x0 + (tx0 * D) / 2.6, c1y = y0 + (ty0 * D) / 2.6, c2x = x1 - (tx1 * D) / 2.6, c2y = y1 - (ty1 * D) / 2.6;
    const N = 10, xs = new Float64Array(N + 1), ys = new Float64Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const t = i / N, u = 1 - t;
      xs[i] = u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x1;
      ys[i] = u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y1;
    }
    const cum = cumOf(xs, ys);
    const ang = Math.acos(Math.max(-1, Math.min(1, tx0 * tx1 + ty0 * ty1)));
    const R = ang < 0.05 ? 1e6 : cum[N] / ang;
    const c: Conn = { pts: new Float64Array([...xs, ...ys]), cum, len: cum[N], vturn: Math.max(2.2, Math.min(25, Math.sqrt(2.2 * R))) };
    this.conns.set(key, c);
    return c;
  }
}

function chooseNext(net: Net, l: Lane): Lane | null {
  const outs = l.to.outs.filter((o) => !(o.to === l.from && o.road === l.road));
  const pool = outs.length ? outs : l.to.outs.filter((o) => o.road === l.road); // dead end: turn round
  if (!pool.length) return null;
  const hx = l.xs[l.xs.length - 1] - l.xs[l.xs.length - 2], hy = l.ys[l.ys.length - 1] - l.ys[l.ys.length - 2];
  const hn = Math.hypot(hx, hy) || 1;
  let tot = 0;
  const w = pool.map((o) => {
    const ox = o.xs[1] - o.xs[0], oy = o.ys[1] - o.ys[0];
    const cos = (hx * ox + hy * oy) / (hn * (Math.hypot(ox, oy) || 1));
    const v = WEIGHT[o.cls] * (1.6 + cos) * (o.idx === Math.min(l.idx, o.lanesDir - 1) ? 2 : 1);
    tot += v;
    return v;
  });
  let r = Math.random() * tot;
  for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) return pool[i]; }
  void net;
  return pool[pool.length - 1];
}

/** another approach is using the junction, or someone is already turning into the same road */
function blocked(node: Node, from: Lane, next: Lane): boolean {
  if (node.deg > 2) return node.occ.size > 0 && node.occFrom !== from;
  for (const o of node.occ) if (o.next === next && o.lane !== from) return true;
  return false;
}

/** room at the start of a lane for a vehicle of length L */
function room(l: Lane, L: number): boolean {
  const last = l.veh[0];
  return !last || last.s - last.t.L / 2 - l.sA > L + 2.5;
}

function laneZ(l: Lane, s: number): number {
  const top = Math.max(0, l.level) * 5.5;
  const ramp = Math.min(45, l.len / 3);
  if (s < ramp) return l.from.z + (top - l.from.z) * (s / ramp);
  if (s > l.len - ramp) return l.to.z + (top - l.to.z) * ((l.len - s) / ramp);
  return top;
}

export default function Traffic({ map, on, running, lowPower }: { map: MlMap | null; on: boolean; running: boolean; lowPower: boolean }) {
  const live = useRef({ on, running, lowPower });
  live.current = { on, running, lowPower };
  const [zoomOk, setZoomOk] = useState(false);

  useEffect(() => {
    if (!map || !on) return;
    const net = new Net();
    let index: Set<string> | null = null;
    const vehs: Veh[] = [];
    let raf = 0, last = performance.now(), lastDraw = 0, simT = 0;
    let visible: Lane[] = [];
    let view = { x0: 0, y0: 0, x1: 0, y1: 0 };
    let dead = false;
    const base = new URL(import.meta.env.BASE_URL, window.location.href).href;

    fetch(base + 'data/traffic/index.json').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) { index = new Set(j.tiles); refresh(); } }).catch(() => {});

    const ensureLayer = () => {
      if (!map.getSource(LAYER)) map.addSource(LAYER, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      if (!map.getLayer(LAYER)) {
        map.addLayer({
          id: LAYER, type: 'fill-extrusion', source: LAYER, minzoom: MIN_ZOOM,
          paint: { 'fill-extrusion-color': ['get', 'c'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 1, 'fill-extrusion-vertical-gradient': true },
        }, map.getLayer('trees') ? 'trees' : undefined);
      }
    };

    const refresh = () => {
      const z = map.getZoom();
      setZoomOk(z >= MIN_ZOOM);
      if (z < MIN_ZOOM) return;
      const b = map.getBounds();
      const c = map.getCenter();
      // with a tilted view the far edge can be very far: keep to ~1.8 km around the centre
      const cl = (v: number, a: number, r: number) => Math.max(a - r, Math.min(a + r, v));
      const w = cl(b.getWest(), c.lng, 0.019), e = cl(b.getEast(), c.lng, 0.019), s = cl(b.getSouth(), c.lat, 0.016), n = cl(b.getNorth(), c.lat, 0.016);
      const [x0, y0] = toXY(w, s), [x1, y1] = toXY(e, n);
      view = { x0, y0, x1, y1 };
      if (index) {
        const N = 2 ** 14;
        const tx = (lon: number) => Math.floor(((lon + 180) / 360) * N);
        const ty = (lat: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N); };
        for (let X = tx(w) - 1; X <= tx(e) + 1; X++)
          for (let Y = ty(n) - 1; Y <= ty(s) + 1; Y++) {
            const k = X + '_' + Y;
            if (!index.has(k) || net.tiles.has(k) || net.loading.has(k)) continue;
            net.loading.add(k);
            fetch(base + 'data/traffic/14/' + k + '.json').then((r) => r.json()).then((j) => {
              if (dead) return;
              net.loading.delete(k); net.tiles.add(k);
              net.add(j.e);
              pickVisible();
            }).catch(() => net.loading.delete(k));
          }
      }
      pickVisible();
    };
    const inView = (x: number, y: number, m = 0) => x > view.x0 - m && x < view.x1 + m && y > view.y0 - m && y < view.y1 + m;
    const pickVisible = () => {
      visible = net.lanes.filter((l) => !l.tunnel && l.bx1 > view.x0 && l.bx0 < view.x1 && l.by1 > view.y0 && l.by0 < view.y1);
    };
    const target = () => {
      let t = 0;
      for (const l of visible) t += (l.sB - l.sA) / SPACING[l.cls] / Math.max(1, l.lanesDir * 0.75);
      return Math.min(live.current.lowPower ? 140 : 320, Math.round(t));
    };

    const spawn = (count: number) => {
      let tries = 0;
      const tot = visible.reduce((a, l) => a + (l.sB - l.sA) / SPACING[l.cls], 0);
      while (count > 0 && tries++ < count * 8 && visible.length) {
        let r = Math.random() * tot, l = visible[0];
        for (const v of visible) { r -= (v.sB - v.sA) / SPACING[v.cls]; if (r <= 0) { l = v; break; } }
        const t = pickType(l.cls);
        if (l.sB - l.sA < t.L + 4) continue;
        const s = l.sA + t.L / 2 + Math.random() * (l.sB - l.sA - t.L);
        if (l.veh.some((o) => Math.abs(o.s - s) < (o.t.L + t.L) / 2 + 6)) continue;
        const [x, y] = polyAt(l.xs, l.ys, l.cum, s);
        if (!inView(x, y)) continue;
        const vf = 0.82 + Math.random() * 0.26;
        const v: Veh = { t, color: t.colors[(Math.random() * t.colors.length) | 0], lane: l, s, v: Math.min(l.v0, t.vmax) * vf * 0.6, vf, conn: null, cs: 0, next: null, nextConn: null, stuck: 0, grow: 0, dying: false, z: laneZ(l, s), inNode: null, waitingAt: null };
        l.veh.push(v); l.veh.sort((a, b) => a.s - b.s);
        vehs.push(v);
        count--;
      }
    };

    const remove = (v: Veh) => {
      const i = v.lane.veh.indexOf(v); if (i >= 0) v.lane.veh.splice(i, 1);
      if (v.inNode) { v.inNode.occ.delete(v); if (!v.inNode.occ.size) v.inNode.occFrom = null; }
      if (v.waitingAt) v.waitingAt.wait.delete(v.lane);
      const k = vehs.indexOf(v); if (k >= 0) vehs.splice(k, 1);
    };

    const idm = (v: Veh, gap: number, vl: number, v0: number) => {
      const A = v.t.acc, B = 2.0, T = 1.2;
      const sStar = v.t.s0 + Math.max(0, v.v * T + (v.v * (v.v - vl)) / (2 * Math.sqrt(A * B)));
      const g = Math.max(0.1, gap);
      return Math.max(-7, A * (1 - Math.pow(v.v / Math.max(0.5, v0), 4) - (sStar / g) ** 2));
    };

    const step = (dt: number) => {
      simT += dt;
      // decide accelerations from the current positions, then move everyone
      const acc = new Map<Veh, number>();
      for (const v of vehs) {
        const v0 = Math.min(v.lane.v0, v.t.vmax) * v.vf;
        if (v.conn) {
          // inside the junction: follow the road we are turning into
          const out = v.next!;
          const lead = out.veh[0];
          const ahead = vehs.find((o) => o !== v && o.conn === v.conn && o.cs > v.cs);
          let gap = 1e9, vl = 0;
          if (ahead) { gap = ahead.cs - v.cs - (ahead.t.L + v.t.L) / 2; vl = ahead.v; }
          else if (lead) { gap = v.conn.len - v.cs + (lead.s - out.sA) - (lead.t.L + v.t.L) / 2; vl = lead.v; }
          acc.set(v, idm(v, gap, vl, Math.min(v0, v.conn.vturn * 1.1)));
          continue;
        }
        const l = v.lane;
        const i = l.veh.indexOf(v);
        const lead = l.veh[i + 1];
        if (lead) { acc.set(v, idm(v, lead.s - v.s - (lead.t.L + v.t.L) / 2, lead.v, v0)); continue; }
        if (!v.next) { v.next = chooseNext(net, l); v.nextConn = v.next ? net.conn(l, v.next) : null; }
        const d = l.sB - v.s;
        if (!v.next) {
          // road ends (or the next map tile is not loaded): slow down and leave quietly
          acc.set(v, idm(v, d + 3, 0, v0));
          if (d < 3) v.dying = true;
          continue;
        }
        const node = l.to;
        const busy = blocked(node, l, v.next);
        const hasRoom = room(v.next, v.t.L);
        let longestOther = 0;
        if (node.deg > 2) for (const [ln, t0] of node.wait) if (ln !== l) longestOther = Math.max(longestOther, simT - t0);
        const myWait = node.wait.has(l) ? simT - node.wait.get(l)! : 0;
        const fair = longestOther <= myWait + 0.01 || longestOther < 1.5;
        const canGo = !busy && fair && hasRoom;
        // only cars that could go if it were their turn queue for the junction
        if (!hasRoom && node.wait.has(l)) node.wait.delete(l);
        if (!canGo) {
          if (hasRoom && d < 12 && !node.wait.has(l)) { node.wait.set(l, simT); v.waitingAt = node; }
          acc.set(v, idm(v, d - v.t.L / 2 + 1.2, 0, v0));
        } else {
          // free road through the junction: slow down for the turn in good time
          const vt = v.nextConn!.vturn;
          const vAllowed = Math.sqrt(vt * vt + 2 * 1.6 * Math.max(0, d - v.t.L / 2));
          const outLead = v.next.veh[0];
          let gap = 1e9, vl = 0;
          if (outLead) { gap = d + v.nextConn!.len + (outLead.s - v.next.sA) - (outLead.t.L + v.t.L) / 2; vl = outLead.v; }
          acc.set(v, idm(v, gap, vl, Math.min(v0, vAllowed)));
        }
      }
      for (const v of [...vehs]) {
        const a = acc.get(v) ?? 0;
        const nv = Math.max(0, v.v + a * dt);
        let ds = Math.max(0, (v.v + nv) / 2) * dt;
        v.v = nv;
        v.stuck = v.v < 0.15 ? v.stuck + dt : 0;
        if (v.stuck > 30) v.dying = true;
        if (v.grow < 1 && !v.dying) v.grow = Math.min(1, v.grow + dt / 0.7);
        if (v.dying) { v.grow -= dt / 0.6; if (v.grow <= 0) { remove(v); continue; } }
        if (v.conn) {
          v.cs += ds;
          if (v.cs >= v.conn.len) {
            const out = v.next!;
            const node = v.inNode!;
            node.occ.delete(v); if (!node.occ.size) node.occFrom = null;
            v.inNode = null;
            v.lane = out; v.s = out.sA + (v.cs - v.conn.len); v.conn = null; v.next = null; v.nextConn = null;
            out.veh.unshift(v); out.veh.sort((p, q) => p.s - q.s);
          }
          continue;
        }
        const l = v.lane;
        if (v.s + ds >= l.sB && v.next && !v.dying) {
          const node = l.to;
          const busy = blocked(node, l, v.next);
          if (busy || !room(v.next, v.t.L)) { ds = Math.max(0, l.sB - v.s - 0.01); v.v = 0; }
          else {
            ds -= l.sB - v.s;
            l.veh.splice(l.veh.indexOf(v), 1);
            node.wait.delete(l); v.waitingAt = null;
            if (!node.occ.size) node.occFrom = l;
            node.occ.add(v); v.inNode = node;
            v.conn = v.nextConn; v.cs = ds;
            continue;
          }
        }
        v.s = Math.min(l.sB, v.s + ds);
      }
      // keep the lane lists in order of distance
      for (const v of vehs) if (!v.conn && v.lane.veh.length > 1) v.lane.veh.sort((p, q) => p.s - q.s);
      // drop the ones far outside the view, add new ones to keep the roads lively
      for (const v of [...vehs]) {
        const [x, y] = posOf(v);
        if (!inView(x, y, 250)) remove(v);
      }
      const want = target();
      if (vehs.length < want) spawn(Math.min(4, want - vehs.length));
    };

    const posOf = (v: Veh): [number, number] => {
      if (v.conn) { const n = v.conn.cum.length; return polyAt(v.conn.pts.subarray(0, n), v.conn.pts.subarray(n), v.conn.cum, v.cs); }
      return polyAt(v.lane.xs, v.lane.ys, v.lane.cum, v.s);
    };
    const headOf = (v: Veh): [number, number, number, number] => {
      let a: [number, number], b: [number, number];
      if (v.conn) {
        const n = v.conn.cum.length, xs = v.conn.pts.subarray(0, n), ys = v.conn.pts.subarray(n);
        a = polyAt(xs, ys, v.conn.cum, v.cs - 1.2); b = polyAt(xs, ys, v.conn.cum, v.cs + 1.2);
      } else {
        a = polyAt(v.lane.xs, v.lane.ys, v.lane.cum, v.s - 1.5); b = polyAt(v.lane.xs, v.lane.ys, v.lane.cum, v.s + 1.5);
      }
      const [x, y] = posOf(v);
      const hx = b[0] - a[0], hy = b[1] - a[1], hn = Math.hypot(hx, hy) || 1;
      return [x, y, hx / hn, hy / hn];
    };

    const draw = () => {
      const feats: GeoJSON.Feature[] = [];
      for (const v of vehs) {
        const lane = v.conn ? v.next! : v.lane;
        if (lane.tunnel && (!v.conn || v.lane.tunnel)) continue;
        const targetZ = v.conn ? (v.lane.to.z) : laneZ(v.lane, v.s);
        v.z += (targetZ - v.z) * 0.35;
        const [x, y, hx, hy] = headOf(v);
        const g = Math.max(0.05, v.grow);
        for (const p of v.t.parts(v.color)) {
          const cx = x + hx * p.off * g, cy = y + hy * p.off * g;
          const l2 = (p.l * g) / 2, w2 = (p.w * g) / 2;
          const nx = -hy, ny = hx;
          const ring = [
            toLL(cx + hx * l2 + nx * w2, cy + hy * l2 + ny * w2),
            toLL(cx - hx * l2 + nx * w2, cy - hy * l2 + ny * w2),
            toLL(cx - hx * l2 - nx * w2, cy - hy * l2 - ny * w2),
            toLL(cx + hx * l2 - nx * w2, cy + hy * l2 - ny * w2),
          ];
          ring.push(ring[0]);
          feats.push({ type: 'Feature', properties: { c: p.c, b: v.z + p.b * g, h: v.z + p.h * g }, geometry: { type: 'Polygon', coordinates: [ring] } });
        }
      }
      (map.getSource(LAYER) as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: feats });
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dtReal = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!map.getStyle()) return;
      ensureLayer();
      if (map.getZoom() < MIN_ZOOM) { if (vehs.length) { for (const v of [...vehs]) remove(v); draw(); } return; }
      let changed = false;
      if (live.current.running) {
        // fixed small steps keep the following stable
        let t = dtReal;
        while (t > 1e-4) { const h = Math.min(0.05, t); step(h); t -= h; }
        changed = true;
      } else if (vehs.length < target()) { spawn(6); for (const v of vehs) v.grow = 1; changed = true; }
      if (changed && now - lastDraw > (live.current.lowPower ? 60 : 30)) { lastDraw = now; draw(); }
    };

    ensureLayer();
    map.setLayoutProperty(LAYER, 'visibility', 'visible');
    map.on('moveend', refresh);
    refresh();
    raf = requestAnimationFrame(frame);
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      map.off('moveend', refresh);
      try {
        if (map.getLayer(LAYER)) map.removeLayer(LAYER);
        if (map.getSource(LAYER)) map.removeSource(LAYER);
      } catch { /* map already gone */ }
    };
  }, [map, on]);

  if (!on) return null;
  return (
    <div className="pointer-events-none absolute bottom-2 left-2 z-10 rounded bg-white/90 px-2 py-0.5 text-[10px] font-medium text-slate-700 shadow">
      Illustrative traffic, not real or live{!zoomOk && ' · zoom in to see it'}
    </div>
  );
}
