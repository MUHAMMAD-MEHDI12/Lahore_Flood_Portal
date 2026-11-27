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
