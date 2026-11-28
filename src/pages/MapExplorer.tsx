import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import MapView, {
  BASEMAPS,
  ELEV_RAMP,
  type BasemapKey,
  type TerrainBackground,
} from '../components/MapView';
import LayerPanel from '../components/LayerPanel';
import WaterAnimationPanel from '../components/WaterAnimationPanel';
import RainTestPanel from '../components/RainTestPanel';
import { AreaRain } from '../components/WaterOverlays';
import { useRainTest } from '../sim/useRainTest';
import type { FeatureCollection } from 'geojson';
import { useDepthMaxProbe, useWaterAnimation } from '../lib/waterAnimation';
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
  const [background, setBackground] = useState<TerrainBackground>('hillshade');
  const [terrain3d, setTerrain3d] = useState(false);
  const [exaggeration, setExaggeration] = useState(15);
  const [areaFilter, setAreaFilter] = useState<'all' | 'district' | 'model'>('district');
  const [riskClasses, setRiskClasses] = useState<number[]>([1, 2, 3, 4, 5]);
  const [picked, setPicked] = useState<{ layer: LayerConfig; props: Record<string, unknown> } | null>(
    null,
  );

  const [animOn, setAnimOnRaw] = useState(false);
  const [mapInst, setMapInst] = useState<MlMap | null>(null);
  const anim = useWaterAnimation(animOn);
  const maxProbe = useDepthMaxProbe(true);
  const animLive = animOn && anim.status === 'ready';

  const layers = data?.layers ?? [];
  const test = useRainTest(
    layers.find((l) => l.type === 'raster-dem'),
    'data/boundary/lahore_district.geojson',
  );
  const testLive = (test.status === 'running' || test.status === 'done') && !!test.domain;
  // the S1 animation and the rain test share the map: opening one closes the other
  const setAnimOn = useCallback(
    (v: boolean) => {
      if (v) test.clear();
      setAnimOnRaw(v);
    },
    [test],
  );
  useEffect(() => {
    if (test.drawing || test.ring.length) setAnimOnRaw(false);
  }, [test.drawing, test.ring.length]);

  const canvasOverlay = useMemo(() => {
    if (testLive && test.canvas && test.domain) return { canvas: test.canvas, coordinates: test.domain.coordinates, opacity: 1 };
    if (animLive && anim.canvas && anim.meta) return { canvas: anim.canvas, coordinates: anim.meta.depth_grid.coordinates, opacity: 1 };
    return null;
  }, [testLive, test.canvas, test.domain, animLive, anim.canvas, anim.meta]);

  const shapes = useMemo<FeatureCollection | null>(() => {
    const f: FeatureCollection['features'] = [];
    const r = test.ring;
    if (r.length >= 3 && !test.drawing)
      f.push({ type: 'Feature', properties: { kind: 'area' }, geometry: { type: 'Polygon', coordinates: [[...r, r[0]]] } });
    if (test.drawing && r.length >= 2)
      f.push({ type: 'Feature', properties: { kind: 'path' }, geometry: { type: 'LineString', coordinates: r } });
    if (test.drawing) r.forEach((p) => f.push({ type: 'Feature', properties: { kind: 'vertex' }, geometry: { type: 'Point', coordinates: p } }));
    if (test.status === 'done')
      test.ponds.forEach((p) => f.push({ type: 'Feature', properties: { kind: 'pond', rank: p.rank }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } }));
    return f.length ? { type: 'FeatureCollection', features: f } : null;
  }, [test.ring, test.drawing, test.status, test.ponds]);

  const current =
    active ??
    layers.filter((l) => l.defaultOn && l.type !== 'raster-dem').map((l) => l.id);
  const terrainLayer = layers.find((l) => l.type === 'raster-dem');
  const buildings = layers.find((l) => l.type === 'geojson-extrusion');

  const riskOn = current.includes('hazard_risk_grid');
  const classFilter = useMemo(
    () => (riskOn ? { field: 'risk_class', values: riskClasses } : null),
    [riskOn, riskClasses],
  );

  const fitTo = areaFilter === 'district' ? 'district' : areaFilter === 'model' ? 'model_area' : undefined;

  // an animation or a rain test replaces the static S1 depth layer while it is shown
  const mapActive = animLive || testLive ? current.filter((id) => id !== 'flood_depth_s1') : current;
  const depthShown = animLive || current.includes('flood_depth_s1');

  const probe = useCallback(
    (lng: number, lat: number): string | null => {
      if (testLive) {
        const d = test.depthAt(lng, lat);
        if (d === null) return null;
        const mm = Math.round(test.minute);
        const when = `T+${Math.floor(mm / 60)}:${String(mm % 60).padStart(2, '0')}`;
        if (d < 0.01) return `<div style="font:12px/1.45 Inter,system-ui,sans-serif;padding:8px 10px"><p style="font-weight:600;color:#0f172a">Dry here at ${when}</p><p style="color:#475569">Less than 1 cm of water.</p></div>`;
        return `<div style="font:12px/1.45 Inter,system-ui,sans-serif;padding:8px 10px;min-width:170px">
          <p style="font-weight:600;color:#0c4a6e;margin:0 0 2px">Water depth at ${when}</p>
          <p style="font-size:20px;font-weight:700;color:#0f172a;margin:0">${(d * 3.280839895).toFixed(2)} ft <span style="font-size:12px;font-weight:500;color:#475569">(${d.toFixed(2)} m)</span></p>
          <p style="color:#64748b;font-size:11px;margin:4px 0 0">Your rain test — quick browser model on GEM-15 terrain. No drains or buildings.</p></div>`;
      }
      if (!depthShown) return null;
      const live = animOn && anim.status === 'ready';
      const d = live ? anim.depthAt(lng, lat) : maxProbe(lng, lat);
      if (d === null) return null;
      const when = live && anim.stats ? `at T+${anim.stats.label}` : 'maximum during the event';
      const ft = d * 3.280839895;
      if (d < 0.01) {
        return `<div style="font:12px/1.45 Inter,system-ui,sans-serif;padding:8px 10px"><p style="font-weight:600;color:#0f172a">No standing water</p><p style="color:#475569">Less than 1 cm here (${when}).</p></div>`;
      }
      return `<div style="font:12px/1.45 Inter,system-ui,sans-serif;padding:8px 10px;min-width:170px">
        <p style="font-weight:600;color:#0c4a6e;margin:0 0 2px">Water depth ${when}</p>
        <p style="font-size:20px;font-weight:700;color:#0f172a;margin:0">${ft.toFixed(2)} ft <span style="font-size:12px;font-weight:500;color:#475569">(${d.toFixed(2)} m)</span></p>
        <p style="color:#64748b;font-size:11px;margin:4px 0 0">Scenario S1 model, computed cell water surface. Upper bound — no infiltration or drainage.</p></div>`;
    },
    [depthShown, animOn, anim, maxProbe, testLive, test],
  );

  const onMapClick = useCallback(
    (lng: number, lat: number) => {
      if (!test.drawing) return false;
      test.addPoint(lng, lat);
      return true;
    },
    [test],
  );
  const onMapDblClick = useCallback(() => {
    if (test.drawing && test.ring.length >= 4) test.finishDrawing(true);
  }, [test]);

  if (loading) return <Loading what="the layer registry" />;
  if (error) return <ErrorBox message={error} />;

  return (
    <>
      <PageHeader
        title="Map"
        intro="Flood depth from the HEC-RAS model over the GEM-15 15 m terrain. Play the S1 storm, or draw any area and make it rain there to see where the water runs and collects. Click the water for its depth."
      />

      <div className="grid gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="space-y-5">
          <RainTestPanel test={test} map={mapInst} />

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

          <Card title="Terrain &amp; 3D" status={terrainLayer?.status}>
            <label htmlFor="bg" className="mb-1 block text-xs font-medium text-slate-600">
              GEM-15 background
            </label>
            <select
              id="bg"
              value={background}
              onChange={(e) => setBackground(e.target.value as TerrainBackground)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm
                         focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              <option value="off">Off</option>
              <option value="hillshade">Hillshade (relief)</option>
              <option value="elevation">Elevation colour</option>
              <option value="both">Hillshade + elevation colour</option>
            </select>

            <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={terrain3d}
                onChange={(e) => setTerrain3d(e.target.checked)}
                className="h-4 w-4 rounded border-slate-400 text-brand-700 focus:ring-brand-500"
              />
              3D view
            </label>

            {terrain3d && (
              <div className="mt-2">
                <label htmlFor="exag" className="block text-xs text-slate-600">
                  Vertical exaggeration: <strong className="tabular-nums">{exaggeration}×</strong>
                </label>
                <input
                  id="exag"
                  type="range"
                  min={1}
                  max={40}
                  step={1}
                  value={exaggeration}
                  onChange={(e) => setExaggeration(Number(e.target.value))}
                  className="w-full accent-brand-700"
                />
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  Lahore has only about 25 m of relief across the whole district, so at 1× the 3D
                  surface looks flat. Heights are exaggerated for viewing only. Hold right-click (or
                  Ctrl + drag) to tilt and rotate.
                </p>
              </div>
            )}

            {(background === 'elevation' || background === 'both') && (
              <div className="mt-3">
                <Legend
                  title="Elevation (m, EGM96)"
                  items={ELEV_RAMP.map(([h, c]) => ({ colour: c, label: `${h} m` }))}
                />
              </div>
            )}

            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              GEM-15 v1, 15 m — © Google, CC-BY 4.0, “This dataset is produced by Google”.
              Tilt-corrected against Copernicus GLO-30 (a DEM fusion, not a survey). Flood bunds are
              not in this surface.
            </p>
          </Card>

          {buildings && (
            <Card title="3D buildings" status={buildings.status}>
              {buildings.available === false ? (
                <p className="text-xs leading-relaxed text-slate-600">
                  Building footprints with heights have not been supplied yet. When they arrive, save
                  them as <code>{buildings.path}</code> with a <code>{buildings.heightField}</code>{' '}
                  field in metres, set <code>available</code> to <code>true</code> in{' '}
                  <code>layers.json</code>, and they will rise in 3D automatically.
                </p>
              ) : (
                <p className="text-xs leading-relaxed text-slate-600">
                  Switch on “{buildings.name}” in the layer list and enable 3D view to see heights.
                </p>
              )}
            </Card>
          )}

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
          <WaterAnimationPanel on={animOn} setOn={setAnimOn} anim={anim} />
          <MapView
            layers={layers}
            active={mapActive}
            opacity={opacity}
            basemap={basemap}
            height="72vh"
            fitTo={fitTo}
            background={background}
            terrain3d={terrain3d}
            exaggeration={exaggeration}
            canvasOverlay={canvasOverlay}
            probe={probe}
            onMap={setMapInst}
            onMapClick={onMapClick}
            onMapDblClick={onMapDblClick}
            drawing={test.drawing}
            shapes={shapes}
            overlay={
              test.ring.length >= 3 && !test.drawing ? (
                <AreaRain map={mapInst} ring={test.ring} rateMmH={test.rainRateMmH} enabled={test.raining} />
              ) : null
            }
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
                        l.available !== false &&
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
