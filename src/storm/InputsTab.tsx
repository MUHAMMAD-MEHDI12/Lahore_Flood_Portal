/**
 * Every input behind the Storm view, with an honest label:
 *   Real      measured or mapped data, used as published
 *   Estimated derived from real data by a model or statistics
 *   Assumed   a value or rule chosen for this demo
 *   Dummy     placeholder or illustration only — never quote it
 */
type Label = 'Real' | 'Estimated' | 'Assumed' | 'Dummy';

const ROWS: { input: string; label: Label; note: string }[] = [
  { input: 'Lahore District boundary', label: 'Real', note: 'Boundary supplied for this project; everything outside it is hidden.' },
  { input: 'Terrain: GEM-15 DTM (bare earth), 15 m', label: 'Real', note: 'Google GEM-15 "dtm" band, tilt-corrected against Copernicus GLO-30. Resampled to ~33 m for the city-wide runs (16 m in the rain test).' },
  { input: 'Ravi channel depth in the terrain', label: 'Assumed', note: 'Burned 4 m below the surface; not surveyed bathymetry.' },
  { input: 'Design storms (1 in 2, 10, 25, 50 years)', label: 'Estimated', note: 'Total depth from the Lahore IDF study (PMD Jail Road 1960-2014, Log-Pearson III). Sub-daily values in that study are derived from daily maxima.' },
  { input: 'Storm shape (10-minute blocks)', label: 'Assumed', note: 'Alternating-block pattern from the same IDF curve.' },
  { input: 'Project scenarios S1 30 mm/2 h, S2 60 mm/4 h, S3 90 mm/6 h', label: 'Assumed', note: 'Scenario values from the project brief; rain at a steady rate (15 mm/h for S1 and S2).' },
  { input: 'Land cover', label: 'Real', note: 'ESA WorldCover 2021, 10 m.' },
  { input: 'Soil group (HSG C)', label: 'Estimated', note: 'From ISRIC SoilGrids 250 m sand/clay.' },
  { input: 'Curve numbers (rain losses)', label: 'Estimated', note: 'NRCS TR-55 lookup by land cover and soil group.' },
  { input: "Manning's n (ground roughness)", label: 'Assumed', note: 'Textbook value per land-cover class.' },
  { input: 'Drains and sewers', label: 'Assumed', note: 'Not modelled: no water is removed by WASA drains or pumps, so depths are an upper bound.' },
  { input: 'River (Ravi) inflow', label: 'Assumed', note: 'Not in these runs. Riverine flooding is "Coming soon".' },
  { input: 'Flood depths, speeds, hazard, timings', label: 'Estimated', note: 'Model output (local-inertial solver), uncalibrated — not checked against observed floods yet.' },
  { input: 'Hazard classes H1-H6', label: 'Real', note: 'Published thresholds, Australian Rainfall and Runoff 2019.' },
  { input: 'Population', label: 'Estimated', note: 'WorldPop 2020 constrained (modelled people per 100 m).' },
  { input: 'Tehsils', label: 'Real', note: 'OpenStreetMap admin level 7.' },
  { input: 'Localities', label: 'Estimated', note: 'Area nearest each OpenStreetMap place name; not an official boundary.' },
  { input: 'Warning levels (severe / warning / watch)', label: 'Assumed', note: 'Rule chosen for this demo: share of built-up ground under 15 / 50 cm.' },
  { input: 'Warning response (30-70%, 5-40 min, 1 m/s)', label: 'Assumed', note: 'Not measured in Lahore.' },
  { input: 'Bridges, footbridges, fords, culverts', label: 'Real', note: 'OpenStreetMap. The "cut at 0.3 m" rule is assumed.' },
  { input: 'Building footprints', label: 'Real', note: 'Overture Maps (Google Open Buildings, Microsoft, OpenStreetMap).' },
  { input: 'Building heights', label: 'Assumed', note: 'OSM height where mapped (under 1%, real). All others are shown at 6 m: that height is assumed, not measured. Sir\'s height data will replace this.' },
  { input: 'Building colours and roofs', label: 'Dummy', note: 'Decoration only. Wall and roof colours (cream, terracotta, blue-grey, sand-yellow, lilac) are a display style, picked per building, and mean nothing.' },
  { input: 'Light-green ground', label: 'Real', note: 'Tree, shrub and grass cover from ESA WorldCover 2021 (merged into ~30 m blocks), plus OpenStreetMap parks. The light green colour is a style.' },
  { input: 'Tree shapes, parks colour, roads style', label: 'Dummy', note: 'Decoration only: trunk-and-crown shapes, greens and white roads are a display style. Tree and park positions and roads themselves are real (WorldCover, OpenStreetMap).' },
  { input: 'Water sheen and ripples', label: 'Dummy', note: 'Decoration only: the faint glint on standing water, and ripples that move faster where the model water is faster. They never change where the water is or how deep it is.' },
  { input: 'Clouds, falling rain, wet ground, lightning', label: 'Dummy', note: 'Decoration only. Rain falls at the scenario\'s rate (mm/h), the same everywhere, and stops when the scenario\'s rain stops.' },
  { input: 'Traffic (cars, motorcycles, rickshaws, buses, trucks)', label: 'Dummy', note: 'Illustrative only, not real or live. Roads, one-way streets, bridges and tunnels from OpenStreetMap; the vehicles, their mix and speeds are made up. Not linked to the rain or the flood. Off by default.' },
  { input: 'Raindrops (live flow) direction', label: 'Estimated', note: 'Speed is from the model frames; the saved frames have no direction, so it is worked out from the slope of the modelled water surface. Off by default.' },
  { input: 'Buildings in the full-district view', label: 'Real', note: 'Same real footprints, drawn flat. To stay light, some of the smallest buildings in the densest areas are left out at that zoom; all buildings appear when you zoom in. No building is added or moved.' },
  { input: 'Trees', label: 'Estimated', note: 'Positions from WorldCover tree cover and OSM; crown size and height are assumed.' },
  { input: 'People & vehicles', label: 'Dummy', note: 'Illustration only, placed along roads.' },
  { input: 'Rain streaks and lightning', label: 'Dummy', note: 'Decoration; the water comes from the model.' },
  { input: 'Street photos', label: 'Real', note: 'Mapillary, CC BY-SA 4.0 — taken on other days, not during these storms.' },
  { input: 'Basemap and place names', label: 'Real', note: 'Esri, HERE, Garmin, OpenStreetMap contributors.' },
];

