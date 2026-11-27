import type { ReactNode } from 'react';
import { statusMeta } from '../lib/format';
import type { DataStatus } from '../lib/types';

export function StatusBadge({ status, full = false }: { status: DataStatus; full?: boolean }) {
  const m = statusMeta[status] ?? statusMeta.demo;
  return (
    <span
      className={`inline-block rounded border px-1.5 py-0.5 text-[11px] font-semibold ${m.cls}`}
      title={m.label}
    >
      {full ? m.label : m.short}
    </span>
  );
}

export function PageHeader({
  title,
  intro,
  status,
  children,
}: {
  title: string;
  intro?: string;
  status?: DataStatus;
  children?: ReactNode;
}) {
  return (
    <header className="mb-6 border-b border-slate-200 pb-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">{title}</h1>
        {status && <StatusBadge status={status} full />}
      </div>
      {intro && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-600">{intro}</p>}
      {children}
    </header>
  );
}

export function Card({
  title,
  status,
  children,
  className = '',
  actions,
}: {
  title?: string;
  status?: DataStatus;
  children: ReactNode;
  className?: string;
  actions?: ReactNode;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || status || actions) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {title && <h2 className="card-title">{title}</h2>}
            {status && <StatusBadge status={status} />}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatCard({
  label,
  value,
  unit,
  sub,
  status,
}: {
  label: string;
  value: string | number | null;
  unit?: string;
  sub?: string;
  status?: DataStatus;
}) {
  const missing = value === null || value === undefined || value === '';
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
        {status && <StatusBadge status={status} />}
      </div>
      {missing ? (
        <p className="mt-2 text-sm font-medium text-slate-400">Data not available</p>
      ) : (
        <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">
          {value}
          {unit && <span className="ml-1 text-sm font-normal text-slate-500">{unit}</span>}
        </p>
      )}
      {sub && <p className="mt-1 text-xs leading-snug text-slate-500">{sub}</p>}
    </div>
  );
}

export function SourceNote({
  source,
  date,
  status,
  extra,
}: {
  source: string;
  date?: string | null;
  status?: DataStatus;
  extra?: string;
}) {
  return (
    <p className="mt-3 border-t border-slate-100 pt-2 text-xs leading-relaxed text-slate-500">
      <span className="font-semibold">Source:</span> {source}
      {date ? ` · ${date}` : ''}
      {status ? ' · ' : ''}
      {status && <StatusBadge status={status} />}
      {extra && <span className="mt-1 block text-slate-500">{extra}</span>}
    </p>
  );
}

export function NotAvailable({ what, why }: { what: string; why?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-5 text-center">
      <p className="text-sm font-semibold text-slate-600">Data not available</p>
      <p className="mt-1 text-sm text-slate-600">{what}</p>
      {why && <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-slate-500">{why}</p>}
    </div>
  );
}

export function DemoBanner({ children }: { children?: ReactNode }) {
  return (
    <div className="mb-5 flex items-start gap-3 rounded-lg border border-rose-300 bg-rose-50 p-3">
      <span aria-hidden="true" className="mt-0.5 text-lg leading-none text-rose-700">
        &#9888;
      </span>
      <div className="text-sm text-rose-900">
        <p className="font-semibold">DEMO DATA — NOT FOR REAL USE</p>
        <p className="mt-0.5 leading-relaxed">
          {children ??
            'The figures and locations on this page are placeholders that exist only to prove the interface works. They are not observed, official or modelled. Do not quote them.'}
        </p>
      </div>
    </div>
  );
}

export function UpperBoundBanner() {
  return (
    <div className="mb-5 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3">
      <span aria-hidden="true" className="mt-0.5 text-lg leading-none text-amber-700">
        &#9888;
      </span>
      <div className="text-sm text-amber-900">
        <p className="font-semibold">These model figures are an upper bound</p>
        <p className="mt-0.5 leading-relaxed">
          Scenario S1 was run with no infiltration and no drainage, so every millimetre of rain
          became runoff. Real flooding will be smaller. The infiltration layer (curve number 84.9)
          is prepared but not yet applied.
        </p>
      </div>
    </div>
  );
}

export function Loading({ what = 'data' }: { what?: string }) {
  return (
    <div className="flex items-center gap-2 p-6 text-sm text-slate-500" role="status">
      <span className="h-3 w-3 animate-pulse rounded-full bg-brand-400" aria-hidden="true" />
      Loading {what}…
    </div>
  );
}

export function ErrorBox({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-rose-300 bg-rose-50 p-4" role="alert">
      <p className="text-sm font-semibold text-rose-900">Could not load this data</p>
      <p className="mt-1 break-words font-mono text-xs text-rose-800">{message}</p>
      <p className="mt-2 text-xs text-rose-800">
        If you are running a local build, check that the file exists under <code>public/data/</code>{' '}
        and that <code>npm run validate</code> passes.
      </p>
    </div>
  );
}

export function Table({
  columns,
  rows,
  numeric = [],
  caption,
}: {
  columns: string[];
  rows: (string | number | null | ReactNode)[][];
  numeric?: number[];
  caption?: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[32rem] border-collapse">
        {caption && <caption className="pb-2 text-left text-xs text-slate-500">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c} scope="col" className={`th ${numeric.includes(i) ? 'text-right' : ''}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className="hover:bg-slate-50">
              {r.map((cell, ci) => (
                <td key={ci} className={`td ${numeric.includes(ci) ? 'num' : ''}`}>
                  {cell === null || cell === undefined || cell === '' ? (
                    <span className="text-slate-400">Data not available</span>
                  ) : (
                    cell
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Legend({
  items,
  title,
}: {
  items: { colour: string; label: string; pattern?: boolean }[];
  title?: string;
}) {
  return (
    <div>
      {title && <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</p>}
      <ul className="space-y-1">
        {items.map((it) => (
          <li key={it.label} className="flex items-center gap-2 text-xs text-slate-700">
            <span
              aria-hidden="true"
              className="inline-block h-3 w-4 shrink-0 rounded-sm border border-slate-400"
              style={{ background: it.colour }}
            />
            <span>{it.label}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
