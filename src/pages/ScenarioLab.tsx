import { useMemo, useRef, useState } from 'react';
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
  StatusBadge,
  Table,
} from '../components/ui';
import { download, useJson, useLayers } from '../lib/data';
import { cnWet, nf, scsRunoff, scsRunoffWeighted } from '../lib/format';
import type { Runoff, ScenarioDef, ScenariosFile } from '../lib/schemas';
import type { RasterMeta } from '../lib/types';

type AreaKey = 'urban' | 'district';
const STORE = 'lfsa.scenarios.v1';
const URBAN_CN = 90;

/* ---------- browser storage: a per-visitor convenience, never the source of truth ---------- */
function isScenario(x: unknown): x is ScenarioDef {
  const s = x as ScenarioDef;
  return (
    !!s &&
    typeof s.name === 'string' &&
    s.name.trim().length > 0 &&
    typeof s.rain_mm === 'number' &&
    s.rain_mm > 0 &&
    s.rain_mm <= 500 &&
    typeof s.duration_h === 'number' &&
    s.duration_h > 0 &&
    s.duration_h <= 72 &&
    (s.soil === 'normal' || s.soil === 'wet')
  );
}

function loadSaved(): ScenarioDef[] {
  try {
    const raw = window.localStorage.getItem(STORE);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr)
      ? arr.filter(isScenario).map((s) => ({ ...s, user: true, depth_layer: null }))
      : [];
  } catch {
    return [];
  }
}

