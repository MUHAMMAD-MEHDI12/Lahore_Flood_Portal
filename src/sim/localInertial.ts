/**
 * 2D overland-flow solver: the local-inertial approximation of the shallow-water
 * equations (Bates, Horritt & Fewtrell 2010, J. Hydrology 387; the scheme used by
 * LISFLOOD-FP), on a regular grid.
 *
 * Water moves across each cell face in proportion to the difference in WATER
 * SURFACE elevation (ground + depth) between the two cells, resisted by Manning
 * friction. So water always runs from a higher water surface to a lower one, and
 * collects where the ground forms a hollow.
 *
 *   q(t+dt) = [ q(t) − g·hf·dt·∂η/∂x ] / [ 1 + g·dt·n²·|q(t)| / hf^(7/3) ]
 *   h(t+dt) = h(t) + dt·(Σ q_in − Σ q_out)/dx + rain
 *
 * q is discharge per unit width (m²/s); hf is the depth available to flow across
 * the face, max(η) − max(z). Outgoing fluxes are scaled down whenever they would
 * remove more water than a cell holds, so depth never goes negative and mass is
 * conserved exactly. Domain edges are open: water leaving is counted as outflow.
 *
 * Pure TypeScript, no DOM — the same code runs in the browser worker and in tests.
 */

const G = 9.81;

export interface SimInput {
  nx: number;
  ny: number;
  /** cell size in metres */
  dx: number;
  /** ground elevation, row-major from the top-left, metres. NaN = no data (treated as a wall) */
  z: Float32Array;
  /** 1 where rain falls */
  rainMask: Uint8Array;
  /** rainfall total over the storm, mm */
  rainMm: number;
  /** storm duration, seconds */
  rainSeconds: number;
  /** SCS curve number for losses on the rained-on cells; null = no losses */
  cn: number | null;
  /** Manning's n */
  manning: number;
  /** total simulated time, seconds */
  totalSeconds: number;
  /** Courant factor for the time step (Bates et al. recommend 0.7) */
  alpha?: number;
  /** upper limit on the time step, seconds */
  maxDt?: number;
  /** slope used for free outflow across the domain edge */
  edgeSlope?: number;
}

export interface SimStats {
  t: number;
  rainVolume: number; // m³ of rain fallen so far (before losses)
  effectiveRainVolume: number; // m³ that became runoff
  storedVolume: number; // m³ on the ground now
  outflowVolume: number; // m³ that left the domain
  wetCells1cm: number;
  wetCells3cm: number;
  maxDepth: number;
  maxDepthCell: number;
  maxSpeed: number;
  dt: number;
}

/** SCS cumulative runoff (mm) for cumulative rain P (mm) and curve number CN. */
export function scsQ(P: number, cn: number): number {
  if (cn >= 100) return P;
  const S = 25400 / cn - 254;
  const Ia = 0.2 * S;
  return P <= Ia ? 0 : ((P - Ia) ** 2) / (P + 0.8 * S);
}

export class LocalInertial {
  readonly nx: number;
  readonly ny: number;
  readonly dx: number;
  readonly z: Float32Array;
  readonly h: Float32Array;
  /** x-face fluxes: (nx+1) per row, face i sits between cell i-1 and i */
  readonly qx: Float32Array;
  /** y-face fluxes: (ny+1) rows of nx */
  readonly qy: Float32Array;
  t = 0;
  private readonly inp: Required<SimInput>;
  private readonly out: Float32Array; // per-cell outgoing volume this step, for the limiter
  private rainVol = 0;
  private effVol = 0;
  private outVol = 0;
  private rainCells = 0;
  private lastDt = 0;
  private readonly wall: Uint8Array;
  /** inclusive bounding box of cells that hold water or receive rain. It only
   *  grows: water moves at most one cell per step (the Courant limit), so cells
   *  outside it are dry and can be skipped. Never shrinking also means no face
   *  outside the box ever carries a stale flux. */
  private bi0 = 0;
  private bi1 = -1;
  private bj0 = 0;
  private bj1 = -1;

