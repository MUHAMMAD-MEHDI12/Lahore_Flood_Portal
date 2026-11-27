import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';

const AXIS = '#94a3b8';
const GRID = '#e2e8f0';
const INK = '#334155';

/** Shared chart chrome so every chart in the portal reads as one system. */
export function base(option: EChartsOption): EChartsOption {
  return {
    textStyle: { fontFamily: 'Inter, system-ui, sans-serif', color: INK },
    grid: { left: 56, right: 18, top: 28, bottom: 44, containLabel: true },
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#fff',
      borderColor: GRID,
      borderWidth: 1,
      textStyle: { color: INK, fontSize: 12 },
      extraCssText: 'box-shadow:0 2px 8px rgba(0,0,0,.08);border-radius:6px;',
    },
    ...option,
    xAxis: Array.isArray(option.xAxis)
      ? option.xAxis
      : {
          axisLine: { lineStyle: { color: AXIS } },
          axisTick: { show: false },
          axisLabel: { color: AXIS, fontSize: 11 },
          splitLine: { show: false },
          ...(option.xAxis as object),
        },
    yAxis: Array.isArray(option.yAxis)
      ? option.yAxis
      : {
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: AXIS, fontSize: 11 },
          splitLine: { lineStyle: { color: GRID } },
          ...(option.yAxis as object),
        },
  };
}

export default function Chart({
  option,
  height = 300,
  ariaLabel,
}: {
  option: EChartsOption;
  height?: number;
  ariaLabel: string;
}) {
  return (
    <div role="img" aria-label={ariaLabel}>
      <ReactECharts
        option={base(option)}
        style={{ height, width: '100%' }}
        notMerge
        opts={{ renderer: 'canvas' }}
      />
    </div>
  );
}

export const SERIES_COLOURS = ['#2563eb', '#ea580c', '#0d9488', '#ca8a04', '#9333ea', '#dc2626'];
