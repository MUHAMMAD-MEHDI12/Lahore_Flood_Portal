import { useState } from 'react';
import MapView from '../components/MapView';
import Chart from '../components/Chart';
import {
  Card,
  DemoBanner,
  ErrorBox,
  Legend,
  Loading,
  PageHeader,
  SourceNote,
  Table,
} from '../components/ui';
import { useLayers } from '../lib/data';
import { pct } from '../lib/format';

type Which = 'hazard' | 'vulnerability' | 'risk';

const WEIGHTS = { hazard: 0.6, vulnerability: 0.4 };

const INPUTS: Record<Which, { factor: string; dataset: string; have: boolean }[]> = {
  hazard: [
    { factor: 'Modelled flood depth', dataset: 'Own HEC-RAS S1 run (Depth Max, 15 m)', have: true },
    { factor: 'Terrain / elevation', dataset: 'GEM-15 DTM 15 m, tilt-corrected', have: true },
    { factor: 'Slope', dataset: 'Derived from the same DTM', have: true },
    { factor: 'Distance to the Ravi', dataset: 'ESA WorldCover water mask', have: true },
    { factor: 'Rainfall intensity (return period)', dataset: 'PMD station records', have: false },
    { factor: 'Observed flood extent', dataset: 'Sentinel-1 SAR, August 2025', have: false },
    { factor: 'Drainage capacity', dataset: 'WASA Lahore network', have: false },
  ],
  vulnerability: [
    { factor: 'Land cover / built-up density', dataset: 'ESA WorldCover 10 m', have: true },
    { factor: 'Soil infiltration group', dataset: 'ISRIC SoilGrids 250 m', have: true },
    { factor: 'Population density', dataset: 'WorldPop or census', have: false },
    { factor: 'Building footprints and type', dataset: 'OSM / Microsoft building footprints', have: false },
    { factor: 'Poverty or deprivation index', dataset: 'PSLM / BISP', have: false },
    { factor: 'Critical facilities', dataset: 'Punjab school and health registers', have: false },
  ],
  risk: [
    { factor: 'Hazard layer', dataset: 'From the hazard inputs above', have: false },
    { factor: 'Vulnerability layer', dataset: 'From the vulnerability inputs above', have: false },
  ],
};