  constructor(input: SimInput) {
    this.inp = { alpha: 0.7, maxDt: 10, edgeSlope: 0.001, ...input };
    const { nx, ny } = input;
    this.nx = nx;
    this.ny = ny;
    this.dx = input.dx;
    this.z = input.z;
    this.h = new Float32Array(nx * ny);
    this.qx = new Float32Array((nx + 1) * ny);
    this.qy = new Float32Array(nx * (ny + 1));
    this.out = new Float32Array(nx * ny);
    this.wall = new Uint8Array(nx * ny);
    let i0 = nx, i1 = -1, j0 = ny, j1 = -1;
    for (let k = 0; k < nx * ny; k++) {
      if (!Number.isFinite(input.z[k])) this.wall[k] = 1;
      if (input.rainMask[k] && !this.wall[k]) {
        this.rainCells++;
        const j = (k / nx) | 0;
        const i = k - j * nx;
        if (i < i0) i0 = i;
        if (i > i1) i1 = i;
        if (j < j0) j0 = j;
        if (j > j1) j1 = j;
      }
    }
    this.bi0 = i0; this.bi1 = i1; this.bj0 = j0; this.bj1 = j1;
  }

  /** depth of rain that becomes runoff on a rained-on cell between t0 and t1 (metres) */
  private rainDepth(t0: number, t1: number): { gross: number; net: number } {
    const { rainMm, rainSeconds, cn } = this.inp;
    if (t0 >= rainSeconds) return { gross: 0, net: 0 };
    const rate = rainMm / rainSeconds; // mm/s
    const p0 = rate * Math.min(t0, rainSeconds);
    const p1 = rate * Math.min(t1, rainSeconds);
    const gross = (p1 - p0) / 1000;
    const net = cn === null ? gross : (scsQ(p1, cn) - scsQ(p0, cn)) / 1000;
    return { gross, net };
  }

  private chooseDt(): number {
    let hmax = 0.01;
    const { h, nx } = this;
    for (let j = this.bj0; j <= this.bj1; j++) {
      for (let i = this.bi0, k = j * nx + this.bi0; i <= this.bi1; i++, k++) if (h[k] > hmax) hmax = h[k];
    }
    return Math.min(this.inp.maxDt, (this.inp.alpha * this.dx) / Math.sqrt(G * hmax));
  }

