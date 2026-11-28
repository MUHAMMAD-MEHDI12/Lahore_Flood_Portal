/**
 * Physics checks for the browser flood solver. Each test builds a small synthetic
 * terrain whose correct answer is known, runs the solver and checks it.
 */
import { describe, expect, it } from 'vitest';
import { findPonds, LocalInertial, scsQ } from '../sim/localInertial';

const grid = (nx: number, ny: number, f: (i: number, j: number) => number) => {
  const z = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) z[j * nx + i] = f(i, j);
  return z;
};
const all = (n: number) => new Uint8Array(n).fill(1);

const balance = (s: LocalInertial) => {
  const st = s.stats();
  return Math.abs(st.effectiveRainVolume - st.storedVolume - st.outflowVolume) / Math.max(st.effectiveRainVolume, 1e-9);
};

describe('local-inertial flood solver', () => {
  it('flat ground: rain stays where it falls, depth = rainfall', () => {
    const nx = 40, ny = 40;
    // a raised rim around a flat floor, so nothing can leave through the edge
    const z = grid(nx, ny, (i, j) => (i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ? 110 : 100));
    const mask = grid(nx, ny, (i, j) => (i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ? 0 : 1));
    const s = new LocalInertial({ nx, ny, dx: 15, z, rainMask: Uint8Array.from(mask), rainMm: 30, rainSeconds: 7200, cn: null, manning: 0.06, totalSeconds: 7200 });
    s.runTo(7200);
    const mid = s.h[20 * nx + 20];
    expect(mid).toBeCloseTo(0.03, 4);
    expect(balance(s)).toBeLessThan(1e-4);
  });

  it('bowl: water collects at the lowest point, and no water is created or lost', () => {
    const nx = 61, ny = 61;
    const z = grid(nx, ny, (i, j) => 100 + 0.002 * ((i - 30) ** 2 + (j - 30) ** 2) + (i === 0 || j === 0 || i === 60 || j === 60 ? 50 : 0));
    const s = new LocalInertial({ nx, ny, dx: 15, z, rainMask: all(nx * ny), rainMm: 30, rainSeconds: 3600, cn: null, manning: 0.06, totalSeconds: 3 * 3600 });
    s.runTo(3 * 3600);
    const centre = s.h[30 * nx + 30];
    const rim = s.h[5 * nx + 30];
    expect(centre).toBeGreaterThan(0.3); // far deeper than the 3 cm that fell
    expect(rim).toBeLessThan(0.01); // the slopes have drained
    expect(balance(s)).toBeLessThan(1e-4);
    const ponds = findPonds(s.h, nx, ny, 15);
    expect(ponds).toHaveLength(1);
    const j = Math.floor(ponds[0].maxCell / nx);
    expect(ponds[0].maxCell - j * nx).toBe(30);
    expect(j).toBe(30);
  });

  it('slope: water runs downhill and never climbs uphill', () => {
    const nx = 80, ny = 20;
    // ground falls from west (i=0) to east, 1 in 200
    const z = grid(nx, ny, (i) => 120 - 0.075 * i);
    // rain only on a strip in the middle
    const mask = Uint8Array.from(grid(nx, ny, (i) => (i >= 30 && i < 40 ? 1 : 0)));
    const s = new LocalInertial({ nx, ny, dx: 15, z, rainMask: mask, rainMm: 30, rainSeconds: 1800, cn: null, manning: 0.06, totalSeconds: 3600 });
    s.runTo(3600);
    let upstream = 0;
    let downstream = 0;
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < 28; i++) upstream += s.h[j * nx + i];
      for (let i = 42; i < nx; i++) downstream += s.h[j * nx + i];
    }
    expect(upstream).toBeLessThan(1e-3); // essentially nothing uphill
    expect(downstream).toBeGreaterThan(0.5); // water has moved downhill
    expect(s.stats().outflowVolume).toBeGreaterThan(0); // and some has left at the low edge
    expect(balance(s)).toBeLessThan(1e-4);
  });

  it('two hollows: water fills the lower one first and spills downhill', () => {
    const nx = 90, ny = 15;
    // high ground on the west, a small hollow at i=30, a bigger, lower hollow at i=65
    const z = grid(nx, ny, (i, j) => {
      let v = 110 - 0.05 * i;
      v -= 0.6 * Math.exp(-((i - 30) ** 2) / 20);
      v -= 1.5 * Math.exp(-((i - 65) ** 2) / 40);
      if (j === 0 || j === ny - 1 || i === 0 || i === nx - 1) v += 20;
      return v;
    });
    const s = new LocalInertial({ nx, ny, dx: 15, z, rainMask: all(nx * ny), rainMm: 60, rainSeconds: 3600, cn: null, manning: 0.06, totalSeconds: 4 * 3600 });
    s.runTo(4 * 3600);
    const mid = 7 * nx;
    expect(s.h[mid + 65]).toBeGreaterThan(s.h[mid + 30]);
    expect(s.h[mid + 65]).toBeGreaterThan(0.5);
    expect(balance(s)).toBeLessThan(1e-4);
  });

  it('SCS losses: CN 90 turns 30 mm of rain into 11.3 mm of runoff, as in the published table', () => {
    expect(scsQ(30, 90)).toBeCloseTo(11.3, 1);
    expect(scsQ(5, 90)).toBe(0); // below the initial abstraction
    const nx = 20, ny = 20;
    const z = grid(nx, ny, (i, j) => (i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ? 110 : 100));
    const mask = Uint8Array.from(grid(nx, ny, (i, j) => (i === 0 || j === 0 || i === nx - 1 || j === ny - 1 ? 0 : 1)));
    const s = new LocalInertial({ nx, ny, dx: 15, z, rainMask: mask, rainMm: 30, rainSeconds: 7200, cn: 90, manning: 0.06, totalSeconds: 7200 });
    s.runTo(7200);
    expect(s.h[10 * nx + 10]).toBeCloseTo(0.0113, 3);
  });
});
