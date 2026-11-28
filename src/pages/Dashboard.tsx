import { Link } from 'react-router-dom';
import MapView from '../components/MapView';
import Chart from '../components/Chart';
import {
  Card,
  ErrorBox,
  Legend,
  Loading,
  PageHeader,
  SourceNote,
  StatCard,
  Table,
  UpperBoundBanner,
} from '../components/ui';
import { useJson, useLayers } from '../lib/data';
import { km2, nf } from '../lib/format';
import type { DepthArea, DischargeSeries, ModelRun, RainfallSeries } from '../lib/schemas';
import type { RasterMeta } from '../lib/types';

export default function Dashboard() {
  const layers = useLayers();
  const run = useJson<ModelRun>('data/real/model_run.json');
  const da = useJson<DepthArea>('data/real/depth_area.json');
  const rain = useJson<RainfallSeries>('data/demo/rainfall_hourly.json');
  const dis = useJson<DischargeSeries>('data/demo/discharge_series.json');
  const raster = useJson<RasterMeta>('data/raster/flood_depth_s1.json');

  if (layers.loading || run.loading || da.loading) return <Loading what="the dashboard" />;
  if (layers.error) return <ErrorBox message={layers.error} />;
  if (run.error) return <ErrorBox message={run.error} />;
  if (da.error) return <ErrorBox message={da.error} />;
  if (!layers.data || !run.data || !da.data) return <ErrorBox message="Dashboard data is empty." />;

  const m = run.data.model;
  const t = (ft: number) => da.data!.thresholds.find((x) => x.ft === ft);
  const peak = dis.data ? Math.max(...dis.data.discharge_cusecs) : null;
  const latest = dis.data ? dis.data.discharge_cusecs[dis.data.discharge_cusecs.length - 1] : null;
  const dayTotal = rain.data ? rain.data.rainfall_mm.reduce((a, b) => a + b, 0) : null;

  const onLayers = layers.data.layers.filter((l) =>
    ['district', 'model_area', 'flood_depth_s1', 'water'].includes(l.id),
  );

  return (
    <>
      <PageHeader
        title="Dashboard"
        intro="Summary of the Lahore pluvial (rain-on-grid) flood model, the depth results it produced, and the river and rainfall panels that still await real data."
      />

      <UpperBoundBanner />

      <section aria-label="Summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Rainfall modelled"
          value={`${m ? run.data.rainfall.total_mm : '—'} mm`}
          sub={`${run.data.rainfall.intensity_mm_per_hr} mm/h for ${run.data.rainfall.duration_hr} h — Scenario ${run.data.rainfall.scenario}`}
          status="verified-model"
        />
        <StatCard
          label="Area deeper than 1 ft"
          value={km2(t(1)?.area_km2)}
          sub={`${nf(t(1)?.pct_of_model_area, 1)}% of the ${nf(m.mesh_area_km2)} km² model area`}
          status="verified-model"
        />
        <StatCard
          label="Maximum depth (model)"
          value={`${nf(run.data.depth.model_cell_max_ft ?? run.data.depth.max_ft, 2)} ft`}
          sub={`${nf(run.data.depth.model_cell_max_m ?? run.data.depth.max_m, 2)} m from the computed cell water surface. RAS Mapper's export shows ${nf(run.data.depth.max_ft, 1)} ft, an interpolation artifact.`}
          status="verified-model"
        />
        <StatCard
          label="Volume accounting error"
          value={`${m.volume_accounting_error_pct}%`}
          sub="HEC-RAS internal water balance — the model conserved water"
          status="verified-model"
        />
      </section>

      <div className="mt-6 grid gap-5 lg:grid-cols-3">
        <Card
          title="Flood depth — Scenario S1"
          status="verified-model"
          className="lg:col-span-2"
          actions={
            <Link
              to="/map"
              className="text-xs text-brand-700 underline underline-offset-2 hover:text-brand-900"
            >
              Open full map
            </Link>
          }
        >
          <MapView
            layers={onLayers}
            active={['flood_depth_s1', 'water', 'district', 'model_area']}
            basemap="light"
            height="26rem"
            fitTo="district"
            showCoordinates
          />
          {raster.data && (
            <div className="mt-3">
              <Legend
                title="Depth (maximum), feet"
                items={raster.data.classes.map((c) => ({ colour: c.colour, label: c.label }))}
              />
            </div>
          )}
          <SourceNote
            source={run.data.source}
            date={run.data.data_date}
            status="verified-model"
            extra="Depth (Max) is the highest level each cell reached at any point during the event, not a single moment in time."
          />
        </Card>

        <div className="space-y-5">
          <Card title="Alerts" status="demo">
            <ul className="space-y-2 text-sm">
              <li className="rounded border border-rose-200 bg-rose-50 p-2.5">
                <p className="font-semibold text-rose-900">No live alert feed is connected</p>
                <p className="mt-0.5 text-xs leading-relaxed text-rose-800">
                  This portal explores scenarios. It does not receive PMD, PDMA or Flood Forecasting
                  Division alerts, and it must not be used for warning purposes.
                </p>
              </li>
              <li className="rounded border border-amber-200 bg-amber-50 p-2.5">
                <p className="font-semibold text-amber-900">Model limitation in force</p>
                <p className="mt-0.5 text-xs leading-relaxed text-amber-800">
                  Infiltration and drainage are not yet in the model, so every depth shown is an
                  upper bound.
                </p>
              </li>
            </ul>
          </Card>

          <Card title="River Ravi status" status="demo">
            <div className="grid grid-cols-2 gap-3">
              <StatCard label="Latest flow (Shahdara)" value={latest ? `${nf(latest)}` : null} unit="cusecs" />
              <StatCard label="14-day peak" value={peak ? `${nf(peak)}` : null} unit="cusecs" />
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-500">
              Placeholder series. Replace with Flood Forecasting Division or Punjab Irrigation
              Department records — see Reports &amp; Data for the file to swap.
            </p>
          </Card>

          <Card title="Rainfall (24 h)" status="demo">
            <StatCard label="Day total" value={dayTotal !== null ? `${nf(dayTotal)}` : null} unit="mm" />
            {rain.data && (
              <Chart
                height={140}
                ariaLabel="Demo hourly rainfall for one day, peaking at 17 mm in the early evening"
                option={{
                  grid: { left: 34, right: 8, top: 10, bottom: 24 },
                  xAxis: { type: 'category', data: rain.data.hours, axisLabel: { interval: 5 } },
                  yAxis: { type: 'value', name: 'mm', nameTextStyle: { fontSize: 10 } },
                  series: [
                    {
                      type: 'bar',
                      data: rain.data.rainfall_mm,
                      itemStyle: { color: '#2563eb', borderRadius: [2, 2, 0, 0] },
                      barMaxWidth: 10,
                    },
                  ],
                }}
              />
            )}
          </Card>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Flooded area by depth threshold" status="verified-model">
          <Table
            columns={['Depth greater than', 'Area', '% of model area', 'Cells']}
            numeric={[1, 2, 3]}
            rows={da.data.thresholds.map((r) => [
              `${r.ft} ft (${nf(r.m, 2)} m)`,
              km2(r.area_km2),
              `${nf(r.pct_of_model_area, 2)}%`,
              nf(r.cells),
            ])}
            caption="Cumulative: each row counts every cell deeper than that threshold, so the rows nest."
          />
          <SourceNote source={da.data.source} date={da.data.data_date} status="verified-model" />
        </Card>

        <Card title="Model setup" status="verified-model">
          <Table
            columns={['Setting', 'Value']}
            rows={[
              ['Software', m.software],
              ['Method', m.method],
              ['Solver', m.solver],
              ['Mesh cells', nf(m.mesh_cells)],
              ['Nominal cell size', `${m.nominal_cell_size_m} m`],
              ['Computation interval', `${m.computation_interval_s} s`],
              ['Terrain', m.terrain],
              ["Manning's n", `${m.manning_n} (uniform)`],
              ['Infiltration', m.infiltration],
              ['Drainage', m.drainage],
              ['Run time', `${m.run_time_min} min`],
            ]}
          />
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Last updated {run.data.data_date}. Layer registry updated {layers.data.updated}.
          </p>
        </Card>
      </div>
    </>
  );
}
