// Storm definitions for the city-wide view. Every depth here is traceable:
// design storms come from the published Lahore IDF study, project scenarios
// from the project brief (the same storms run in HEC-RAS).

export const IDF_SOURCE = {
  citation:
    'Ahmed, R. & Ali, S. (2016) Modelling of intensity-duration-frequency curves for Lahore City using frequency analysis. WIT Transactions on Ecology and the Environment 210, 725-733. doi:10.2495/SDP160611',
  station: 'PMD Lahore (Pakistan Balloon Observatory, Jail Road), annual maximum daily rainfall 1960-2014',
  distribution: 'Log-Pearson Type III (best fit in the study)',
  formula: 'I = 25.08 * T^0.302 / D^0.67  (I mm/h, T years, D hours)',
  caveat:
    'Sub-daily intensities in the study are derived from daily maxima with the Indian Meteorological Department reduction formula, not from recording gauges. Durations under 1 hour used to shape the storm are extrapolated from the fitted formula.',
  // Table 4 of the study, mm/h
  table_lp3: {
    2: { 1: 27.65, 2: 17.42, 3: 13.09, 6: 8.24 },
    5: { 1: 41.16, 2: 25.93, 3: 19.68, 6: 12.39 },
    10: { 1: 50.92, 2: 32.08, 3: 24.67, 6: 15.54 },
    25: { 1: 64.09, 2: 40.37, 3: 31.74, 6: 19.99 },
    50: { 1: 74.48, 2: 46.32, 3: 37.58, 6: 23.67 },
  },
};

const idf = (T, Dh) => (25.08 * T ** 0.302) / Dh ** 0.67;

/** Alternating-block hyetograph: total depth from the study's table, shape from its formula. */
function designHyeto(T, Dh, blockMin = 10) {
  const n = Math.round((Dh * 60) / blockMin);
  const cum = [];
  for (let k = 1; k <= n; k++) cum.push(idf(T, (k * blockMin) / 60) * ((k * blockMin) / 60));
  const inc = cum.map((c, i) => c - (i ? cum[i - 1] : 0));
  const total = IDF_SOURCE.table_lp3[T][Dh] * Dh;
  const scale = total / cum[n - 1];
  const out = new Array(n).fill(0);
  const mid = Math.floor((n - 1) / 2);
  inc.forEach((v, i) => {
    const off = Math.ceil(i / 2) * (i % 2 ? 1 : -1);
    out[Math.min(n - 1, Math.max(0, mid + off))] += v * scale;
  });
  return out.map((v) => Math.round(v * 100) / 100);
}

const uniform = (mm, Dh, blockMin = 10) => {
  const n = Math.round((Dh * 60) / blockMin);
  return new Array(n).fill(Math.round((mm / n) * 1000) / 1000);
};

export const STORMS = [
  { id: 'd2_2h', group: 'example', name: 'Common monsoon storm', rp: 2, duration_h: 2, hyeto: designHyeto(2, 2) },
  { id: 'd10_3h', group: 'example', name: 'Severe storm', rp: 10, duration_h: 3, hyeto: designHyeto(10, 3) },
  { id: 'd25_1h', group: 'example', name: 'Short cloudburst', rp: 25, duration_h: 1, hyeto: designHyeto(25, 1) },
  { id: 'd50_6h', group: 'example', name: 'Extreme event', rp: 50, duration_h: 6, hyeto: designHyeto(50, 6) },
  { id: 'S1', group: 'project', name: 'S1 — 30 mm in 2 h (HEC-RAS scenario)', duration_h: 2, hyeto: uniform(30, 2) },
  { id: 'S2', group: 'project', name: 'S2 — 60 mm in 4 h', duration_h: 4, hyeto: uniform(60, 4) },
  { id: 'S3', group: 'project', name: 'S3 — 90 mm in 6 h', duration_h: 6, hyeto: uniform(90, 6) },
].map((s) => ({
  ...s,
  block_min: 10,
  total_mm: Math.round(s.hyeto.reduce((a, b) => a + b, 0) * 10) / 10,
  sim_hours: Math.max(6, s.duration_h + 3),
}));
