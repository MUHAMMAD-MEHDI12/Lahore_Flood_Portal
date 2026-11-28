import { useEffect, useState } from 'react';
import { fetchJson } from '../lib/data';
import type { StormDef, StormStats } from './frames';

interface AreasLite { areas: { level: string; people_flooded?: number | null }[]; tehsils: { people_flooded: number }[] }

export interface CompareState { a: string; b: string; showMap: boolean }

const peak = (s: StormStats, k: 'flooded15_km2' | 'deep50_km2' | 'deepest_m' | 'built15_km2') => Math.max(...s.frames.map((f) => Number(f[k] ?? 0)));

/** Sir's request: compare two scenarios and see the difference — numbers and a map. */
export default function CompareTab({ storms, build, value, onChange }: { storms: StormDef[]; build: string; value: CompareState; onChange: (v: CompareState) => void }) {
  const ready = storms.filter((s) => s.has_results);
  const [data, setData] = useState<Record<string, { st: StormStats; ar: AreasLite | null }>>({});
  useEffect(() => {
    for (const id of [value.a, value.b]) {
      if (!id || data[id]) continue;
      Promise.all([
        fetchJson<StormStats>(`data/storms/${id}/stats.json?b=${build}`),
        fetchJson<AreasLite>(`data/storms/${id}/areas.json?b=${build}`).catch(() => null),
      ]).then(([st, ar]) => setData((d) => ({ ...d, [id]: { st, ar } }))).catch(() => {});
    }
  }, [value.a, value.b, build, data]);
  const A = data[value.a], B = data[value.b];
  const name = (id: string) => ready.find((s) => s.id === id)?.name ?? id;
  const rows: [string, (x: { st: StormStats; ar: AreasLite | null }) => number, number][] = [
    ['Rain (mm)', (x) => x.st.storm.total_mm, 1],
    ['Flooded ≥ 15 cm, peak (km²)', (x) => peak(x.st, 'flooded15_km2'), 1],
    ['Built-up ground ≥ 15 cm (km²)', (x) => peak(x.st, 'built15_km2'), 1],
    ['Deep water ≥ 50 cm (km²)', (x) => peak(x.st, 'deep50_km2'), 2],
    ['Deepest point (m)', (x) => peak(x.st, 'deepest_m'), 1],
    ['Severe localities', (x) => x.ar?.areas.filter((a) => a.level === 'severe').length ?? NaN, 0],
    ['People where it floods', (x) => x.ar?.tehsils.reduce((s, t) => s + t.people_flooded, 0) ?? NaN, 0],
  ];
  const sel = (k: 'a' | 'b') => (
    <select value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-1 py-0.5 text-[11px]">
      {ready.map((s) => <option key={s.id} value={s.id}>{s.name}{s.rp ? ` (1 in ${s.rp})` : ''} — {s.total_mm} mm</option>)}
    </select>
  );
  return (
    <div className="mt-2 space-y-1.5 rounded border border-slate-200 p-2 text-[11px]">
      <p className="font-medium text-slate-800">Compare two scenarios</p>
      <label className="block">A {sel('a')}</label>
      <label className="block">B {sel('b')}</label>
      {A && B ? (
        <table className="w-full">
          <thead><tr className="text-[10px] text-slate-500"><th className="text-left font-normal" /><th className="font-normal">A</th><th className="font-normal">B</th><th className="font-normal">B − A</th></tr></thead>
          <tbody>
            {rows.map(([l, f, dp]) => {
              const a = f(A), b = f(B);
              const d = b - a;
              const fmt = (v: number) => (Number.isFinite(v) ? v.toLocaleString(undefined, { maximumFractionDigits: dp, minimumFractionDigits: dp }) : '—');
              return (
                <tr key={l} className="border-t border-slate-100">
                  <td className="py-0.5 pr-1 text-slate-600">{l}</td>
                  <td className="text-right">{fmt(a)}</td>
                  <td className="text-right">{fmt(b)}</td>
                  <td className={`text-right font-medium ${d > 0 ? 'text-red-700' : d < 0 ? 'text-blue-700' : 'text-slate-500'}`}>{Number.isFinite(d) ? (d > 0 ? '+' : '') + fmt(d) : '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p className="text-slate-500">Loading…</p>}
      <label className="flex items-center gap-1.5">
        <input type="checkbox" checked={value.showMap} onChange={(e) => onChange({ ...value, showMap: e.target.checked })} />
        Show the difference on the map (maximum depth): <span className="text-red-700">red = deeper in B</span>, <span className="text-blue-700">blue = deeper in A</span>
      </label>
      {value.showMap && <p className="text-[10px] text-slate-500">Showing {name(value.b)} minus {name(value.a)}. Differences under 5 cm are not drawn.</p>}
    </div>
  );
}
