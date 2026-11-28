/// <reference lib="webworker" />
/**
 * Runs the local-inertial solver off the main thread and streams snapshots back,
 * so the map keeps responding and the water can be drawn while it is computed.
 */
import { findPonds, LocalInertial, type SimInput, type SimStats } from './localInertial';

export interface WorkerRequest {
  input: SimInput;
  snapshotSeconds: number;
}

export type WorkerMessage =
  | {
      kind: 'snapshot';
      t: number;
      /** depth, cm */
      depth: Uint16Array;
      /** flow speed, cm/s, capped at 255 */
      speed: Uint8Array;
      stats: SimStats;
      progress: number;
    }
  | {
      kind: 'done';
      ponds: { cells: number; volume: number; maxDepth: number; maxCell: number; cx: number; cy: number }[];
      maxDepth: Uint16Array;
      stats: SimStats;
      seconds: number;
    }
  | { kind: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<WorkerRequest>) => {
  try {
    const { input, snapshotSeconds } = e.data;
    const started = performance.now();
    const sim = new LocalInertial(input);
    const n = input.nx * input.ny;
    const peak = new Uint16Array(n);

    const snap = () => {
      const depth = new Uint16Array(n);
      const speed = new Uint8Array(n);
      for (let k = 0; k < n; k++) {
        const cm = Math.min(65535, Math.round(sim.h[k] * 100));
        depth[k] = cm;
        if (cm > peak[k]) peak[k] = cm;
        if (cm >= 1) {
          const [u, v] = sim.velocity(k);
          speed[k] = Math.min(255, Math.round(Math.hypot(u, v) * 100));
        }
      }
      const msg: WorkerMessage = { kind: 'snapshot', t: sim.t, depth, speed, stats: sim.stats(), progress: sim.t / input.totalSeconds };
      ctx.postMessage(msg, [depth.buffer, speed.buffer]);
    };

    snap();
    for (let t = snapshotSeconds; t <= input.totalSeconds + 1e-6; t += snapshotSeconds) {
      sim.runTo(Math.min(t, input.totalSeconds));
      snap();
    }
    const ponds = findPonds(sim.h, input.nx, input.ny, input.dx, 0.03, 5);
    const done: WorkerMessage = {
      kind: 'done',
      ponds,
      maxDepth: peak,
      stats: sim.stats(),
      seconds: (performance.now() - started) / 1000,
    };
    ctx.postMessage(done, [peak.buffer]);
  } catch (err) {
    ctx.postMessage({ kind: 'error', message: (err as Error).message } satisfies WorkerMessage);
  }
};
