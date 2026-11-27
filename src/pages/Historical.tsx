import { useState } from 'react';
import Chart from '../components/Chart';
import {
  Card,
  ErrorBox,
  Loading,
  NotAvailable,
  PageHeader,
  SourceNote,
  StatCard,
  Table,
} from '../components/ui';
import { useJson } from '../lib/data';
import { nf } from '../lib/format';
import type { HistoricalFloods } from '../lib/schemas';

export default function Historical() {
  const { data, error, loading } = useJson<HistoricalFloods>('data/real/historical_floods.json');
  const [open, setOpen] = useState<string>('ravi-2025-08');

  if (loading) return <Loading what="historical flood records" />;
  if (error) return <ErrorBox message={error} />;
  if (!data) return <ErrorBox message="Historical data is empty." />;

  const ev = data.events.find((e) => e.id === open) ?? data.events[0];
  const CAPACITY = 250000;

  return (
    <>
      <PageHeader
        title="Historical Floods"
        intro="Past flood events on the River Ravi at Lahore. Only figures with a named, citable source appear here — nothing on this page is estimated, modelled or inferred."
        status="verified"
      />

      <Card title="Peak discharge at Shahdara" status="verified" className="mb-5">
        <Chart
          height={260}
          ariaLabel="Bar chart comparing peak discharge at Shahdara: 345,000 cusecs in 1988 and 219,770 cusecs in August 2025, against a design capacity of 250,000 cusecs"
          option={{
            grid: { left: 70, right: 24, top: 24, bottom: 36 },
            xAxis: { type: 'category', data: [...data.events].reverse().map((e) => e.name.replace('River Ravi flood, ', '')) },
            yAxis: {
              type: 'value',
              name: 'cusecs',
              nameTextStyle: { fontSize: 11 },
              axisLabel: { formatter: (v: number) => `${v / 1000}k` },
            },
            series: [
              {
                type: 'bar',
                data: [...data.events].reverse().map((e) => e.peak_discharge_cusecs),
                itemStyle: { color: '#2563eb', borderRadius: [3, 3, 0, 0] },
                barMaxWidth: 70,
                label: {
                  show: true,
                  position: 'top',
                  fontSize: 11,
                  formatter: (p) => nf(Number(p.value)),
                },
                markLine: {
                  silent: true,
                  symbol: 'none',
                  data: [
                    {
                      yAxis: CAPACITY,
                      lineStyle: { color: '#dc2626', type: 'dashed', width: 1.5 },
                      label: { formatter: 'Design capacity 250,000', fontSize: 10, color: '#dc2626', position: 'insideEndTop' },
                    },
                  ],
                },
              },
            ],
          }}
        />
        <SourceNote
          source="Figures as reported by Dawn and The Express Tribune, 29 August 2025"
          date="2025-08-29"
          status="verified"
          extra="The 1988 figure is secondary — it appears in 2025 reporting as the previous record. Confirm it against Punjab Irrigation Department or Flood Forecasting Division records before using it in a submitted report."
        />
      </Card>

      <div className="mb-5 flex flex-wrap gap-2">
        {data.events.map((e) => (
          <button
            key={e.id}
            type="button"
            onClick={() => setOpen(e.id)}
            className={`btn ${open === e.id ? '!border-brand-700 !bg-brand-50 !text-brand-900' : ''}`}
          >
            {e.name}
          </button>
        ))}
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={ev.name} status="verified" className="lg:col-span-2">
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <StatCard label="Peak discharge" value={nf(ev.peak_discharge_cusecs)} unit="cusecs" status="verified" />
            <StatCard label="Gauge" value={ev.gauge} status="verified" />
            <StatCard
              label="Share of design capacity"
              value={`${nf((100 * ev.peak_discharge_cusecs) / CAPACITY, 0)}%`}
              sub={`of ${nf(CAPACITY)} cusecs`}
              status="verified"
            />
          </div>

          <h3 className="mb-2 text-sm font-semibold text-slate-800">Cited figures</h3>
          <Table
            columns={['Figure', 'Value', 'Source']}
            rows={ev.figures.map((f) => [
              f.label,
              f.value,
              f.url ? (
                <a
                  key={f.label}
                  href={f.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-brand-700 underline underline-offset-2 hover:text-brand-900"
                >
                  {f.source}
                </a>
              ) : (
                f.source
              ),
            ])}
          />

          <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-800">Cause</h3>
          <p className="text-sm leading-relaxed text-slate-700">{ev.cause}</p>

          {ev.affected_localities.length > 0 && (
            <>
              <h3 className="mb-2 mt-5 text-sm font-semibold text-slate-800">
                Localities reported as flooded
              </h3>
              <ul className="ml-5 list-disc space-y-0.5 text-sm text-slate-700">
                {ev.affected_localities.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
              {ev.localities_source && (
                <p className="mt-2 text-xs text-slate-500">
                  Source:{' '}
                  <a
                    href={ev.localities_source.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-brand-700 underline underline-offset-2 hover:text-brand-900"
                  >
                    {ev.localities_source.label}
                  </a>
                  . These are the localities named in press reporting, not a mapped extent.
                </p>
              )}
            </>
          )}
        </Card>

        <div className="space-y-5">
          <Card title="Flood extent for this event">
            <NotAvailable
              what={ev.extent_mapped_here ? 'An extent exists.' : 'No flood-extent polygon is published.'}
              why={ev.extent_note}
            />
          </Card>

          <Card title="Why August 2025 matters to this project" status="verified">
            <p className="text-sm leading-relaxed text-slate-700">
              It is the validation case. The model built in this project has never been checked
              against a real flood. Mapping the observed extent of 28–29 August 2025 from Sentinel-1
              SAR and comparing it with a modelled riverine run is the single step that would turn
              this from a plausible model into a tested one.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-slate-700">
              That run is blocked until the flood bunds along the Ravi are burned into the terrain —
              without them, water spreads where embankments would have held it.
            </p>
          </Card>

          <Card title="Events not yet covered">
            <ul className="ml-5 list-disc space-y-1 text-sm text-slate-700">
              {data.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-slate-500">
              {data.note} To add an event, append it to{' '}
              <code>public/data/real/historical_floods.json</code> with a source and URL for every
              figure. An event with no citable figures should not be added.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
}
