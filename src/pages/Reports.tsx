import { useState } from 'react';
import type { FeatureCollection } from 'geojson';
import {
  Card,
  ErrorBox,
  Loading,
  PageHeader,
  StatusBadge,
  Table,
} from '../components/ui';
import { asset, download, fetchJson, toCsv, useJson, useLayers } from '../lib/data';
import { nf } from '../lib/format';
import type { DepthArea, Runoff } from '../lib/schemas';
import type { LayerConfig } from '../lib/types';

type Filter = 'all' | 'verified' | 'demo';

export default function Reports() {
  const layers = useLayers();
  const da = useJson<DepthArea>('data/real/depth_area.json');
  const ro = useJson<Runoff>('data/real/runoff.json');
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  if (layers.loading || da.loading || ro.loading) return <Loading what="the data catalogue" />;
  if (layers.error) return <ErrorBox message={layers.error} />;
  if (!layers.data) return <ErrorBox message="Layer registry is empty." />;

  const shown = layers.data.layers.filter((l) =>
    filter === 'all' ? true : filter === 'demo' ? l.status === 'demo' : l.status !== 'demo',
  );

  const grabGeoJson = async (l: LayerConfig) => {
    setBusy(l.id);
    setNote(null);
    try {
      if (l.type === 'image-raster') {
        window.open(asset(l.path), '_blank', 'noopener');
        setNote(`${l.name}: the raster opened in a new tab — use your browser's save command.`);
        return;
      }
      const fc = await fetchJson<FeatureCollection>(l.path);
      const stamped = {
        ...fc,
        metadata: {
          layer: l.name,
          source: l.source,
          data_date: l.data_date ?? null,
          status: l.status,
          crs: l.crs,
          exported: new Date().toISOString(),
          warning: l.status === 'demo' ? 'DEMO DATA - NOT FOR REAL USE' : undefined,
        },
      };
      download(`${l.id}.geojson`, JSON.stringify(stamped, null, 1), 'application/geo+json');
    } catch (e) {
      setNote(`Could not export ${l.name}: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const grabCsv = async (l: LayerConfig) => {
    setBusy(l.id);
    setNote(null);
    try {
      if (l.type === 'image-raster') {
        setNote(`${l.name} is a raster, so it has no attribute table to export as CSV.`);
        return;
      }
      const fc = await fetchJson<FeatureCollection>(l.path);
      const rows = fc.features.map((f) => ({ ...(f.properties ?? {}) }));
      download(`${l.id}.csv`, toCsv(rows, l.status === 'demo'), 'text/csv');
    } catch (e) {
      setNote(`Could not export ${l.name}: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const exportDepthCsv = () =>
    download(
      'lahore_depth_area_S1.csv',
      toCsv(
        da.data!.thresholds.map((t) => ({
          depth_greater_than_ft: t.ft,
          depth_greater_than_m: t.m,
          cells: t.cells,
          area_km2: t.area_km2,
          pct_of_model_area: t.pct_of_model_area,
          scenario: 'S1 30mm/2h no infiltration no drainage',
          source: da.data!.source,
          data_date: da.data!.data_date,
        })),
        false,
      ),
      'text/csv',
    );

  const exportRunoffCsv = () =>
    download(
      'lahore_runoff_curve_number.csv',
      toCsv(
        [
          ...ro.data!.runoff.district.map((r) => ({ area: 'whole district', soil: 'average (AMC II)', ...r })),
          ...ro.data!.runoff.urban.map((r) => ({ area: 'built-up', soil: 'average (AMC II)', ...r })),
          ...ro.data!.runoff.urban_wet_soil.map((r) => ({ area: 'built-up', soil: 'wet (AMC III)', ...r })),
        ],
        false,
      ),
      'text/csv',
    );

  const exportMetadata = () =>
    download('lfsa_metadata.json', JSON.stringify(layers.data, null, 2), 'application/json');

  return (
    <>
      <PageHeader
        title="Reports &amp; Data"
        intro="Download any layer as GeoJSON or CSV, export the result tables, and read the full metadata record for every dataset in the portal. Demo exports carry the DEMO warning inside the file itself."
      />

      <Card title="Result tables" status="verified-model" className="mb-5">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-primary" onClick={exportDepthCsv}>
            Depth–area table (CSV)
          </button>
          <button type="button" className="btn btn-primary" onClick={exportRunoffCsv}>
            Runoff by rainfall (CSV)
          </button>
          <button type="button" className="btn" onClick={exportMetadata}>
            Full metadata (JSON)
          </button>
          <button type="button" className="btn" onClick={() => window.print()}>
            Print / save as PDF
          </button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          PDF export uses your browser's own print-to-PDF, because this portal runs with no backend
          and no paid service. Choose “Save as PDF” as the destination in the print dialog. A print
          stylesheet hides the navigation so the page prints cleanly.
        </p>
      </Card>

      <Card
        title="Layer catalogue"
        actions={
          <div className="flex gap-1.5">
            {(
              [
                ['all', 'All'],
                ['verified', 'Real data'],
                ['demo', 'Demo only'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`btn !py-1 !text-xs ${filter === k ? '!border-brand-700 !bg-brand-50 !text-brand-900' : ''}`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      >
        {note && (
          <p className="mb-3 rounded border border-slate-300 bg-slate-50 p-2 text-xs text-slate-700">
            {note}
          </p>
        )}
        <Table
          columns={['Layer', 'Group', 'Status', 'Source', 'Data date', 'Area', 'Download']}
          rows={shown.map((l) => [
            <span key={`${l.id}-n`} className="font-medium text-slate-800">
              {l.name}
            </span>,
            l.group,
            <StatusBadge key={`${l.id}-s`} status={l.status} />,
            <span key={`${l.id}-src`} className="block max-w-xs text-xs leading-snug text-slate-600">
              {l.source}
            </span>,
            l.data_date ?? null,
            l.area_km2 !== undefined ? `${nf(l.area_km2, 1)} km²` : null,
            <span key={`${l.id}-dl`} className="flex gap-1.5">
              <button
                type="button"
                className="btn !px-2 !py-0.5 !text-[11px]"
                disabled={busy === l.id}
                onClick={() => void grabGeoJson(l)}
              >
                {l.type === 'image-raster' ? 'PNG' : 'GeoJSON'}
              </button>
              <button
                type="button"
                className="btn !px-2 !py-0.5 !text-[11px]"
                disabled={busy === l.id || l.type === 'image-raster'}
                onClick={() => void grabCsv(l)}
              >
                CSV
              </button>
            </span>,
          ])}
        />
      </Card>

      <Card title="Data status key" className="mt-5">
        <Table
          columns={['Status', 'Meaning']}
          rows={Object.entries(layers.data.status_values).map(([k, v]) => [
            <StatusBadge key={k} status={k as never} full />,
            v,
          ])}
        />
      </Card>

      <Card title="Replacing demo data with real data (Phase 2)" className="mt-5">
        <ol className="ml-5 list-decimal space-y-2 text-sm leading-relaxed text-slate-700">
          <li>
            Put the new file in <code>public/data/</code> — vectors as GeoJSON in EPSG:4326, tables as
            JSON or CSV, rasters as a PNG overlay with a sidecar JSON, or as Cloud Optimized GeoTIFF
            if you later add a tile server.
          </li>
          <li>
            Edit the matching entry in <code>public/data/layers.json</code>: change{' '}
            <code>path</code>, set <code>status</code> to <code>verified</code>, write the real{' '}
            <code>source</code> and a <code>data_date</code>.
          </li>
          <li>
            Give every feature a stable <code>area_id</code> if the layer will be joined to a table.
          </li>
          <li>
            Run <code>npm run validate</code>. It checks required fields, geometry types, that
            coordinates fall inside the Lahore window, and that nothing still claims to be demo data
            while being presented as real.
          </li>
          <li>
            Run <code>npm run build</code> and redeploy. No component code needs changing.
          </li>
        </ol>
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          The required fields for every layer are: <code>id</code>, <code>name</code>,{' '}
          <code>group</code>, <code>path</code>, <code>type</code>, <code>source</code>,{' '}
          <code>status</code>, <code>crs</code>. See <code>DATA_TEMPLATES.md</code> in the repository
          for a blank template of each layer type.
        </p>
      </Card>
    </>
  );
}
