import Chart from './Chart';
import { Card } from './ui';
import { nf } from '../lib/format';
import { WATER_RAMP, type WaterAnimation } from '../lib/waterAnimation';

const FT = 3.280839895;

export default function WaterAnimationPanel({
  on,
  setOn,
  anim,
  showRain,
  setShowRain,
  showFlow,
  setShowFlow,
}: {
  on: boolean;
  setOn: (v: boolean) => void;
  anim: WaterAnimation;
  showRain: boolean;
  setShowRain: (v: boolean) => void;
  showFlow: boolean;
  setShowFlow: (v: boolean) => void;
}) {
  if (!on) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-sky-300 bg-gradient-to-r from-sky-50 to-white p-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-sky-950">Rain &amp; water movement — Scenario S1</p>
          <p className="text-xs leading-relaxed text-sky-900">
            Watch 30 mm of rain fall over 2 hours and the water collect, from the actual HEC-RAS time
            series (13 outputs, every 10 minutes). Click the water to read its depth at that moment.
          </p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setOn(true)}>
          <span aria-hidden="true">▶</span> Start animation
        </button>
      </div>
    );
  }

  if (anim.status === 'loading' || anim.status === 'idle') {
    return (
      <div className="rounded-lg border border-sky-300 bg-sky-50 p-3" role="status">
        <p className="text-sm font-semibold text-sky-950">Loading the model time series…</p>
        <div className="mt-2 h-2 overflow-hidden rounded bg-sky-100">
          <div className="h-full bg-sky-600 transition-all" style={{ width: `${Math.round(anim.progress * 100)}%` }} />
        </div>
        <p className="mt-1 text-xs text-sky-900">{Math.round(anim.progress * 100)}% — about 10 MB, once per visit</p>
      </div>
    );
  }

  if (anim.status === 'error') {
    return (
      <div className="rounded-lg border border-rose-300 bg-rose-50 p-3" role="alert">
        <p className="text-sm font-semibold text-rose-900">The animation could not load</p>
        <p className="mt-1 font-mono text-xs text-rose-800">{anim.error}</p>
        <button type="button" className="btn mt-2 !py-1 !text-xs" onClick={() => setOn(false)}>
          Close
        </button>
      </div>
    );
  }

  const s = anim.stats!;
  const meta = anim.meta!;
  const total = meta.frames[meta.frames.length - 1].minute;
  const raining = s.rainRate > 0;

  return (
    <Card
      title="Rain & water movement — S1"
      status="verified-model"
      actions={
        <button type="button" className="text-xs text-slate-500 underline underline-offset-2 hover:text-slate-800" onClick={() => { anim.setPlaying(false); setOn(false); }}>
          Close animation
        </button>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-primary min-w-[6.5rem] justify-center"
          onClick={() => anim.setPlaying(!anim.playing)}
          aria-label={anim.playing ? 'Pause' : 'Play'}
        >
          <span aria-hidden="true">{anim.playing ? '❚❚' : '▶'}</span> {anim.playing ? 'Pause' : anim.minute >= total ? 'Replay' : 'Play'}
        </button>
        <button type="button" className="btn" onClick={() => { anim.setPlaying(false); anim.setMinute(0); }}>
          ⟲ Restart
        </button>
        <div className="min-w-[12rem] flex-1">
          <label htmlFor="anim-t" className="sr-only">Time since the rain started</label>
          <input
            id="anim-t"
            type="range"
            min={0}
            max={total}
            step={1}
            value={Math.round(anim.minute)}
            onChange={(e) => { anim.setPlaying(false); anim.setMinute(Number(e.target.value)); }}
            className="w-full accent-sky-700"
          />
          <div className="flex justify-between text-[10px] text-slate-500">
            {meta.frames.filter((_, i) => i % 3 === 0).map((f) => (
              <span key={f.t}>{f.label}</span>
            ))}
          </div>
        </div>
        <p className="font-mono text-2xl font-semibold tabular-nums text-sky-950" aria-live="off">
          T+{s.label}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={showRain} onChange={(e) => setShowRain(e.target.checked)} className="h-4 w-4 rounded border-slate-400 text-sky-700 focus:ring-sky-500" />
          Rain
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={showFlow} onChange={(e) => setShowFlow(e.target.checked)} className="h-4 w-4 rounded border-slate-400 text-sky-700 focus:ring-sky-500" />
          Water flow
        </label>
        <label className="flex items-center gap-1.5">
          Speed
          <select
            value={anim.loopSeconds}
            onChange={(e) => anim.setLoopSeconds(Number(e.target.value))}
            className="rounded border border-slate-300 px-1.5 py-0.5 text-sm focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          >
            <option value={60}>Slow — 2 h in 60 s</option>
            <option value={30}>Normal — 2 h in 30 s</option>
            <option value={15}>Fast — 2 h in 15 s</option>
          </select>
        </label>
        <span className={`ml-auto rounded px-2 py-0.5 text-xs font-semibold ${raining ? 'bg-sky-100 text-sky-900' : 'bg-slate-100 text-slate-600'}`}>
          {raining ? `☔ Raining ${nf(s.rainRate, 0)} mm/h` : 'No rain yet'}
        </span>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          ['Rain so far', `${nf(s.rainSoFar, 1)} mm`, 'of 30 mm'],
          ['Deeper than 0.1 ft', `${nf(s.wet01, 0)} km²`, 'flooded area'],
          ['Deeper than 1 ft', `${nf(s.wet1, 1)} km²`, `${nf(s.wet05, 0)} km² > 0.5 ft`],
          ['Deepest point', `${nf(s.maxDepth * FT, 1)} ft`, `${nf(s.maxDepth, 2)} m`],
        ].map(([l, v, sub]) => (
          <div key={l} className="rounded border border-slate-200 bg-slate-50 p-2.5">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{l}</p>
            <p className="text-lg font-semibold tabular-nums text-slate-900">{v}</p>
            <p className="text-[11px] text-slate-500">{sub}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_15rem]">
        <Chart
          height={170}
          ariaLabel="Flooded area deeper than 0.1 and 1 foot over the two hours of rain, with the current time marked"
          option={{
            grid: { left: 40, right: 12, top: 30, bottom: 26 },
            legend: { top: 0, right: 0, data: ['> 0.1 ft (km²)', '> 1 ft (km²)'], itemWidth: 12, itemHeight: 6, textStyle: { fontSize: 10 } },
            xAxis: { type: 'value', min: 0, max: total, interval: 30, axisLabel: { formatter: (v: number) => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}` } },
            yAxis: { type: 'value' },
            series: [
              { name: '> 0.1 ft (km²)', type: 'line', showSymbol: false, data: meta.frames.map((f) => [f.minute, f.wet_area_km2['gt_0.1ft']]), lineStyle: { color: '#0ea5e9', width: 2 }, itemStyle: { color: '#0ea5e9' }, areaStyle: { color: 'rgba(14,165,233,0.08)' } },
              { name: '> 1 ft (km²)', type: 'line', showSymbol: false, data: meta.frames.map((f) => [f.minute, f.wet_area_km2.gt_1ft]), lineStyle: { color: '#0c4a6e', width: 2, type: 'dashed' }, itemStyle: { color: '#0c4a6e' } },
              { name: 'now', type: 'line', data: [], markLine: { silent: true, symbol: 'none', data: [{ xAxis: Math.round(anim.minute) }], lineStyle: { color: '#dc2626', width: 1.5 }, label: { formatter: 'now', fontSize: 10, color: '#dc2626' } } },
            ],
          }}
        />
        <div>
          <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Water depth</p>
          <div
            className="h-3 rounded"
            style={{ background: `linear-gradient(to right, ${WATER_RAMP.map(([, r, g, b, a]) => `rgba(${r},${g},${b},${a})`).join(', ')})` }}
            aria-hidden="true"
          />
          <div className="mt-0.5 flex justify-between text-[10px] tabular-nums text-slate-600">
            <span>3 cm (0.1 ft)</span>
            <span>15 cm</span>
            <span>60 cm</span>
            <span>3 m</span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-600">
            <strong>Click the water</strong> to read its depth at the current moment. White streaks show
            which way the water is moving.
          </p>
        </div>
      </div>

      <details className="mt-3 text-[11px] leading-relaxed text-slate-500">
        <summary className="cursor-pointer font-medium text-slate-600">How this was made, and its limits</summary>
        <p className="mt-1">{meta.method}</p>
        <ul className="mt-1 ml-4 list-disc space-y-0.5">
          {meta.caveats.map((c) => (
            <li key={c}>{c}</li>
          ))}
          <li>Between the 10-minute outputs the depth is interpolated linearly, so the motion is smooth but the in-between moments are estimates.</li>
          <li>The rain drops are an illustration of the modelled rain rate, not a measurement.</li>
        </ul>
        <p className="mt-1">Source: {meta.source}</p>
      </details>
    </Card>
  );
}
