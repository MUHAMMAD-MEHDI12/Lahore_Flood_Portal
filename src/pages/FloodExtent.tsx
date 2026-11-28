import { useState } from 'react';
import Chart from '../components/Chart';
import MapView from '../components/MapView';
import {
  Card,
  ErrorBox,
  Legend,
  Loading,
  NotAvailable,
  PageHeader,
  SourceNote,
  StatCard,
  Table,
  UpperBoundBanner,
} from '../components/ui';
import { useJson, useLayers } from '../lib/data';
import { km2, nf } from '../lib/format';
import type { DepthArea, ModelRun } from '../lib/schemas';
import type { RasterMeta } from '../lib/types';

/** The events this portal can actually show an extent for. */
const EVENTS = [
  {
    id: 's1',
    label: 'Model scenario S1 — 30 mm / 2 h',
    date: '2026-11-21 (model run)',
    kind: 'model' as const,
  },
  {
    id: 'ravi-2025-08',
    label: 'Observed — River Ravi, August 2025',
    date: '2025-08-28 / 2025-08-29',
    kind: 'observed' as const,
  },
];

export default function FloodExtent() {
  const layers = useLayers();
  const da = useJson<DepthArea>('data/real/depth_area.json');
  const run = useJson<ModelRun>('data/real/model_run.json');
  const raster = useJson<RasterMeta>('data/raster/flood_depth_s1.json');

  const [event, setEvent] = useState<string>('s1');
  const [threshold, setThreshold] = useState(1.0);
  const [compare, setCompare] = useState(false);

  if (layers.loading || da.loading || run.loading) return <Loading what="flood extent data" />;
  if (da.error) return <ErrorBox message={da.error} />;
  if (!da.data || !run.data) return <ErrorBox message="Flood extent data is empty." />;

  const ev = EVENTS.find((e) => e.id === event)!;
  const rows = da.data.thresholds.filter((t) => t.ft <= 3);
  const at = da.data.thresholds.reduce((best, t) =>
    Math.abs(t.ft - threshold) < Math.abs(best.ft - threshold) ? t : best,
  );

  const mapLayers = (layers.data?.layers ?? []).filter((l) =>
    ['district', 'model_area', 'flood_depth_s1', 'water', 'builtup'].includes(l.id),
  );

  return (
    <>
      <PageHeader
        title="Flood Extent"
        intro="Flooded area by event and depth threshold. The model scenario has a real extent from this project's own HEC-RAS run; the observed August 2025 extent has not been mapped yet."
      />

      <Card title="Event" className="mb-5">
        <div className="flex flex-wrap items-end gap-4">
          <div>
            <label htmlFor="event" className="mb-1 block text-xs font-medium text-slate-600">
              Select event or scenario
            </label>
            <select
              id="event"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
              className="rounded border border-slate-300 px-2.5 py-1.5 text-sm
                         focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              {EVENTS.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">Date</p>
            <p className="py-1.5 text-sm text-slate-800">{ev.date}</p>
          </div>
          {ev.kind === 'model' && (
            <label className="flex items-center gap-2 py-1.5 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={compare}
                onChange={(e) => setCompare(e.target.checked)}
                className="h-4 w-4 rounded border-slate-400 text-brand-700 focus:ring-brand-500"
              />
              Before / after comparison
            </label>
          )}
        </div>
      </Card>

      {ev.kind === 'observed' ? (
        <NotAvailable
          what="No observed flood extent is published in this portal for the August 2025 Ravi flood."
          why="Mapping an observed extent means processing Sentinel-1 SAR imagery for 28–29 August 2025 and classifying open water against a dry reference date. That work has not been done yet, and drawing an extent by hand would be an invention. The verified discharge figures for the event are on the Historical Floods page."
        />
      ) : (
        <>
          <UpperBoundBanner />

          <section className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Rainfall" value={`${run.data.rainfall.total_mm} mm`} sub={`over ${run.data.rainfall.duration_hr} h`} status="verified-model" />
            <StatCard label={`Area deeper than ${at.ft} ft`} value={km2(at.area_km2)} sub={`${nf(at.pct_of_model_area, 2)}% of the model area`} status="verified-model" />
            <StatCard
              label="Maximum depth (model)"
              value={`${nf(da.data.per_cell?.max_depth.ft ?? da.data.max_depth.ft, 2)} ft`}
              sub={`${nf(da.data.per_cell?.max_depth.m ?? da.data.max_depth.m, 2)} m — RAS Mapper export reads ${nf(da.data.max_depth.ft, 1)} ft (artifact, see below)`}
              status="verified-model"
            />
            <StatCard label="Model area" value={km2(da.data.reference_area_km2, 0)} sub="HEC-RAS mesh" status="verified-model" />
          </section>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card title="Extent map" status="verified-model" className="lg:col-span-2">
              {compare ? (
                <div className="grid gap-3 md:grid-cols-2">
                  <div>
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Before — no rainfall
                    </p>
                    <MapView
                      layers={mapLayers}
                      active={['district', 'water', 'builtup']}
                      basemap="light"
                      height="22rem"
                      fitTo="district"
                    />
                  </div>
                  <div>
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      After — 30 mm in 2 h
                    </p>
                    <MapView
                      layers={mapLayers}
                      active={['district', 'water', 'builtup', 'flood_depth_s1']}
                      basemap="light"
                      height="22rem"
                      fitTo="district"
                    />
                  </div>
                </div>
              ) : (
                <MapView
                  layers={mapLayers}
                  active={['flood_depth_s1', 'water', 'district', 'model_area']}
                  basemap="light"
                  height="30rem"
                  fitTo="district"
                  showCoordinates
                  showExport
                />
              )}
              {raster.data && (
                <div className="mt-3">
                  <Legend
                    title="Depth (maximum), feet"
                    items={raster.data.classes.map((c) => ({ colour: c.colour, label: c.label }))}
                  />
                </div>
              )}
              <SourceNote source={da.data.source} date={da.data.data_date} status="verified-model" />
            </Card>

            <div className="space-y-5">
              <Card title="Depth threshold" status="verified-model">
                <label htmlFor="thr" className="mb-1 block text-xs font-medium text-slate-600">
                  Show area deeper than
                </label>
                <input
                  id="thr"
                  type="range"
                  min={0}
                  max={5}
                  step={1}
                  value={rows.findIndex((r) => r.ft === at.ft)}
                  onChange={(e) => setThreshold(rows[Number(e.target.value)].ft)}
                  className="w-full accent-brand-700"
                />
                <div className="mt-1 flex justify-between text-[10px] text-slate-500">
                  {rows.map((r) => (
                    <span key={r.ft}>{r.ft}</span>
                  ))}
                </div>
                <p className="mt-3 text-2xl font-semibold tabular-nums text-slate-900">
                  {km2(at.area_km2)}
                </p>
                <p className="text-xs text-slate-500">
                  deeper than {at.ft} ft ({nf(at.m, 2)} m) — {nf(at.cells)} cells
                </p>
              </Card>

              <Card title="Timeline">
                <ol className="space-y-2 text-sm">
                  {[
                    ['00:00', 'Rain starts — 15 mm/h'],
                    ['01:00', '15 mm fallen'],
                    ['02:00', 'Rain stops — 30 mm total. The model run ends here.'],
                  ].map(([t, what]) => (
                    <li key={t} className="flex gap-3">
                      <span className="w-12 shrink-0 font-mono text-xs text-slate-500">{t}</span>
                      <span className="text-slate-700">{what}</span>
                    </li>
                  ))}
                </ol>
                <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                  HEC-RAS wrote results every 10 minutes from 00:00 to 02:00; what the water did after
                  the rain stopped was not simulated. Watch the 13 steps play on the{' '}
                  <a href="#/" className="text-brand-700 underline underline-offset-2">Map</a> with
                  “Start animation”.
                </p>
              </Card>
            </div>
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <Card title="Area by depth threshold" status="verified-model">
              <Chart
                height={280}
                ariaLabel="Bar chart of flooded area against depth threshold: 489 square kilometres above 0.1 feet falling to 15 square kilometres above 3 feet"
                option={{
                  grid: { left: 60, right: 20, top: 20, bottom: 48 },
                  xAxis: {
                    type: 'category',
                    data: rows.map((r) => `> ${r.ft} ft`),
                    name: 'Depth threshold',
                    nameLocation: 'middle',
                    nameGap: 30,
                    nameTextStyle: { fontSize: 11 },
                  },
                  yAxis: { type: 'value', name: 'km²', nameTextStyle: { fontSize: 11 } },
                  series: [
                    {
                      type: 'bar',
                      data: rows.map((r) => r.area_km2),
                      itemStyle: { color: '#2563eb', borderRadius: [3, 3, 0, 0] },
                      barMaxWidth: 40,
                      label: { show: true, position: 'top', fontSize: 10, formatter: '{c}' },
                    },
                  ],
                }}
              />
            </Card>

            <Card title="Flooded area by administrative unit">
              <NotAvailable
                what="No tehsil or union-council breakdown can be produced."
                why="The project boundary supplied for Lahore is a single polygon with no attribute fields and no administrative subdivisions. Drawing tehsil boundaries by hand would be an invention. To enable this table, add a real subdivision layer — for example the Pakistan COD-AB boundaries from HDX — as data/boundary/tehsils.geojson, register it in layers.json with stable area_id values, and this table will populate."
              />
            </Card>
          </div>

          <Card title="Full depth–area table" status="verified-model" className="mt-5">
            <Table
              columns={['Depth greater than (ft)', 'Depth (m)', 'Cells', 'Area (km²)', '% of model area']}
              numeric={[0, 1, 2, 3, 4]}
              rows={da.data.thresholds.map((r) => [
                nf(r.ft, 2),
                nf(r.m, 3),
                nf(r.cells),
                nf(r.area_km2, 1),
                nf(r.pct_of_model_area, 2),
              ])}
            />
            <ul className="mt-3 ml-5 list-disc space-y-1 text-xs text-slate-500">
              {da.data.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
            <SourceNote source={da.data.method} date={da.data.data_date} status="verified-model" />
          </Card>

          {da.data.per_cell && (
            <Card title="Two ways to read the same model result" status="verified-model" className="mt-5">
              <p className="mb-3 rounded border border-amber-300 bg-amber-50 p-2.5 text-sm leading-relaxed text-amber-900">
                The table above counts the Depth (Max) raster exported from RAS Mapper. RAS Mapper drew
                it with a <strong>sloping</strong> water surface interpolated between cells, which reads
                deeper than the levels the model actually computed — at its deepest pixels it places the
                water up to 12 m above the cell's computed level, so its 10.74 m maximum is an artifact.
                The second column uses the water surface HEC-RAS computed for each cell (flat within the
                cell, as the 2D solver assumes) and is the more defensible figure.
              </p>
              <Table
                columns={['Depth greater than', 'RAS Mapper export (sloping)', 'Computed cell water surface', 'Difference']}
                numeric={[1, 2, 3]}
                rows={da.data.thresholds.map((r) => {
                  const pc = da.data!.per_cell!.thresholds.find((x) => x.ft === r.ft);
                  return [
                    `${r.ft} ft`,
                    km2(r.area_km2),
                    pc ? km2(pc.area_km2) : null,
                    pc ? `${nf(pc.area_km2 - r.area_km2, 1)} km²` : null,
                  ];
                })}
              />
              <p className="mt-3 text-xs leading-relaxed text-slate-600">
                Maximum depth: {nf(da.data.max_depth.m, 2)} m (RAS Mapper) against{' '}
                {nf(da.data.per_cell.max_depth.m, 2)} m (computed). To reproduce the second column in
                HEC-RAS, set the water-surface rendering in RAS Mapper to <em>Horizontal</em> and export
                Depth (Max) again.
              </p>
              <SourceNote source={da.data.per_cell.source} status="verified-model" extra={da.data.per_cell.method} />
            </Card>
          )}
        </>
      )}
    </>
  );
}