function save(list: ScenarioDef[]): boolean {
  try {
    window.localStorage.setItem(STORE, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/* ---------- the numbers for one scenario on one area ---------- */
interface Result {
  intensity: number;
  cnLabel: string;
  runoff: number;
  runoffPct: number;
  infiltrated: number;
  volume: number;
  volumeNoLoss: number;
}

function compute(s: ScenarioDef, area: AreaKey, areaKm2: number, dist: Runoff['curve_number']['distribution']): Result {
  const wet = s.soil === 'wet';
  const runoff =
    area === 'urban'
      ? scsRunoff(s.rain_mm, wet ? cnWet(URBAN_CN) : URBAN_CN)
      : scsRunoffWeighted(s.rain_mm, dist, wet);
  const cnLabel =
    area === 'urban'
      ? nf(wet ? cnWet(URBAN_CN) : URBAN_CN, 1)
      : wet
        ? 'area-weighted, wet soil'
        : 'area-weighted (mean 84.9)';
  return {
    intensity: s.rain_mm / s.duration_h,
    cnLabel,
    runoff,
    runoffPct: (100 * runoff) / s.rain_mm,
    infiltrated: s.rain_mm - runoff,
    volume: (runoff * areaKm2) / 1000, // mm x km2 / 1000 = million m3
    volumeNoLoss: (s.rain_mm * areaKm2) / 1000,
  };
}

const diff = (a: number, b: number, dp = 1) => {
  const d = b - a;
  return `${d > 0 ? '+' : d < 0 ? '−' : ''}${nf(Math.abs(d), dp)}`;
};
const ratio = (a: number, b: number) => (a > 0 ? `${nf(b / a, 2)}×` : '—');

export default function ScenarioLab() {
  const layers = useLayers();
  const sc = useJson<ScenariosFile>('data/scenarios.json');
  const ro = useJson<Runoff>('data/real/runoff.json');
  const depthMeta = useJson<RasterMeta>('data/raster/flood_depth_s1.json');

  const [saved, setSaved] = useState<ScenarioDef[]>(() => loadSaved());
  const [storeOk, setStoreOk] = useState(true);
  const [area, setArea] = useState<AreaKey>('urban');
  const [aId, setAId] = useState('S1');
  const [bId, setBId] = useState('S3');

  const [form, setForm] = useState({ name: '', rain: '', duration: '', soil: 'normal' as 'normal' | 'wet' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const all = useMemo(() => [...(sc.data?.presets ?? []), ...saved], [sc.data, saved]);

  if (sc.loading || ro.loading || layers.loading) return <Loading what="scenarios" />;
  if (sc.error) return <ErrorBox message={sc.error} />;
  if (ro.error) return <ErrorBox message={ro.error} />;
  if (!sc.data || !ro.data) return <ErrorBox message="Scenario data is empty." />;

  const dist = ro.data.curve_number.distribution;
  const areaInfo = sc.data.areas[area];
  const A = all.find((s) => s.id === aId) ?? all[0];
  const B = all.find((s) => s.id === bId) ?? all[Math.min(1, all.length - 1)];
  const rA = compute(A, area, areaInfo.area_km2, dist);
  const rB = compute(B, area, areaInfo.area_km2, dist);

  const persist = (list: ScenarioDef[]) => {
    setSaved(list);
    setStoreOk(save(list));
  };

  const addScenario = () => {
    const e: Record<string, string> = {};
    const rain = Number(form.rain);
    const dur = Number(form.duration);
    if (!form.name.trim()) e.name = 'Give the scenario a name.';
    else if (form.name.trim().length > 40) e.name = 'Keep the name under 40 characters.';
    else if (all.some((s) => s.name.toLowerCase() === form.name.trim().toLowerCase()))
      e.name = 'A scenario with this name already exists.';
    if (!form.rain.trim() || !Number.isFinite(rain)) e.rain = 'Enter the rainfall total in mm.';
    else if (rain <= 0 || rain > 500) e.rain = 'Rainfall must be between 1 and 500 mm.';
    if (!form.duration.trim() || !Number.isFinite(dur)) e.duration = 'Enter the duration in hours.';
    else if (dur < 0.25 || dur > 72) e.duration = 'Duration must be between 0.25 and 72 hours.';
    setErrors(e);
    if (Object.keys(e).length) return;

    const s: ScenarioDef = {
      id: `U${Date.now().toString(36)}`,
      name: form.name.trim(),
      rain_mm: rain,
      duration_h: dur,
      soil: form.soil,
      depth_layer: null,
      model_status: 'User-defined — runoff computed with SCS; not run in HEC-RAS',
      user: true,
    };
    persist([...saved, s]);
    setBId(s.id);
    setForm({ name: '', rain: '', duration: '', soil: 'normal' });
    setNote(`Added “${s.name}” and selected it as scenario B.`);
  };

  const remove = (id: string) => {
    persist(saved.filter((s) => s.id !== id));
    if (aId === id) setAId('S1');
    if (bId === id) setBId('S3');
    setNote('Scenario removed.');
  };

  const exportJson = () =>
    download(
      'lfsa_my_scenarios.json',
      JSON.stringify({ app: 'Lahore Flood Susceptibility Atlas', version: 1, scenarios: saved }, null, 2),
      'application/json',
    );

  const importJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      const list: unknown[] = Array.isArray(parsed) ? parsed : parsed?.scenarios;
      if (!Array.isArray(list)) throw new Error('No "scenarios" list found in the file.');
      const good = list.filter(isScenario);
      const taken = new Set(all.map((s) => s.name.toLowerCase()));
      const fresh = good
        .filter((s) => !taken.has(s.name.toLowerCase()))
        .map((s, i) => ({
          ...s,
          id: `U${Date.now().toString(36)}${i}`,
          depth_layer: null,
          user: true,
          model_status: 'User-defined — runoff computed with SCS; not run in HEC-RAS',
        }));
      persist([...saved, ...fresh]);
      const skipped = list.length - fresh.length;
      setNote(
        `Imported ${fresh.length} scenario(s).${skipped ? ` Skipped ${skipped}: invalid or a duplicate name.` : ''}`,
      );
    } catch (err) {
      setNote(`Could not import: ${(err as Error).message}`);
    }
  };

  const depthLayers = (layers.data?.layers ?? []).filter((l) =>
    ['district', 'water', 'flood_depth_s1'].includes(l.id),
  );
  const curveP = Array.from({ length: 61 }, (_, i) => i * 2.5);
  const curveQ = (p: number) =>
    area === 'urban' ? scsRunoff(p, URBAN_CN) : scsRunoffWeighted(p, dist, false);

  const rows: [string, string, string, string, string][] = [
    ['Rainfall total', `${nf(A.rain_mm)} mm`, `${nf(B.rain_mm)} mm`, `${diff(A.rain_mm, B.rain_mm, 0)} mm`, ratio(A.rain_mm, B.rain_mm)],
    ['Duration', `${nf(A.duration_h, 2)} h`, `${nf(B.duration_h, 2)} h`, `${diff(A.duration_h, B.duration_h, 2)} h`, ratio(A.duration_h, B.duration_h)],
    ['Average intensity', `${nf(rA.intensity, 1)} mm/h`, `${nf(rB.intensity, 1)} mm/h`, `${diff(rA.intensity, rB.intensity)} mm/h`, ratio(rA.intensity, rB.intensity)],
    ['Soil condition', A.soil === 'wet' ? 'Wet (AMC III)' : 'Average (AMC II)', B.soil === 'wet' ? 'Wet (AMC III)' : 'Average (AMC II)', A.soil === B.soil ? 'same' : 'differs', '—'],
    ['Curve number used', rA.cnLabel, rB.cnLabel, '—', '—'],
    ['Runoff depth', `${nf(rA.runoff, 1)} mm`, `${nf(rB.runoff, 1)} mm`, `${diff(rA.runoff, rB.runoff)} mm`, ratio(rA.runoff, rB.runoff)],
    ['Runoff as % of rain', `${nf(rA.runoffPct, 0)}%`, `${nf(rB.runoffPct, 0)}%`, `${diff(rA.runoffPct, rB.runoffPct, 0)} pts`, '—'],
    ['Soaked into the ground', `${nf(rA.infiltrated, 1)} mm`, `${nf(rB.infiltrated, 1)} mm`, `${diff(rA.infiltrated, rB.infiltrated)} mm`, ratio(rA.infiltrated, rB.infiltrated)],
    ['Runoff volume', `${nf(rA.volume, 1)} M m³`, `${nf(rB.volume, 1)} M m³`, `${diff(rA.volume, rB.volume)} M m³`, ratio(rA.volume, rB.volume)],
    ['Volume if ALL rain ran off', `${nf(rA.volumeNoLoss, 1)} M m³`, `${nf(rB.volumeNoLoss, 1)} M m³`, `${diff(rA.volumeNoLoss, rB.volumeNoLoss)} M m³`, ratio(rA.volumeNoLoss, rB.volumeNoLoss)],
    ['Flood-depth map', A.depth_layer ? 'Yes (HEC-RAS)' : 'Not modelled', B.depth_layer ? 'Yes (HEC-RAS)' : 'Not modelled', '—', '—'],
  ];

  const plain =
    A.id === B.id
      ? 'A and B are the same scenario — pick two different ones to see a difference.'
      : `${B.name} has ${ratio(A.rain_mm, B.rain_mm)} the rainfall of ${A.name}, but ${ratio(rA.volume, rB.volume)} the runoff volume over the ${areaInfo.label.toLowerCase()}. ` +
        (rB.volume / Math.max(rA.volume, 1e-9) > B.rain_mm / A.rain_mm
          ? 'Runoff grows faster than rainfall because once the soil store fills, almost every extra millimetre runs off.'
          : 'Runoff does not grow faster than rainfall here, because the soil still has spare capacity at these totals.');

  const select = (id: string, value: string, set: (v: string) => void, label: string) => (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-slate-600">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => set(e.target.value)}
        className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm
                   focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
      >
        <optgroup label="Project scenarios">
          {(sc.data?.presets ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
        {saved.length > 0 && (
          <optgroup label="My scenarios">
            {saved.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  );

  const field = (
    id: keyof typeof form,
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement>,
  ) => (
    <div>
      <label htmlFor={`f-${id}`} className="mb-1 block text-xs font-medium text-slate-600">
        {label}
      </label>
      <input
        id={`f-${id}`}
        value={form[id]}
        onChange={(e) => {
          setForm({ ...form, [id]: e.target.value });
          if (errors[id]) setErrors({ ...errors, [id]: '' });
        }}
        aria-invalid={!!errors[id]}
        aria-describedby={errors[id] ? `e-${id}` : undefined}
        className={`w-full rounded border px-2.5 py-1.5 text-sm focus:outline-none focus:ring-1 ${
          errors[id]
            ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500'
            : 'border-slate-300 focus:border-brand-500 focus:ring-brand-500'
        }`}
        {...props}
      />
      {errors[id] && (
        <p id={`e-${id}`} className="mt-1 text-[13px] text-rose-700">
          {errors[id]}
        </p>
      )}
    </div>
  );

  const depthMap = (s: ScenarioDef) =>
    s.depth_layer ? (
      <MapView
        layers={depthLayers}
        active={['district', 'water', s.depth_layer]}
        basemap="light"
        height="22rem"
        fitTo="district"
      />
    ) : (
      <NotAvailable
        what={`No flood-depth map for “${s.name}”.`}
        why={
          s.user
            ? 'This is a scenario you defined in your browser. Its runoff is computed above, but a depth map needs an actual HEC-RAS run.'
            : `${s.model_status}. ${sc.data!.how_to_add_depth}`
        }
      />
    );

  return (
    <>
      <PageHeader
        title="Scenario Lab"
        intro="Add your own rainfall scenarios and compare any two side by side. Every number here is computed live from the verified curve-number grid — nothing is typed in by hand."
        status="verified"
      />

      <div className="mb-5 rounded-lg border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900">
        <p className="font-semibold">What this lab can and cannot tell you</p>
        <p className="mt-0.5 leading-relaxed">{sc.data.method_note}</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Add a scenario" className="lg:col-span-1">
          <div className="space-y-3">
            {field('name', 'Name', { placeholder: 'e.g. Heavy monsoon burst', maxLength: 60 })}
            <div className="grid grid-cols-2 gap-3">
              {field('rain', 'Rainfall total (mm)', { type: 'number', inputMode: 'decimal', min: 1, max: 500, step: 'any', placeholder: '75' })}
              {field('duration', 'Duration (hours)', { type: 'number', inputMode: 'decimal', min: 0.25, max: 72, step: 'any', placeholder: '3' })}
            </div>
            <fieldset>
              <legend className="mb-1 text-xs font-medium text-slate-600">Soil before the rain</legend>
              <div className="flex flex-wrap gap-3 text-sm text-slate-700">
                {(
                  [
                    ['normal', 'Average (AMC II)'],
                    ['wet', 'Already wet (AMC III)'],
                  ] as const
                ).map(([v, l]) => (
                  <label key={v} className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="soil"
                      value={v}
                      checked={form.soil === v}
                      onChange={() => setForm({ ...form, soil: v })}
                      className="h-4 w-4 border-slate-400 text-brand-700 focus:ring-brand-500"
                    />
                    {l}
                  </label>
                ))}
              </div>
            </fieldset>
            <button type="button" className="btn btn-primary w-full justify-center" onClick={addScenario}>
              Add scenario
            </button>
            {form.rain && form.duration && Number(form.duration) > 0 && Number(form.rain) > 0 && (
              <p className="text-xs text-slate-500">
                Average intensity: {nf(Number(form.rain) / Number(form.duration), 1)} mm/h
              </p>
            )}
          </div>
        </Card>

        <Card
          title="All scenarios"
          className="lg:col-span-2"
          actions={
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="btn !py-1 !text-xs" onClick={exportJson} disabled={!saved.length}>
                Export my scenarios
              </button>
              <button type="button" className="btn !py-1 !text-xs" onClick={() => fileRef.current?.click()}>
                Import
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                aria-label="Import scenarios from a JSON file"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importJson(f);
                  e.target.value = '';
                }}
              />
            </div>
          }
        >
          {note && (
            <p className="mb-3 rounded border border-slate-300 bg-slate-50 p-2 text-xs text-slate-700" role="status">
              {note}
            </p>
          )}
          {!storeOk && (
            <p className="mb-3 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
              This browser would not save your scenarios, so they will disappear when you close the
              page. Use “Export my scenarios” to keep them.
            </p>
          )}
          <Table
            columns={['Scenario', 'Rain', 'Duration', 'Intensity', 'Soil', 'Depth map', '']}
            numeric={[1, 2, 3]}
            rows={all.map((s) => [
              <span key={`${s.id}-n`} className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-slate-800">{s.name}</span>
                {s.user ? (
                  <span className="rounded border border-violet-300 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800">
                    Mine
                  </span>
                ) : (
                  <StatusBadge status="verified" />
                )}
              </span>,
              `${nf(s.rain_mm)} mm`,
              `${nf(s.duration_h, 2)} h`,
              `${nf(s.rain_mm / s.duration_h, 1)} mm/h`,
              s.soil === 'wet' ? 'Wet' : 'Average',
              s.depth_layer ? 'Yes' : 'No',
              s.user ? (
                <button
                  key={`${s.id}-d`}
                  type="button"
                  className="text-xs text-rose-700 underline underline-offset-2 hover:text-rose-900"
                  onClick={() => remove(s.id)}
                  aria-label={`Delete ${s.name}`}
                >
                  Delete
                </button>
              ) : (
                ''
              ),
            ])}
          />
          <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
            Your scenarios are saved only in this browser on this device. Nobody else can see them,
            and clearing browser data deletes them — export them to keep a copy or to share with
            your supervisor.
          </p>
        </Card>
      </div>

      <Card title="Compare two scenarios" className="mt-5">
        <div className="grid gap-3 sm:grid-cols-3">
          {select('sa', A.id, setAId, 'Scenario A')}
          {select('sb', B.id, setBId, 'Scenario B')}
          <div>
            <label htmlFor="area" className="mb-1 block text-xs font-medium text-slate-600">
              Area
            </label>
            <select
              id="area"
              value={area}
              onChange={(e) => setArea(e.target.value as AreaKey)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm
                         focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              {(Object.keys(sc.data.areas) as AreaKey[]).map((k) => (
                <option key={k} value={k}>
                  {sc.data!.areas[k].label} ({nf(sc.data!.areas[k].area_km2)} km²)
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="mt-4 rounded border-l-4 border-brand-600 bg-brand-50 px-3 py-2 text-sm leading-relaxed text-brand-950">
          {plain}
        </p>

        <div className="mt-4">
          <Table
            columns={['', `A — ${A.name}`, `B — ${B.name}`, 'Difference (B − A)', 'B ÷ A']}
            numeric={[1, 2, 3, 4]}
            rows={rows}
          />
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Where the rain goes
            </p>
            <Chart
              height={280}
              ariaLabel={`Stacked bars: scenario A ${nf(rA.runoff, 1)} mm runoff and ${nf(rA.infiltrated, 1)} mm soaked in; scenario B ${nf(rB.runoff, 1)} mm runoff and ${nf(rB.infiltrated, 1)} mm soaked in`}
              option={{
                grid: { left: 56, right: 16, top: 30, bottom: 36 },
                legend: { top: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
                tooltip: { trigger: 'axis' },
                xAxis: { type: 'category', data: ['A', 'B'] },
                yAxis: { type: 'value', name: 'mm', nameTextStyle: { fontSize: 11 } },
                series: [
                  {
                    name: 'Runoff',
                    type: 'bar',
                    stack: 'r',
                    data: [Number(rA.runoff.toFixed(1)), Number(rB.runoff.toFixed(1))],
                    itemStyle: { color: '#ea580c' },
                    barMaxWidth: 56,
                  },
                  {
                    name: 'Soaked into the ground',
                    type: 'bar',
                    stack: 'r',
                    data: [Number(rA.infiltrated.toFixed(1)), Number(rB.infiltrated.toFixed(1))],
                    itemStyle: { color: '#0d9488', borderRadius: [3, 3, 0, 0] },
                    barMaxWidth: 56,
                  },
                ],
              }}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Both scenarios on the rainfall–runoff curve (average soil)
            </p>
            <Chart
              height={280}
              ariaLabel="Rainfall to runoff curve with scenarios A and B marked as points"
              option={{
                grid: { left: 56, right: 16, top: 30, bottom: 44 },
                legend: { top: 0, itemWidth: 12, itemHeight: 8, textStyle: { fontSize: 11 } },
                tooltip: { trigger: 'item' },
                xAxis: {
                  type: 'value',
                  name: 'Rainfall (mm)',
                  nameLocation: 'middle',
                  nameGap: 28,
                  nameTextStyle: { fontSize: 11 },
                  max: Math.max(150, Math.ceil(Math.max(A.rain_mm, B.rain_mm) / 25) * 25),
                },
                yAxis: { type: 'value', name: 'Runoff (mm)', nameTextStyle: { fontSize: 11 } },
                series: [
                  {
                    name: 'If all rain ran off',
                    type: 'line',
                    data: curveP.map((p) => [p, p]),
                    showSymbol: false,
                    lineStyle: { color: '#94a3b8', type: 'dashed', width: 1.5 },
                  },
                  {
                    name: 'SCS runoff',
                    type: 'line',
                    data: curveP.map((p) => [p, Number(curveQ(p).toFixed(2))]),
                    showSymbol: false,
                    smooth: true,
                    lineStyle: { color: '#2563eb', width: 2.5 },
                  },
                  {
                    name: 'A',
                    type: 'scatter',
                    symbolSize: 13,
                    data: [[A.rain_mm, Number(rA.runoff.toFixed(1))]],
                    itemStyle: { color: '#0f172a' },
                    label: { show: true, formatter: 'A', position: 'top', fontSize: 11 },
                  },
                  {
                    name: 'B',
                    type: 'scatter',
                    symbol: 'diamond',
                    symbolSize: 15,
                    data: [[B.rain_mm, Number(rB.runoff.toFixed(1))]],
                    itemStyle: { color: '#ea580c' },
                    label: { show: true, formatter: 'B', position: 'top', fontSize: 11 },
                  },
                ],
              }}
            />
            <p className="mt-1 text-[11px] text-slate-500">
              Points sitting on a wet-soil scenario lie above this curve, because the curve is drawn
              for average soil.
            </p>
          </div>
        </div>

        <SourceNote
          source={`${sc.data.source} Area: ${areaInfo.source}.`}
          date={sc.data.data_date}
          status="verified"
          extra="Runoff volume = runoff depth × area. It is the water the ground could not absorb — not the volume standing in the streets, which depends on drainage and where the water flows."
        />
      </Card>

      <Card title="Flood-depth maps" className="mt-5">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">A — {A.name}</p>
            {depthMap(A)}
          </div>
          <div>
            <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">B — {B.name}</p>
            {depthMap(B)}
          </div>
        </div>
        {(A.depth_layer || B.depth_layer) && depthMeta.data && (
          <div className="mt-3">
            <Legend
              title="Depth (maximum), feet — S1 has no infiltration or drainage, so it is an upper bound"
              items={depthMeta.data.classes.map((c) => ({ colour: c.colour, label: c.label }))}
            />
          </div>
        )}
        <p className="mt-3 text-xs leading-relaxed text-slate-500">
          A depth map is never estimated by scaling another scenario: water collects according to the
          terrain, timing and intensity, which only a HEC-RAS run can work out. When S2 or S3 is run,
          its map appears here automatically — the comparison then shows the two depth maps side by
          side.
        </p>
      </Card>
    </>
  );
}
