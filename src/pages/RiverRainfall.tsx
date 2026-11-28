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
import { nf } from '../lib/format';
import type { DischargeSeries, HistoricalFloods, RainfallSeries } from '../lib/schemas';

export default function RiverRainfall() {
  const layers = useLayers();
  const dis = useJson<DischargeSeries>('data/demo/discharge_series.json');
  const rain = useJson<RainfallSeries>('data/demo/rainfall_hourly.json');
  const hist = useJson<HistoricalFloods>('data/real/historical_floods.json');

  const [thresholds, setThresholds] = useState<number[] | null>(null);

  if (dis.loading || rain.loading || layers.loading) return <Loading what="river and rainfall data" />;
  if (dis.error) return <ErrorBox message={dis.error} />;
  if (rain.error) return <ErrorBox message={rain.error} />;
  if (!dis.data || !rain.data) return <ErrorBox message="River or rainfall data is empty." />;

  const th = thresholds ?? dis.data.thresholds.map((t) => t.min_cusecs);
  const peak2025 = hist.data?.events.find((e) => e.id === 'ravi-2025-08');

  const gaugeLayers = (layers.data?.layers ?? []).filter((l) =>
    ['district', 'water', 'gauges'].includes(l.id),
  );

  return (
    <>
      <PageHeader
        title="River &amp; Rainfall"
        intro="River Ravi gauge readings and rainfall, with the flood-category thresholds that turn a discharge figure into a category. The series shown are placeholders; the thresholds are editable and are not verified."
      />

      <div className="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
        <b>Riverine flood results — Coming soon.</b> The Ravi flood model is not ready, so no river flood
        depths or extents are shown anywhere in the portal. The charts below are DUMMY inputs that only show
        how the page will work.
      </div>
      <DemoBanner>
        Every discharge and rainfall value on this page is a placeholder. The gauge names (Shahdara,
        Ravi Siphon, Balloki) are real, but their mapped positions are approximate and all readings
        are invented. Replace them with Flood Forecasting Division or Punjab Irrigation Department
        records before quoting anything.
      </DemoBanner>

      {peak2025 && (
        <Card title="Verified reference point — August 2025" status="verified" className="mb-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard
              label="Peak at Shahdara, Aug 2025"
              value={nf(peak2025.peak_discharge_cusecs)}
              unit="cusecs"
              status="verified"
            />
            <StatCard label="Design capacity of the Ravi" value={nf(250000)} unit="cusecs" status="verified" />
            <StatCard label="Previous record (1988)" value={nf(345000)} unit="cusecs" status="verified" />
          </div>
          <SourceNote
            source="Dawn and The Express Tribune, 29 August 2025 — see Historical Floods for the full citations"
            date="2025-08-29"
            status="verified"
            extra="These three numbers are the only verified discharge figures in this portal. Everything else on this page is a placeholder."
          />
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Ravi discharge, last 14 days" status="demo" className="lg:col-span-2">
          <Chart
            height={320}
            ariaLabel="Demo discharge series for the Ravi at Shahdara over 14 days, rising to about 81,000 cusecs on day 8 and falling back to 40,000"
            option={{
              grid: { left: 64, right: 20, top: 20, bottom: 40 },
              xAxis: { type: 'category', data: dis.data.days },
              yAxis: {
                type: 'value',
                name: 'cusecs',
                nameTextStyle: { fontSize: 11 },
                axisLabel: { formatter: (v: number) => `${v / 1000}k` },
              },
              series: [
                {
                  type: 'line',
                  data: dis.data.discharge_cusecs,
                  smooth: true,
                  showSymbol: true,
                  symbolSize: 5,
                  lineStyle: { width: 2, color: '#2563eb' },
                  itemStyle: { color: '#2563eb' },
                  areaStyle: { color: 'rgba(37,99,235,0.08)' },
                  markLine: {
                    silent: true,
                    symbol: 'none',
                    data: dis.data.thresholds.map((t, i) => ({
                      yAxis: th[i],
                      lineStyle: { color: t.colour, type: 'dashed', width: 1.5 },
                      label: {
                        formatter: t.label,
                        position: 'insideEndTop',
                        fontSize: 10,
                        color: t.colour,
                      },
                    })),
                  },
                },
              ],
            }}
          />
          <SourceNote source={dis.data.source} status="demo" />
        </Card>

        <Card title="Flood category thresholds" status="demo">
          <p className="mb-3 text-xs leading-relaxed text-amber-800">
            {dis.data.thresholds_note}
          </p>
          <div className="space-y-2">
            {dis.data.thresholds.map((t, i) => (
              <div key={t.label} className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 rounded-sm"
                  style={{ background: t.colour }}
                />
                <label htmlFor={`th-${i}`} className="w-28 shrink-0 text-xs text-slate-700">
                  {t.label}
                </label>
                <input
                  id={`th-${i}`}
                  type="number"
                  step={1000}
                  min={0}
                  value={th[i]}
                  onChange={(e) => {
                    const next = [...th];
                    next[i] = Number(e.target.value);
                    setThresholds(next);
                  }}
                  className="w-28 rounded border border-slate-300 px-2 py-1 text-right text-xs tabular-nums
                             focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
                <span className="text-[11px] text-slate-500">
                  {t.verified ? '✓ verified' : 'unverified'}
                </span>
              </div>
            ))}
          </div>
          <button
            type="button"
            className="btn mt-3 !py-1 !text-xs"
            onClick={() => setThresholds(null)}
            disabled={!thresholds}
          >
            Reset to file values
          </button>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
            Edits here change the chart only; they are not saved. To change them permanently, edit{' '}
            <code>public/data/demo/discharge_series.json</code> — and cite the official source in the{' '}
            <code>source</code> field of each threshold.
          </p>
        </Card>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <Card title="Hourly rainfall" status="demo">
          <Chart
            height={260}
            ariaLabel="Demo hourly rainfall over 24 hours with two peaks, 14 mm in the morning and 17 mm in the evening"
            option={{
              grid: { left: 48, right: 16, top: 20, bottom: 36 },
              xAxis: { type: 'category', data: rain.data.hours, axisLabel: { interval: 2 } },
              yAxis: { type: 'value', name: 'mm', nameTextStyle: { fontSize: 11 } },
              series: [
                {
                  type: 'bar',
                  data: rain.data.rainfall_mm,
                  itemStyle: { color: '#2563eb', borderRadius: [3, 3, 0, 0] },
                  barMaxWidth: 16,
                },
              ],
            }}
          />
          <div className="mt-3 grid grid-cols-3 gap-3">
            <StatCard label="Day total" value={nf(rain.data.rainfall_mm.reduce((a, b) => a + b, 0))} unit="mm" />
            <StatCard label="Peak hour" value={nf(Math.max(...rain.data.rainfall_mm))} unit="mm/h" />
            <StatCard label="Wet hours" value={rain.data.rainfall_mm.filter((v) => v > 0).length} unit="h" />
          </div>
          <SourceNote source={rain.data.source} status="demo" />
        </Card>

        <Card title="Gauge locations" status="demo">
          <MapView
            layers={gaugeLayers}
            active={['district', 'water', 'gauges']}
            basemap="light"
            height="22rem"
            fitTo="water"
          />
          <Table
            columns={['Gauge', 'River', 'Reading', 'Category']}
            numeric={[2]}
            rows={[
              ['Shahdara', 'Ravi', `${nf(48500)} cusecs`, 'Low flood'],
              ['Ravi Siphon', 'Ravi', `${nf(46200)} cusecs`, 'Low flood'],
              ['Balloki Headworks', 'Ravi', `${nf(31800)} cusecs`, 'Normal'],
            ]}
            caption="All readings are placeholders."
          />
        </Card>
      </div>

      <Card title="What real data this page needs" className="mt-5">
        <Table
          columns={['Dataset', 'Holder', 'File to replace']}
          rows={[
            ['Daily and hourly discharge at Shahdara', 'Flood Forecasting Division (PMD) / Punjab Irrigation Department', 'data/demo/discharge_series.json'],
            ['Official flood-category thresholds for the Ravi', 'Punjab Irrigation Department', 'thresholds[] inside the same file'],
            ['Surveyed gauge coordinates', 'Punjab Irrigation Department', 'data/demo/gauges.geojson'],
            ['Hourly rainfall by station', 'Pakistan Meteorological Department', 'data/demo/rainfall_hourly.json'],
          ]}
        />
      </Card>
    </>
  );
}
