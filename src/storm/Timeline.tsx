import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import { useMemo } from 'react';
import type { StormFrameStats, StormDef } from './frames';

/** Rain intensity bars above, flooded area below, a red cursor at the current time. Click to jump. */
export default function Timeline({
  storm,
  frames,
  tMin,
  onSeek,
  tall = false,
}: {
  storm: StormDef;
  frames: StormFrameStats[];
  tMin: number;
  onSeek: (t: number) => void;
  tall?: boolean;
}) {
  const total = storm.sim_hours * 60;
  const option = useMemo<EChartsOption>(() => {
    const bars = storm.hyeto.map((mm, i) => [i * storm.block_min + storm.block_min / 2, (mm / storm.block_min) * 60]);
    const area = frames.map((f) => [f.t_min, f.flooded15_km2]);
    const axis = {
      type: 'value' as const,
      min: 0,
      max: total,
      interval: 60,
      axisLabel: { formatter: (v: number) => `${v / 60}h`, color: '#94a3b8', fontSize: 10 },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: '#cbd5e1' } },
      splitLine: { show: false },
    };
    const cursor = { silent: true, symbol: 'none', lineStyle: { color: '#ef4444', width: 1.5, type: 'solid' as const }, label: { show: false }, data: [{ xAxis: tMin }] };
    return {
      animation: false,
      grid: [
        tall ? { left: 50, right: 16, top: 22, height: 90 } : { left: 44, right: 14, top: 16, height: 30 },
        tall ? { left: 50, right: 16, top: 150, height: 90 } : { left: 44, right: 14, top: 72, height: 26 },
      ],
      xAxis: [
        { ...axis, gridIndex: 0, axisLabel: { show: false } },
        { ...axis, gridIndex: 1 },
      ],
      yAxis: [
        { gridIndex: 0, type: 'value', name: 'Rainfall intensity (mm/h)', nameLocation: 'end', nameGap: 6, nameTextStyle: { align: 'left', fontSize: 10, color: '#475569', padding: [0, 0, 0, -36] }, splitNumber: tall ? 3 : 1, axisLabel: { fontSize: 9, color: '#94a3b8' }, splitLine: { lineStyle: { color: '#eef2f7' } } },
        { gridIndex: 1, type: 'value', name: 'Area flooded 15 cm or deeper (km²)', nameLocation: 'end', nameGap: 6, nameTextStyle: { align: 'left', fontSize: 10, color: '#475569', padding: [0, 0, 0, -36] }, splitNumber: tall ? 3 : 1, axisLabel: { fontSize: 9, color: '#94a3b8' }, splitLine: { lineStyle: { color: '#eef2f7' } } },
      ],
      tooltip: { trigger: 'axis', axisPointer: { type: 'line' }, valueFormatter: (v) => (typeof v === 'number' ? v.toFixed(1) : String(v)) },
      series: [
        { type: 'bar', xAxisIndex: 0, yAxisIndex: 0, data: bars, barWidth: '70%', itemStyle: { color: '#3b82f6' }, name: 'mm/h', markLine: cursor },
        { type: 'line', xAxisIndex: 1, yAxisIndex: 1, data: area, showSymbol: false, smooth: true, lineStyle: { color: '#2563eb', width: 1.6 }, areaStyle: { color: 'rgba(59,130,246,.12)' }, name: 'km²', markLine: cursor },
      ],
    };
  }, [storm, frames, tMin, total, tall]);

  return (
    <ReactECharts
      option={option}
      notMerge
      style={{ height: tall ? 270 : 122, width: '100%', cursor: 'pointer' }}
      onEvents={{
        click: (e: { value?: unknown }) => {
          const v = Array.isArray(e.value) ? Number(e.value[0]) : NaN;
          if (Number.isFinite(v)) onSeek(Math.max(0, Math.min(total, v)));
        },
      }}
      onChartReady={(chart) => {
        const zr = chart.getZr();
        zr.on('click', (ev: { offsetX: number; offsetY: number }) => {
          const pt = chart.convertFromPixel({ gridIndex: 1 }, [ev.offsetX, ev.offsetY]) as number[] | undefined;
          if (pt && Number.isFinite(pt[0])) onSeek(Math.max(0, Math.min(total, pt[0])));
        });
      }}
    />
  );
}
