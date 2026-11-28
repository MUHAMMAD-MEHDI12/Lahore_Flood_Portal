import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';

export const NAV = [
  { to: '/', label: 'Storm view (city-wide)', end: true },
  { to: '/map', label: 'Map & rain test' },
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/scenarios', label: 'Scenario Lab' },
  { to: '/river-rainfall', label: 'River & Rainfall' },
  { to: '/flood-extent', label: 'Flood Extent' },
  { to: '/risk', label: 'Hazard, Vulnerability & Risk' },
  { to: '/impact', label: 'Impact' },
  { to: '/urban-flooding', label: 'Urban Flooding' },
  { to: '/emergency', label: 'Emergency Response' },
  { to: '/historical', label: 'Historical Floods' },
  { to: '/preparedness', label: 'Preparedness' },
  { to: '/reports', label: 'Reports & Data' },
  { to: '/methodology', label: 'About & Methodology' },
];

export default function Layout() {
  const [open, setOpen] = useState(false);

  const link = ({ isActive }: { isActive: boolean }) =>
    `block rounded px-3 py-2 text-sm transition ${
      isActive
        ? 'bg-brand-700 font-medium text-white'
        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
    }`;

  return (
    <div className="min-h-full">
      <a href="#main" className="skip-link">
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[110rem] items-center gap-3 px-4 py-3">
          <button
            type="button"
            className="btn !px-2 lg:hidden"
            aria-expanded={open}
            aria-controls="sidenav"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="sr-only">Toggle navigation</span>
            <span aria-hidden="true">☰</span>
          </button>

          <div className="min-w-0">
            <p className="truncate text-base font-semibold leading-tight text-brand-900">
              Lahore Flood Susceptibility Atlas
            </p>
            <p className="truncate text-xs text-slate-500">
              Scenario explorer — not a forecast or early-warning system
            </p>
          </div>

          <span className="ml-auto hidden rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-800 sm:inline-block">
            PHASE 1 — contains DEMO DATA
          </span>
        </div>
      </header>

      <div className="mx-auto flex max-w-[110rem] gap-6 px-4 py-6">
        <nav
          id="sidenav"
          aria-label="Sections"
          className={`${open ? 'block' : 'hidden'} w-full shrink-0 lg:block lg:w-64`}
        >
          <ul className="space-y-0.5 lg:sticky lg:top-20">
            {NAV.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} end={n.end} className={link} onClick={() => setOpen(false)}>
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <main id="main" className={`${open ? 'hidden' : 'block'} min-w-0 flex-1 lg:block`}>
          <Outlet />
        </main>
      </div>

      <footer className="mt-10 border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-[110rem] px-4 py-5 text-xs leading-relaxed text-slate-500">
          <p className="font-semibold text-slate-600">Lahore Flood Susceptibility Atlas — Phase 1</p>
          <p className="mt-1">
            An independent student research project. Not affiliated with, endorsed by, or approved
            by any government department or agency. No government logo is used. This portal does not
            issue forecasts, warnings or evacuation advice.
          </p>
          <p className="mt-1">
            Terrain: GEM-15 (© Google, CC-BY 4.0 — “This dataset is produced by Google”). Land cover:
            ESA WorldCover. Soil: ISRIC SoilGrids. Basemaps: © OpenStreetMap contributors, Esri. Flood depth: own HEC-RAS 7.0.2 model run.
          </p>
        </div>
      </footer>
    </div>
  );
}
