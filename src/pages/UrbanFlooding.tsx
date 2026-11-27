import { useState } from 'react';
import Chart from '../components/Chart';
import MapView from '../components/MapView';
import {
  Card,
  DemoBanner,
  ErrorBox,
  Loading,
  PageHeader,
  SourceNote,
  StatCard,
  Table,
} from '../components/ui';
import { useJson, useLayers } from '../lib/data';
import { cnWet, nf, scsRunoff, scsRunoffWeighted } from '../lib/format';
import type { Runoff } from '../lib/schemas';

export default function UrbanFlooding() {
  const layers = useLayers();
  const ro = useJson<Runoff>('data/real/runoff.json');
  const [rain, setRain] = useState(30);
  const [wet, setWet] = useState(false);

  if (layers.loading || ro.loading) return <Loading what="urban flooding data" />;
  if (ro.error) return <ErrorBox message={ro.error} />;
  if (!ro.data) return <ErrorBox message="Runoff data is empty." />;

  const URBAN_AREA_KM2 = 552;
  const cnUrban = ro.data.curve_number.mean_urban;
  const cnDistrict = ro.data.curve_number.mean_district;
  const cnU = wet ? cnWet(cnUrban) : cnUrban;

  const qUrban = scsRunoff(rain, cnU);
  const dist = ro.data.curve_number.distribution;
  const qDistrict = scsRunoffWeighted(rain, dist, wet);
  const volMm3 = (qUrban / 1000) * URBAN_AREA_KM2 * 1e6 / 1e6;

  const curve = Array.from({ length: 41 }, (_, i) => i * 2.5);

  const mapLayers = (layers.data?.layers ?? []).filter((l) =>
    ['district', 'builtup', 'water', 'drains', 'pumping_stations', 'waterlogging_hotspots', 'flood_depth_s1'].includes(
      l.id,
    ),
  );

  return (
    <>
      <PageHeader
        title="Urban Flooding"
        intro="Rain-on-grid flooding inside the built-up area, kept deliberately separate from River Ravi flooding. The two have different causes, different timescales and different remedies — mixing them produces a map that answers neither question."
      />

      <Card title="Why this is a separate page" className="mb-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-800">Urban (pluvial) flooding</p>
            <ul className="mt-1.5 ml-4 list-disc space-y-0.5 text-xs leading-relaxed text-slate-600">
              <li>Caused by rain falling on the city itself</li>
              <li>Starts within minutes to an hour</li>
              <li>Shallow but very widespread</li>
              <li>Remedy: drainage capacity, permeable surfaces, storage</li>
              <li className="font-medium text-emerald-700">Modelled in this project (Scenario S1)</li>
            </ul>
          </div>
          <div className="rounded border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-800">Riverine (Ravi) flooding</p>
            <ul className="mt-1.5 ml-4 list-disc space-y-0.5 text-xs leading-relaxed text-slate-600">
              <li>Caused by rain in the upper catchment, days earlier</li>
              <li>Builds over days, forecastable in advance</li>
              <li>Deep, concentrated along the floodplain</li>
              <li>Remedy: embankments, bunds, upstream regulation</li>
              <li className="font-medium text-rose-700">
                NOT yet modelled — the flood bunds are not in the terrain, so any riverine run would
                be wrong
              </li>
            </ul>
          </div>
        </div>
      </Card>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Built-up area" value={nf(URBAN_AREA_KM2)} unit="km²" sub="21.8% of the model area" status="verified" />
        <StatCard label="Mean curve number (urban)" value={nf(cnU, 1)} sub={wet ? 'wet soil, AMC III' : 'average soil, AMC II'} status="verified" />
        <StatCard label={`Runoff from ${rain} mm`} value={nf(qUrban, 1)} unit="mm" sub={`${nf((100 * qUrban) / rain, 0)}% of rainfall`} status="verified" />
        <StatCard label="Runoff volume" value={nf(volMm3, 1)} unit="million m³" sub="over the built-up area" status="verified" />
      </section>

      <div className="mt-5 grid gap-5 lg:grid-cols-3">
        <Card title="Rainfall to runoff" status="verified" className="lg:col-span-2">
          <Chart
            height={320}
            ariaLabel="Line chart of runoff against rainfall for Lahore's built-up area. Runoff stays near zero until about 6 millimetres of rain, then rises steeply, approaching the line where all rainfall becomes runoff."
            option={{
              grid: { left: 60, right: 24, top: 24, bottom: 48 },
              legend: { bottom: 0, itemWidth: 14, itemHeight: 8, textStyle: { fontSize: 11 } },
              xAxis: {
                type: 'value',
                name: 'Rainfall (mm)',
                nameLocation: 'middle',
                nameGap: 28,
                nameTextStyle: { fontSize: 11 },
                max: 100,
              },
              yAxis: { type: 'value', name: 'Runoff (mm)', nameTextStyle: { fontSize: 11 }, max: 100 },
              series: [
                {
                  name: 'If all rain ran off',
                  type: 'line',
                  data: curve.map((p) => [p, p]),
                  showSymbol: false,
                  lineStyle: { color: '#94a3b8', type: 'dashed', width: 1.5 },
                },
                {
                  name: `Built-up (CN ${nf(cnU, 1)})`,
                  type: 'line',
                  data: curve.map((p) => [p, Number(scsRunoff(p, cnU).toFixed(2))]),
                  showSymbol: false,
                  smooth: true,
                  lineStyle: { color: '#ea580c', width: 2.5 },
                  areaStyle: { color: 'rgba(234,88,12,0.08)' },
                },
                {
                  name: `Whole district (area-weighted CN, mean ${nf(cnDistrict, 1)})`,
                  type: 'line',
                  data: curve.map((p) => [p, Number(scsRunoffWeighted(p, dist, wet).toFixed(2))]),
                  showSymbol: false,
                  smooth: true,
                  lineStyle: { color: '#2563eb', width: 2.5 },
                },
                {
                  name: 'Selected rainfall',
                  type: 'line',
                  data: [
                    [rain, 0],
                    [rain, 100],
                  ],
                  showSymbol: false,
                  lineStyle: { color: '#0f172a', width: 1, type: 'dotted' },
                },
              ],
            }}
          />
          <p className="mt-2 text-xs leading-relaxed text-slate-600">
            The curve hugs zero at first — that is the initial abstraction, the first few millimetres
            that soak into roofs, hollows and dry soil and never run off. Once the soil store fills,
            the curve turns and runs parallel to the dashed line: from that point on, almost every
            extra millimetre of rain becomes runoff. This is why tripling the rainfall does not
            triple the runoff — it multiplies it by far more.
          </p>
          <SourceNote source={ro.data.runoff.formula} status="verified" extra={ro.data.runoff.note} />
        </Card>

        <div className="space-y-5">
          <Card title="Scenario">
            <label htmlFor="rain" className="mb-1 block text-xs font-medium text-slate-600">
              Rainfall total: <strong className="tabular-nums">{rain} mm</strong>
            </label>
            <input
              id="rain"
              type="range"
              min={5}
              max={150}
              step={5}
              value={rain}
              onChange={(e) => setRain(Number(e.target.value))}
              className="w-full accent-brand-700"
            />
            <div className="mt-1 flex justify-between text-[10px] text-slate-500">
              <span>5</span>
              <span>150 mm</span>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {[30, 60, 90].map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`btn !py-1 !text-xs ${rain === p ? '!border-brand-700 !bg-brand-50 !text-brand-900' : ''}`}
                  onClick={() => setRain(p)}
                >
                  {p} mm
                </button>
              ))}
            </div>

            <label className="mt-4 flex items-start gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={wet}
                onChange={(e) => setWet(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-400 text-brand-700 focus:ring-brand-500"
              />
              <span>
                Soil already wet
                <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                  AMC III. Raises the urban curve number from {nf(cnUrban, 1)} to{' '}
                  {nf(cnWet(cnUrban), 1)}. Common during the monsoon, when rain falls on ground that
                  is already saturated from earlier days.
                </span>
              </span>
            </label>
          </Card>

          <Card title="At this rainfall" status="verified">
            <Table
              columns={['Area', 'Runoff', '%']}
              numeric={[1, 2]}
              rows={[
                ['Built-up only', `${nf(qUrban, 1)} mm`, `${nf((100 * qUrban) / rain, 0)}%`],
                ['Whole district', `${nf(qDistrict, 1)} mm`, `${nf((100 * qDistrict) / rain, 0)}%`],
              ]}
            />
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              The district figure is lower because 57% of the model area is cropland, which absorbs
              far more. For flooding questions the built-up figure is the one that matters.
            </p>
          </Card>
        </div>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="How much the soil group matters" status="verified">
          <Table
            columns={['If the soil were', 'Built-up CN', 'Runoff from 30 mm', '%']}
            numeric={[1, 2, 3]}
            rows={ro.data.runoff.soil_group_sensitivity_30mm.map((r) => [
              `Group ${r.hsg}`,
              r.cn_builtup,
              `${nf(r.runoff_mm, 1)} mm`,
              `${r.runoff_pct}%`,
            ])}
          />
          <p className="mt-3 text-xs leading-relaxed text-slate-600">
            Lahore is group C (loam: {ro.data.soil.sand_pct.p50}% sand, {ro.data.soil.silt_pct_derived}%
            silt, {ro.data.soil.clay_pct.p50}% clay). Moving one group either way changes the runoff by
            roughly a factor of six across the full range — which is why the soil group was checked
            against data instead of assumed.
          </p>
          <SourceNote source={ro.data.soil.source} date={ro.data.data_date} status="verified" />
        </Card>

        <Card title="Honest limits of this analysis" status="verified">
          <ul className="ml-5 list-disc space-y-1.5 text-sm leading-relaxed text-slate-700">
            {ro.data.runoff.caveats.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
            None of this runoff reduction is in the HEC-RAS result yet. The depth map still assumes
            100% runoff. The curve-number grid (CN_Lahore_HECRAS.tif) has been built and is ready to
            load as an infiltration layer — that is the next modelling step.
          </p>
        </Card>
      </div>

      <DemoBanner>
        The drains, pumping stations and waterlogging hotspots on the map below are placeholders.
        Request the real network and complaint records from WASA Lahore.
      </DemoBanner>

      <Card title="Drainage network and waterlogging hotspots" status="demo">
        <MapView
          layers={mapLayers}
          active={['district', 'builtup', 'water', 'drains', 'pumping_stations', 'waterlogging_hotspots']}
          basemap="light"
          height="28rem"
          fitTo="district"
          showCoordinates
          showExport
        />
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Drainage capacity is the single biggest unknown in this model. An earlier sensitivity test
          showed that at an assumed 15 mm/h drainage capacity, both the 30 mm / 2 h and 60 mm / 4 h
          scenarios flood nothing at all — meaning the assumed capacity, not the model, decides the
          answer. Until the real WASA capacity is known, no drainage is included, and the results are
          reported as an upper bound.
        </p>
      </Card>
    </>
  );
}
