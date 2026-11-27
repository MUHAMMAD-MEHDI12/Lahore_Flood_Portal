import { useMemo, useState } from 'react';
import { StatusBadge } from './ui';
import type { LayerConfig } from '../lib/types';

export default function LayerPanel({
  layers,
  active,
  setActive,
  opacity,
  setOpacity,
  search = true,
}: {
  layers: LayerConfig[];
  active: string[];
  setActive: (ids: string[]) => void;
  opacity: Record<string, number>;
  setOpacity: (o: Record<string, number>) => void;
  search?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const groups = useMemo(() => {
    const listable = layers.filter((l) => l.type !== 'raster-dem');
    const filtered = q.trim()
      ? listable.filter(
          (l) =>
            l.name.toLowerCase().includes(q.toLowerCase()) ||
            l.group.toLowerCase().includes(q.toLowerCase()),
        )
      : listable;
    const map = new Map<string, LayerConfig[]>();
    filtered.forEach((l) => map.set(l.group, [...(map.get(l.group) ?? []), l]));
    return Array.from(map.entries());
  }, [layers, q]);

  const toggle = (id: string) =>
    setActive(active.includes(id) ? active.filter((x) => x !== id) : [...active, id]);

  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="card-title">Layers</h2>
        <button
          type="button"
          className="text-xs text-brand-700 underline underline-offset-2 hover:text-brand-900"
          onClick={() => setActive([])}
          disabled={active.length === 0}
        >
          Clear all
        </button>
      </div>

      {search && (
        <div className="mb-3">
          <label htmlFor="layer-search" className="sr-only">
            Search layers
          </label>
          <input
            id="layer-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search layers…"
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm
                       focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
        </div>
      )}

      {groups.length === 0 && <p className="text-sm text-slate-500">No layers match that search.</p>}

      <div className="space-y-4">
        {groups.map(([group, items]) => (
          <div key={group}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              {group}
            </p>
            <ul className="space-y-1.5">
              {items.map((l) => {
                const on = active.includes(l.id);
                const pending = l.available === false;
                return (
                  <li key={l.id} className="rounded border border-slate-200">
                    <div className="flex items-start gap-2 p-2">
                      <input
                        id={`lyr-${l.id}`}
                        type="checkbox"
                        checked={on && !pending}
                        disabled={pending}
                        onChange={() => toggle(l.id)}
                        className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-400 text-brand-700
                                   focus:ring-brand-500"
                      />
                      <div className="min-w-0 flex-1">
                        <label
                          htmlFor={`lyr-${l.id}`}
                          className={`block text-sm leading-snug ${pending ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer text-slate-800'}`}
                        >
                          {l.name}
                        </label>
                        {pending && (
                          <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                            Data not supplied yet. It will switch on automatically once the file
                            is added.
                          </p>
                        )}
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={l.status} />
                          <button
                            type="button"
                            className="text-[11px] text-slate-500 underline underline-offset-2 hover:text-slate-800"
                            aria-expanded={open === l.id}
                            onClick={() => setOpen(open === l.id ? null : l.id)}
                          >
                            {open === l.id ? 'Hide details' : 'Details'}
                          </button>
                        </div>
                      </div>
                    </div>

                    {on && !pending && (
                      <div className="flex items-center gap-2 border-t border-slate-100 px-2 py-1.5">
                        <label htmlFor={`op-${l.id}`} className="text-[11px] text-slate-500">
                          Opacity
                        </label>
                        <input
                          id={`op-${l.id}`}
                          type="range"
                          min={10}
                          max={100}
                          step={5}
                          value={Math.round((opacity[l.id] ?? 1) * 100)}
                          onChange={(e) =>
                            setOpacity({ ...opacity, [l.id]: Number(e.target.value) / 100 })
                          }
                          className="h-1 flex-1 accent-brand-700"
                        />
                        <span className="w-9 text-right text-[11px] tabular-nums text-slate-500">
                          {Math.round((opacity[l.id] ?? 1) * 100)}%
                        </span>
                      </div>
                    )}

                    {open === l.id && (
                      <dl className="space-y-1 border-t border-slate-100 bg-slate-50 px-2 py-2 text-[11px] leading-relaxed text-slate-600">
                        <div>
                          <dt className="inline font-semibold">Source: </dt>
                          <dd className="inline">{l.source}</dd>
                        </div>
                        <div>
                          <dt className="inline font-semibold">Data date: </dt>
                          <dd className="inline">{l.data_date ?? 'Data not available'}</dd>
                        </div>
                        <div>
                          <dt className="inline font-semibold">CRS: </dt>
                          <dd className="inline">{l.crs}</dd>
                        </div>
                        {l.units && (
                          <div>
                            <dt className="inline font-semibold">Units: </dt>
                            <dd className="inline">{l.units}</dd>
                          </div>
                        )}
                        {l.area_km2 !== undefined && (
                          <div>
                            <dt className="inline font-semibold">Mapped area: </dt>
                            <dd className="inline">{l.area_km2.toLocaleString('en-GB')} km²</dd>
                          </div>
                        )}
                        {l.area_caveat && <p className="text-amber-800">{l.area_caveat}</p>}
                        <div>
                          <dt className="inline font-semibold">File: </dt>
                          <dd className="inline font-mono">{l.path}</dd>
                        </div>
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
