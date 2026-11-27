export const nf = (v: number | null | undefined, dp = 0): string =>
  v === null || v === undefined || Number.isNaN(v)
    ? '—'
    : v.toLocaleString('en-GB', { minimumFractionDigits: dp, maximumFractionDigits: dp });

export const km2 = (v: number | null | undefined, dp = 1) =>
  v === null || v === undefined ? '—' : `${nf(v, dp)} km²`;

export const pct = (v: number | null | undefined, dp = 1) =>
  v === null || v === undefined ? '—' : `${nf(v, dp)}%`;

export const ftFromM = (m: number) => m * 3.280839895;
export const mFromFt = (f: number) => f / 3.280839895;

export const dateOrNA = (d?: string | null) =>
  !d || d.startsWith('0000') ? 'Data not available' : d;

/** Colour + wording for every data-status badge in the portal. */
export const statusMeta: Record<
  string,
  { label: string; cls: string; short: string }
> = {
  verified: {
    label: 'Verified data',
    short: 'Verified',
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
  'verified-model': {
    label: 'Own model output — real result, not an observation',
    short: 'Model output',
    cls: 'bg-sky-50 text-sky-800 border-sky-300',
  },
  generalised: {
    label: 'Real data, simplified for display — do not quote areas',
    short: 'Generalised',
    cls: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  pending: {
    label: 'Awaiting data — layer defined, nothing to show yet',
    short: 'Pending',
    cls: 'bg-slate-100 text-slate-600 border-slate-300',
  },
  demo: {
    label: 'DEMO DATA — NOT FOR REAL USE',
    short: 'DEMO',
    cls: 'bg-rose-50 text-rose-800 border-rose-300',
  },
};

/** SCS curve-number runoff, in mm. Kept here so the UI and the docs agree. */
export function scsRunoff(rainMm: number, cn: number): number {
  const S = 25400 / cn - 254;
  const Ia = 0.2 * S;
  if (rainMm <= Ia) return 0;
  return ((rainMm - Ia) ** 2) / (rainMm + 0.8 * S);
}

/** NRCS conversion from average (AMC II) to wet (AMC III) antecedent moisture. */
export const cnWet = (cn2: number) => (23 * cn2) / (10 + 0.13 * cn2);

/** Area-weighted SCS runoff over a curve-number distribution, in mm.
 *  This is how the district figures in runoff.json are produced: each CN class
 *  gets its own runoff, weighted by the share of the area it covers. */
export function scsRunoffWeighted(
  rainMm: number,
  dist: { cn: number; pct_area: number }[],
  wet = false,
): number {
  const total = dist.reduce((s, d) => s + d.pct_area, 0) || 1;
  return (
    dist.reduce((s, d) => {
      const cn = d.cn >= 100 ? 100 : wet ? Math.min(cnWet(d.cn), 99.9) : d.cn;
      const q = cn >= 100 ? rainMm : scsRunoff(rainMm, cn);
      return s + d.pct_area * q;
    }, 0) / total
  );
}