  /** advance one time step; returns the step used */
  step(limit = Infinity): number {
    const { nx, ny, dx, z, h, qx, qy, out, wall } = this;
    const n2 = this.inp.manning * this.inp.manning;
    let dt = Math.min(this.chooseDt(), limit);
    if (this.t < this.inp.rainSeconds) dt = Math.min(dt, this.inp.rainSeconds - this.t);
    dt = Math.max(dt, 1e-3);
    const gdt = G * dt;
    const se = Math.sqrt(this.inp.edgeSlope);

    /* ---- 1. momentum: new face fluxes ---- */
    const face = (q: number, a: number, b: number): number => {
      // flux positive from cell a to cell b
      if (wall[a] || wall[b]) return 0;
      const ha = h[a];
      const hb = h[b];
      if (ha <= 0 && hb <= 0) return 0;
      const ea = z[a] + ha;
      const eb = z[b] + hb;
      const hf = Math.max(ea, eb) - Math.max(z[a], z[b]);
      if (hf <= 1e-4) return 0;
      const s = (eb - ea) / dx;
      return (q - gdt * hf * s) / (1 + (gdt * n2 * Math.abs(q)) / Math.pow(hf, 7 / 3));
    };
    const edge = (k: number) => {
      // free outflow at the boundary, Manning normal depth on a gentle slope
      const hk = h[k];
      return hk > 1e-4 && !wall[k] ? (Math.pow(hk, 5 / 3) * se) / this.inp.manning : 0;
    };

    if (this.bi1 < this.bi0) {
      this.t += dt;
      this.lastDt = dt;
      return dt;
    }
    // work box: the active box grown by one cell, where water can reach this step
    const I0 = Math.max(0, this.bi0 - 1), I1 = Math.min(nx - 1, this.bi1 + 1);
    const J0 = Math.max(0, this.bj0 - 1), J1 = Math.min(ny - 1, this.bj1 + 1);

    for (let j = J0; j <= J1; j++) {
      const row = j * nx;
      const fr = j * (nx + 1);
      if (I0 === 0) qx[fr] = -edge(row); // left edge: outflow is negative (towards -x)
      for (let i = Math.max(1, I0); i <= Math.min(nx - 1, I1 + 1); i++) qx[fr + i] = face(qx[fr + i], row + i - 1, row + i);
      if (I1 === nx - 1) qx[fr + nx] = edge(row + nx - 1);
    }
    if (J0 === 0) for (let i = I0; i <= I1; i++) qy[i] = -edge(i);
    for (let j = Math.max(1, J0); j <= Math.min(ny - 1, J1 + 1); j++) {
      for (let i = I0; i <= I1; i++) {
        const f = j * nx + i;
        qy[f] = face(qy[f], (j - 1) * nx + i, j * nx + i);
      }
    }
    if (J1 === ny - 1) for (let i = I0; i <= I1; i++) qy[ny * nx + i] = edge((ny - 1) * nx + i);

    /* ---- 2. limiter: never take more water out of a cell than it holds ---- */
    for (let j = J0; j <= J1; j++) {
      for (let i = I0; i <= I1; i++) {
        const k = j * nx + i;
        const l = qx[j * (nx + 1) + i];
        const r = qx[j * (nx + 1) + i + 1];
        const u = qy[j * nx + i];
        const d = qy[(j + 1) * nx + i];
        out[k] = (Math.max(0, -l) + Math.max(0, r) + Math.max(0, -u) + Math.max(0, d)) * dt / dx;
      }
    }
    const scale = (k: number) => (out[k] > h[k] && out[k] > 0 ? h[k] / out[k] : 1);
    for (let j = J0; j <= J1; j++) {
      for (let i = I0; i <= I1 + 1; i++) {
        const f = j * (nx + 1) + i;
        const q = qx[f];
        if (q > 0 && i - 1 >= I0) qx[f] = q * scale(j * nx + i - 1);
        else if (q < 0 && i < nx && i <= I1) qx[f] = q * scale(j * nx + i);
      }
    }
    for (let j = J0; j <= J1 + 1; j++) {
      for (let i = I0; i <= I1; i++) {
        const f = j * nx + i;
        const q = qy[f];
        if (q > 0 && j > 0 && j - 1 >= J0) qy[f] = q * scale((j - 1) * nx + i);
        else if (q < 0 && j < ny && j <= J1) qy[f] = q * scale(j * nx + i);
      }
    }

    /* ---- 3. continuity: update depths, add rain ---- */
    const { gross, net } = this.rainDepth(this.t, this.t + dt);
    const mask = this.inp.rainMask;
    const k2 = dt / dx;
    let wi0 = this.bi0, wi1 = this.bi1, wj0 = this.bj0, wj1 = this.bj1;
    for (let j = J0; j <= J1; j++) {
      for (let i = I0; i <= I1; i++) {
        const k = j * nx + i;
        if (wall[k]) continue;
        const l = qx[j * (nx + 1) + i];
        const r = qx[j * (nx + 1) + i + 1];
        const u = qy[j * nx + i];
        const d = qy[(j + 1) * nx + i];
        let v = h[k] + k2 * (l - r + u - d);
        if (net > 0 && mask[k]) v += net;
        h[k] = v > 0 ? v : 0;
        if (v > 0) {
          if (i < wi0) wi0 = i;
          if (i > wi1) wi1 = i;
          if (j < wj0) wj0 = j;
          if (j > wj1) wj1 = j;
        }
      }
    }
    this.bi0 = wi0; this.bi1 = wi1; this.bj0 = wj0; this.bj1 = wj1;
    // outflow across the four edges
    let o = 0;
    for (let j = 0; j < ny; j++) o += Math.max(0, -qx[j * (nx + 1)]) + Math.max(0, qx[j * (nx + 1) + nx]);
    for (let i = 0; i < nx; i++) o += Math.max(0, -qy[i]) + Math.max(0, qy[ny * nx + i]);
    this.outVol += o * dt * dx;
    this.rainVol += gross * this.rainCells * dx * dx;
    this.effVol += net * this.rainCells * dx * dx;

    this.t += dt;
    this.lastDt = dt;
    return dt;
  }