export default function Risk() {
  const { data, error, loading } = useLayers();
  const [which, setWhich] = useState<Which>('risk');
  const [classes, setClasses] = useState<number[]>([1, 2, 3, 4, 5]);

  if (loading) return <Loading what="risk layers" />;
  if (error) return <ErrorBox message={error} />;

  const grid = data?.layers.find((l) => l.id === 'hazard_risk_grid');
  const field = `${which}_class`;
  const mapLayers = (data?.layers ?? [])
    .filter((l) => ['district', 'hazard_risk_grid', 'water'].includes(l.id))
    .map((l) => (l.id === 'hazard_risk_grid' ? { ...l, classField: field } : l));

  const missing = INPUTS[which].filter((i) => !i.have).length;
  const total = INPUTS[which].length;

  return (
    <>
      <PageHeader
        title="Hazard, Vulnerability &amp; Risk"
        intro="Hazard, vulnerability and risk are kept as three separate layers, with the method and weights stated in full. No real analysis has been run yet — the grid below is a placeholder that shows how the output will look."
      />

      <DemoBanner>
        No hazard, vulnerability or risk analysis has been carried out for Lahore in this project.
        The five-class grid shown here is synthetic. It exists to prove the layer switching,
        filtering and legend work. Do not read anything into its pattern.
      </DemoBanner>

      <Card title="Layer" className="mb-5">
        <div className="flex flex-wrap gap-2">
          {(['hazard', 'vulnerability', 'risk'] as Which[]).map((w) => (
            <button
              key={w}
              type="button"
              onClick={() => setWhich(w)}
              className={`btn ${which === w ? '!border-brand-700 !bg-brand-50 !text-brand-900' : ''}`}
            >
              {w.charAt(0).toUpperCase() + w.slice(1)}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm leading-relaxed text-slate-600">
          {which === 'hazard' &&
            'Hazard describes how likely and how severe the flooding itself is at a place — depth, how fast water arrives, how often. It says nothing about who lives there.'}
          {which === 'vulnerability' &&
            'Vulnerability describes how badly the people and assets at a place would be harmed by the same flood — density, building type, income, whether a hospital or school sits there.'}
          {which === 'risk' &&
            'Risk combines the two. A deep flood over empty farmland is high hazard but low risk; a shallow flood through a dense old neighbourhood can be moderate hazard and high risk.'}
        </p>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title={`${which} map`} status="demo" className="lg:col-span-2">
          <MapView
            layers={mapLayers}
            active={['district', 'hazard_risk_grid', 'water']}
            basemap="light"
            height="30rem"
            fitTo="district"
            classFilter={{ field, values: classes }}
            showExport
          />
          <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
            <Legend
              title={`${which} class (DEMO)`}
              items={[5, 4, 3, 2, 1].map((c) => ({
                colour: (grid?.classColours ?? {})[String(c)] ?? '#cbd5e1',
                label: `${c} — ${(grid?.classLabels ?? {})[String(c)] ?? ''}`,
              }))}
            />
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Show classes
              </p>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={classes.includes(c)}
                    onClick={() =>
                      setClasses((v) => (v.includes(c) ? v.filter((x) => x !== c) : [...v, c].sort()))
                    }
                    className={`h-8 w-8 rounded border text-xs font-medium ${
                      classes.includes(c)
                        ? 'border-brand-700 bg-brand-50 text-brand-900'
                        : 'border-slate-300 bg-white text-slate-400'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <SourceNote source={grid?.source ?? ''} status="demo" />
        </Card>

        <div className="space-y-5">
          <Card title="Method">
            <ol className="ml-5 list-decimal space-y-1.5 text-sm leading-relaxed text-slate-700">
              <li>Normalise every input factor to a 1–5 scale.</li>
              <li>Combine the hazard factors into one hazard index.</li>
              <li>Combine the vulnerability factors into one vulnerability index.</li>
              <li>
                Risk = {WEIGHTS.hazard} × hazard + {WEIGHTS.vulnerability} × vulnerability, rounded to
                1–5.
              </li>
              <li>Classify into five equal classes for display.</li>
            </ol>
            <p className="mt-3 rounded border border-amber-200 bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
              The 60/40 weighting is a common starting point, not a result. It has not been justified
              for Lahore by sensitivity testing or expert judgement, and changing it changes the map.
              State the weighting wherever you present a risk map.
            </p>
          </Card>

          <Card title="Input readiness">
            <p className="mb-2 text-sm text-slate-700">
              {total - missing} of {total} inputs are available ({pct(((total - missing) / total) * 100, 0)}).
            </p>
            <Chart
              height={120}
              ariaLabel={`Readiness of ${which} inputs: ${total - missing} available, ${missing} missing`}
              option={{
                grid: { left: 4, right: 4, top: 4, bottom: 4 },
                tooltip: { trigger: 'item' },
                xAxis: { show: false, type: 'value', max: total },
                yAxis: { show: false, type: 'category', data: [''] },
                series: [
                  {
                    type: 'bar',
                    stack: 'a',
                    data: [total - missing],
                    name: 'Available',
                    itemStyle: { color: '#0d9488' },
                    barWidth: 26,
                  },
                  {
                    type: 'bar',
                    stack: 'a',
                    data: [missing],
                    name: 'Missing',
                    itemStyle: { color: '#e2e8f0' },
                    barWidth: 26,
                  },
                ],
              }}
            />
          </Card>
        </div>
      </div>

      <Card title={`${which} factors and their data sources`} className="mt-5">
        <Table
          columns={['Factor', 'Dataset needed', 'Status']}
          rows={INPUTS[which].map((i) => [
            i.factor,
            i.dataset,
            i.have ? (
              <span className="font-medium text-emerald-700">Available</span>
            ) : (
              <span className="font-medium text-rose-700">Not obtained</span>
            ),
          ])}
        />
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          Until the missing rows are filled, no honest hazard, vulnerability or risk map can be
          produced for Lahore. Publishing the placeholder grid as a result would be misleading.
        </p>
      </Card>
    </>
  );
}
