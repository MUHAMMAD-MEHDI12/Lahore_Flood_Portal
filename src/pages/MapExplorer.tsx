import { useMemo, useState } from 'react';
import MapView, { BASEMAPS, type BasemapKey } from '../components/MapView';
import LayerPanel from '../components/LayerPanel';
import { Card, ErrorBox, Legend, Loading, PageHeader, StatusBadge } from '../components/ui';
import { useJson, useLayers } from '../lib/data';
import { nf } from '../lib/format';
import type { LayerConfig, RasterMeta } from '../lib/types';

export default function MapExplorer() {
  const { data, error, loading } = useLayers();
  const raster = useJson<RasterMeta>('data/raster/flood_depth_s1.json');

  const [active, setActive] = useState<string[] | null>(null);
  const [opacity, setOpacity] = useState<Record<string, number>>({});
  const [basemap, setBasemap] = useState<BasemapKey>('light');
  const [areaFilter, setAreaFilter] = useState<'all' | 'district' | 'model'>('all');
  const [riskClasses, setRiskClasses] = useState<number[]>([1, 2, 3, 4, 5]);
  const [picked, setPicked] = useState<{ layer: LayerConfig; props: Record<string, unknown> } | null>(
    null,
  );

  const layers = data?.layers ?? [];
  const current = active ?? layers.filter((l) => l.defaultOn).map((l) => l.id);

  const riskOn = current.includes('hazard_risk_grid');
  const classFilter = useMemo(
    () => (riskOn ? { field: 'risk_class', values: riskClasses } : null),
    [riskOn, riskClasses],
  );

  const fitTo = areaFilter === 'district' ? 'district' : areaFilter === 'model' ? 'model_area' : undefined;

  if (loading) return <Loading what="the layer registry" />;
  if (error) return <ErrorBox message={error} />;

  return (
    <>
      <PageHeader
        title="Map Explorer"
        intro="Switch layers on and off, set opacity, click a feature for its attributes, measure a distance or area, and export what you see as a PNG. Every layer carries its own data-status badge."
      />

      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card title="Basemap">
            <label htmlFor="basemap" className="sr-only">
              Basemap
            </label>
            <select
              id="basemap"
              value={basemap}
              onChange={(e) => setBasemap(e.target.value as BasemapKey)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm
                         focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              {Object.entries(BASEMAPS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </select>
            <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
              No API key is used. Attribution appears in the map corner.
            </p>
          </Card>

          <Card title="Zoom to area">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', 'Everything'],
                  ['district', 'Lahore district'],
                  ['model', 'Model area'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAreaFilter(k)}
                  className={`btn !py-1 !text-xs ${areaFilter === k ? '!border-brand-700 !bg-brand-50 !text-brand-900' : ''}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </Card>

          {riskOn && (
            <Card title="Filter risk classes" status="demo">
              <div className="space-y-1">
                {[5, 4, 3, 2, 1].map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm text-slate-700">
                    <input
                      type="checkbox"
                      checked={riskClasses.includes(c)}
                      onChange={() =>
                        setRiskClasses((v) =>
                          v.includes(c) ? v.filter((x) => x !== c) : [...v, c].sort(),
                        )
                      }
                      className="h-4 w-4 rounded border-slate-400 text-brand-700 focus:ring-brand-500"
                    />
                    <span
                      aria-hidden="true"
                      className="inline-block h-3 w-4 rounded-sm border border-slate-400"
                      style={{
                        background:
                          (data?.layers.find((l) => l.id === 'hazard_risk_grid')?.classColours ?? {})[
                            String(c)
                          ] ?? '#cbd5e1',
                      }}
                    />
                    Class {c}
                  </label>
                ))}
              </div>
            </Card>
          )}

          <LayerPanel
            layers={layers}
            active={current}
            setActive={setActive}
            opacity={opacity}
            setOpacity={setOpacity}
          />
        </div>

        <div className="space-y-5">
          <MapView
            layers={layers}
            active={current}
            opacity={opacity}
            basemap={basemap}
            height="36rem"
            fitTo={fitTo}
            classFilter={classFilter}
            onFeatureClick={(layer, props) => setPicked({ layer, props })}
            showMeasure
            showCoordinates
            showExport
          />

          <div className="grid gap-5 md:grid-cols-2">
            <Card title="Feature details">
              {!picked ? (
                <p className="text-sm text-slate-500">
                  Click any feature on the map to see its attributes here.
                </p>
              ) : (
                <>
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-800">{picked.layer.name}</p>
                    <StatusBadge status={picked.layer.status} />
                  </div>
                  <dl className="divide-y divide-slate-100 text-sm">
                    {Object.entries(picked.props)
                      .filter(([k]) => !['colour'].includes(k))
                      .map(([k, v]) => (
                        <div key={k} className="flex gap-3 py-1.5">
                          <dt className="w-2/5 shrink-0 text-xs font-medium uppercase tracking-wide text-slate-500">
                            {k.replace(/_/g, ' ')}
                          </dt>
                          <dd className="min-w-0 flex-1 break-words text-slate-800">
                            {v === null || v === undefined || v === '' ? (
                              <span className="text-slate-400">Data not available</span>
                            ) : typeof v === 'number' ? (
                              nf(v, Number.isInteger(v) ? 0 : 3)
                            ) : (
                              String(v)
                            )}
                          </dd>
                        </div>
                      ))}
                  </dl>
                  <button
                    type="button"
                    className="btn mt-3 !py-1 !text-xs"
                    onClick={() => setPicked(null)}
                  >
                    Clear selection
                  </button>
                </>
              )}
            </Card>

            <Card title="Legend">
              <div className="space-y-4">
                {current.includes('flood_depth_s1') && raster.data && (
                  <Legend
                    title="Flood depth (max), feet"
                    items={raster.data.classes.map((c) => ({ colour: c.colour, label: c.label }))}
                  />
                )}
                {riskOn && (
                  <Legend
                    title="Risk class (DEMO)"
                    items={[5, 4, 3, 2, 1].map((c) => ({
                      colour:
                        (layers.find((l) => l.id === 'hazard_risk_grid')?.classColours ?? {})[
                          String(c)
                        ] ?? '#cbd5e1',
                      label: `${c} — ${(layers.find((l) => l.id === 'hazard_risk_grid')?.classLabels ?? {})[String(c)] ?? ''}`,
                    }))}
                  />
                )}
                <Legend
                  title="Other active layers"
                  items={layers
                    .filter(
                      (l) =>
                        current.includes(l.id) &&
                        l.id !== 'flood_depth_s1' &&
                        l.id !== 'hazard_risk_grid',
                    )
                    .map((l) => ({
                      colour: l.style?.fill ?? l.style?.colour ?? l.style?.line ?? '#64748b',
                      label: l.name,
                    }))}
                />
                {current.length === 0 && <p className="text-sm text-slate-500">No layers are on.</p>}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </>
  );
}