  /** run until time `until` (seconds) */
  runTo(until: number) {
    while (this.t < until - 1e-6) this.step(until - this.t);
  }

  stats(): SimStats {
    const { h, dx, nx, ny, qx, qy } = this;
    let stored = 0;
    let w1 = 0;
    let w3 = 0;
    let maxD = 0;
    let maxK = -1;
    let maxS = 0;
    for (let k = 0; k < h.length; k++) {
      const v = h[k];
      stored += v;
      if (v > 0.01) w1++;
      if (v > 0.03) w3++;
      if (v > maxD) {
        maxD = v;
        maxK = k;
      }
      if (v > 0.03) {
        const j = (k / nx) | 0;
        const i = k - j * nx;
        const u = 0.5 * (qx[j * (nx + 1) + i] + qx[j * (nx + 1) + i + 1]) / v;
        const w = 0.5 * (qy[j * nx + i] + qy[(j + 1) * nx + i]) / v;
        const s = Math.hypot(u, w);
        if (s > maxS) maxS = s;
      }
    }
    void ny;
    return {
      t: this.t,
      rainVolume: this.rainVol,
      effectiveRainVolume: this.effVol,
      storedVolume: stored * dx * dx,
      outflowVolume: this.outVol,
      wetCells1cm: w1,
      wetCells3cm: w3,
      maxDepth: maxD,
      maxDepthCell: maxK,
      maxSpeed: maxS,
      dt: this.lastDt,
    };
  }

  /** depth-averaged velocity [east, south] at a cell, m/s (0 if dry) */
  velocity(k: number): [number, number] {
    const { nx, h, qx, qy } = this;
    const v = h[k];
    if (v <= 0.01) return [0, 0];
    const j = (k / nx) | 0;
    const i = k - j * nx;
    return [
      (0.5 * (qx[j * (nx + 1) + i] + qx[j * (nx + 1) + i + 1])) / v,
      (0.5 * (qy[j * nx + i] + qy[(j + 1) * nx + i])) / v,
    ];
  }
}

/** Connected pools of water deeper than `minDepth`, largest volume first. */
export function findPonds(h: Float32Array, nx: number, ny: number, dx: number, minDepth = 0.03, top = 5) {
  const label = new Int32Array(nx * ny).fill(-1);
  const ponds: { cells: number; volume: number; maxDepth: number; maxCell: number; cx: number; cy: number }[] = [];
  const stack: number[] = [];
  for (let s = 0; s < h.length; s++) {
    if (label[s] !== -1 || h[s] <= minDepth) continue;
    const id = ponds.length;
    const p = { cells: 0, volume: 0, maxDepth: 0, maxCell: s, cx: 0, cy: 0 };
    let wsum = 0;
    label[s] = id;
    stack.push(s);
    while (stack.length) {
      const k = stack.pop()!;
      const d = h[k];
      const j = (k / nx) | 0;
      const i = k - j * nx;
      p.cells++;
      p.volume += d * dx * dx;
      p.cx += i * d;
      p.cy += j * d;
      wsum += d;
      if (d > p.maxDepth) {
        p.maxDepth = d;
        p.maxCell = k;
      }
      const nb = [i > 0 ? k - 1 : -1, i < nx - 1 ? k + 1 : -1, j > 0 ? k - nx : -1, j < ny - 1 ? k + nx : -1];
      for (const q of nb) {
        if (q >= 0 && label[q] === -1 && h[q] > minDepth) {
          label[q] = id;
          stack.push(q);
        }
      }
    }
    p.cx /= wsum;
    p.cy /= wsum;
    ponds.push(p);
  }
  return ponds.sort((a, b) => b.volume - a.volume).slice(0, top);
}