const TONE: Record<Label, string> = {
  Real: 'border-emerald-400 bg-emerald-50 text-emerald-800',
  Estimated: 'border-sky-400 bg-sky-50 text-sky-800',
  Assumed: 'border-amber-400 bg-amber-50 text-amber-800',
  Dummy: 'border-rose-400 bg-rose-50 text-rose-800',
};

export default function InputsTab() {
  return (
    <div className="mt-2 text-[11px]">
      <p className="rounded bg-slate-100 p-2 leading-snug text-slate-700">
        <b>Demo version.</b> Real data will be added after analysis. Each input is labelled:{' '}
        {(['Real', 'Estimated', 'Assumed', 'Dummy'] as Label[]).map((l) => (
          <span key={l} className={`mr-1 inline-block rounded border px-1 text-[10px] ${TONE[l]}`}>{l}</span>
        ))}
      </p>
      <table className="mt-2 w-full border-collapse">
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.input} className="border-b border-slate-100 align-top">
              <td className="py-1 pr-1">
                <p className="font-medium text-slate-800">{r.input}</p>
                <p className="text-[10px] leading-snug text-slate-500">{r.note}</p>
              </td>
              <td className="py-1"><span className={`inline-block rounded border px-1 text-[10px] ${TONE[r.label]}`}>{r.label}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export { ROWS as INPUT_ROWS };
