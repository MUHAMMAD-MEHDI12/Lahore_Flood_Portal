import { Card, ErrorBox, Loading, PageHeader, SourceNote, Table } from '../components/ui';
import { useJson, useLayers } from '../lib/data';
import { nf } from '../lib/format';
import type { ModelRun, Runoff, Terrain } from '../lib/schemas';

export default function Methodology() {
  const layers = useLayers();
  const te = useJson<Terrain>('data/real/terrain.json');
  const run = useJson<ModelRun>('data/real/model_run.json');
  const ro = useJson<Runoff>('data/real/runoff.json');

  if (te.loading || run.loading || ro.loading || layers.loading) return <Loading what="the methodology" />;
  if (te.error) return <ErrorBox message={te.error} />;
  if (!te.data || !run.data || !ro.data) return <ErrorBox message="Methodology data is empty." />;

  const m = run.data.model;

  return (
    <div className="prose-page max-w-4xl">
      <PageHeader
        title="About &amp; Methodology"
        intro="What this portal is, where every number came from, and — just as importantly — what it cannot tell you."
      />

      <Card title="What this is" className="mb-5">
        <p>
          The Lahore Flood Susceptibility Atlas is an independent student research project. It
          explores <strong>scenarios</strong>: what a given rainfall would do to Lahore according to a
          hydraulic model built from open data. It is not a forecast, not an early-warning system,
          and not an official product of any government department.
        </p>
        <p>
          Two kinds of flooding affect Lahore, and this project treats them separately because they
          behave differently. <strong>Pluvial</strong> flooding is rain falling on the city itself —
          that is what has been modelled. <strong>Riverine</strong> flooding comes down the River Ravi
          from the upper catchment — that has <em>not</em> been modelled, because the flood bunds
          along the Ravi are not yet in the terrain, and a run without them would spread water where
          embankments would hold it.
        </p>
      </Card>

      <h2>1. Terrain — and the two errors found in it</h2>

      <Card title="Dataset" status="verified" className="mb-4">
        <Table
          columns={['Property', 'Value']}
          rows={Object.entries(te.data.dataset).map(([k, v]) => [k.replace(/_/g, ' '), String(v)])}
        />
        <p className="mt-3 text-sm">
          Lahore is almost flat — about 25 m of relief across the whole district. A 30 m DEM blurs the
          very features that decide where water goes, so the newer 15 m product was worth the
          validation effort it required.
        </p>
      </Card>

      <Card title="Validation — four tests" status="verified" className="mb-4">
        <Table
          columns={['Test', 'Result', 'Verdict']}
          rows={te.data.validation.map((v) => [
            v.test,
            v.result,
            v.verdict === 'pass' ? (
              <span key={v.test} className="font-medium text-emerald-700">Pass</span>
            ) : (
              <span key={v.test} className="font-medium text-rose-700">Fail</span>
            ),
          ])}
        />
        <p className="mt-3 text-sm">
          The roughness test is the one that justified correcting the data rather than discarding it.
          GEM-15 was <em>smoother</em> than Copernicus (0.153 m against 0.340 m), which means the 10 m
          offset and the west-to-east tilt were long-wavelength errors in an otherwise fine-detailed
          surface — not random noise.
        </p>
      </Card>

      <Card title="Correction" status="verified" className="mb-5">
        <p className="font-mono text-sm">{te.data.correction.formula}</p>
        <p className="mt-2 text-sm">
          The difference between GEM-15 and Copernicus was computed, smoothed with a{' '}
          {te.data.correction.sigma_km} km low-pass filter so only the broad error survived, and
          subtracted. Fine detail was left untouched.
        </p>
        <Table
          columns={['Metric', 'Before', 'After', 'Target']}
          numeric={[1, 2]}
          rows={te.data.correction.before_after.map((b) => [
            b.metric,
            nf(b.before, 3),
            nf(b.after, 3),
            String(b.target),
          ])}
        />
        <p className="mt-3 rounded border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">
          <strong>{te.data.correction.kind}.</strong> {te.data.correction.assumption} The unchanged
          roughness confirms the 15 m detail survived, but it does not prove the absolute heights are
          right. Only ground control or ICESat-2 would do that.
        </p>
        <SourceNote source={te.data.source} date={te.data.data_date} status="verified" />
      </Card>

      <Card title="Conditioning — and one decision worth explaining" className="mb-5">
        <Table
          columns={['Step', 'Setting']}
          rows={Object.entries(te.data.conditioning).map(([k, v]) => [
            k.replace(/_/g, ' '),
            typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v),
          ])}
        />
        <p className="mt-3 text-sm">
          Depressions were <strong>not</strong> filled. Sink filling is routine in river-network
          work, where an unbroken downhill path matters. In 2D rain-on-grid modelling it is wrong:
          HEC-RAS ponds water in depressions, which is exactly what happens in reality, and filling
          them would erase the underpasses and low plots where Lahore actually floods. An early
          attempt at filling raised 40.6% of cells by up to 33 m — a clear sign the step did not
          belong here.
        </p>
      </Card>

      <h2>2. Land cover and soil</h2>

      <Card status="verified" className="mb-5">
        <Table
          columns={['Class', '% of area', 'Area (km²)', "Manning's n", 'CN on soil group C']}
          numeric={[1, 2, 3, 4]}
          rows={[...ro.data.land_cover.classes]
            .sort((a, b) => b.pct - a.pct)
            .map((c) => [c.name, nf(c.pct, 1), nf(c.area_km2), nf(c.manning_n, 3), c.cn_c])}
        />
        <p className="mt-3 text-sm">
          Soil texture from SoilGrids is {ro.data.soil.sand_pct.p50}% sand,{' '}
          {ro.data.soil.silt_pct_derived}% silt and {ro.data.soil.clay_pct.p50}% clay — a{' '}
          <strong>{ro.data.soil.texture}</strong>, which places Lahore in Hydrologic Soil Group{' '}
          <strong>{ro.data.soil.hsg}</strong> ({ro.data.soil.hsg_meaning}) under the published USDA
          criteria. {ro.data.soil.note}
        </p>
        <SourceNote source={ro.data.land_cover.source} date={ro.data.data_date} status="verified" />
      </Card>

      <h2>3. The hydraulic model</h2>

      <Card status="verified-model" className="mb-5">
        <Table
          columns={['Setting', 'Value']}
          rows={[
            ['Software', m.software],
            ['Method', m.method],
            ['Solver', m.solver],
            ['Mesh cells', nf(m.mesh_cells)],
            ['Nominal cell size', `${m.nominal_cell_size_m} m`],
            ['Computation interval', `${m.computation_interval_s} s`],
            ['Terrain', m.terrain],
            ['Mesh area', `${nf(m.mesh_area_km2)} km²`],
            ['Project boundary area', `${nf(m.project_boundary_area_km2, 1)} km²`],
            ["Manning's n", `${m.manning_n} — ${m.manning_note}`],
            ['Boundary conditions', m.boundary_conditions],
            ['Infiltration', m.infiltration],
            ['Drainage', m.drainage],
            ['Rainfall', `${run.data.rainfall.intensity_mm_per_hr} mm/h for ${run.data.rainfall.duration_hr} h = ${run.data.rainfall.total_mm} mm`],
            ['Run time', `${m.run_time_min} minutes`],
            ['Volume accounting error', `${m.volume_accounting_error_pct}%`],
          ]}
        />
        <p className="mt-3 text-sm">
          The mesh is coarser than the terrain on purpose. HEC-RAS sub-grid terrain lets a 100 m
          computation cell carry the full 15 m elevation detail in its stage-storage relationship, so
          the model runs in minutes while still seeing the small features.
        </p>
        <p className="mt-2 text-sm">
          The volume accounting error of {m.volume_accounting_error_pct}% is the model's own water
          balance: the rain that fell is accounted for by the water stored plus the water that left.
          It shows the numerics are sound. It says nothing about whether the model matches reality.
        </p>
      </Card>

      <h2>4. From the result to the figures</h2>

      <Card className="mb-5">
        <ol>
          <li>
            RAS Mapper exported <strong>Depth (Max)</strong> as a GeoTIFF on the native 15 m grid.
          </li>
          <li>Metres were converted to feet by multiplying by 3.280839895.</li>
          <li>
            For each threshold, cells deeper than that value were <strong>counted</strong> and
            multiplied by the cell area of 225 m². No interpolation, no curve fitting — only counting
            and multiplication.
          </li>
          <li>
            Thresholds are <strong>cumulative</strong>: “greater than 1 ft” includes everything
            deeper than 1 ft, so the classes nest rather than sitting side by side.
          </li>
        </ol>
        <p className="rounded border border-amber-200 bg-amber-50 p-2.5 text-sm text-amber-900">
          <strong>Depth (Max) is not a snapshot.</strong> It is the highest level each cell reached at
          any point in the event, and different cells peak at different times. It therefore cannot be
          summed to obtain a water volume — doing so counts the same water in every cell it passed
          through. An early attempt at exactly this check reported 169% of the rainfall still on the
          ground, which is impossible; the valid water-balance check is the model's own volume
          accounting error.
        </p>
      </Card>

      <Card title="Two readings of the same depth result" className="mb-5">
        <p>
          RAS Mapper can draw the water surface <em>horizontal</em> in each cell — the level the 2D
          solver actually computes — or <em>sloping</em>, interpolated between neighbouring cells for a
          smoother picture. The Depth (Max) raster used for the main tables was exported with the
          sloping option. Checking it against the computed cell levels in the plan HDF showed that it
          reads deeper: median +0.12 m, and at its deepest pixels up to 12 m above the cell's own
          computed water surface. Its 10.74 m maximum is therefore an interpolation artifact; the
          computed cell maximum is 4.37 m. Both tables are shown on the Flood Extent page.
        </p>
      </Card>

      <Card title="Water-movement animation" className="mb-5">
        <p>
          The animation on the Map page plays the plan's own time series: water surface per cell and
          velocity per face, written every 10 minutes from 00:00 to 02:00 (13 steps). Depth for each
          15 m pixel is the cell's water surface minus the GEM-15 ground under it. Cell velocity
          vectors are recovered from the face-normal velocities by least squares. Between outputs the
          depth is interpolated linearly. The rain drops illustrate the modelled rain rate; the flow
          particles move in the modelled direction at an exaggerated on-screen speed.
        </p>
      </Card>

      <h2>5. What this portal cannot tell you</h2>

      <Card className="mb-5">
        <ul>
          {run.data.caveats.map((c) => (
            <li key={c}>{c}</li>
          ))}
          {ro.data.runoff.caveats.map((c) => (
            <li key={c}>{c}</li>
          ))}
          <li>
            No hazard, vulnerability, risk or impact analysis has been carried out. Those pages show
            placeholder data and say so.
          </li>
          <li>
            No administrative breakdown is possible: the supplied boundary is a single polygon with
            no subdivisions, and inventing tehsil boundaries was refused.
          </li>
        </ul>
        <p className="rounded border border-rose-200 bg-rose-50 p-2.5 text-sm text-rose-900">
          The single most important gap is <strong>validation</strong>. This model has never been
          compared with an observed flood. Until the August 2025 Ravi extent is mapped from Sentinel-1
          SAR and set against a modelled run, every figure here is plausible rather than tested.
        </p>
      </Card>

      <h2>6. Next steps, in order</h2>

      <Card className="mb-5">
        <ol>
          <li>
            Load the curve-number grid as a HEC-RAS infiltration layer (SCS method, Ia ratio 0.2) and
            re-run S1. Expected effect: runoff falls from 100% of rainfall to roughly 25% district-wide.
          </li>
          <li>Apply spatially varied Manning's n from land cover in place of the uniform 0.06.</li>
          <li>Add outflow boundary lines on the remaining perimeter edges.</li>
          <li>Run S2 (60 mm / 4 h) and S3 (90–100 mm / 3–6 h).</li>
          <li>
            Burn the Ravi flood bunds into the terrain from Punjab Irrigation Department survey data,
            which unblocks any riverine modelling.
          </li>
          <li>
            Map the observed extent of 28–29 August 2025 from Sentinel-1 and validate against it.
          </li>
          <li>Check absolute DEM accuracy against ICESat-2 ATL08 ground returns.</li>
          <li>Request the WASA drainage network, PMD rainfall records and bund cross-sections.</li>
        </ol>
      </Card>

      <h2>7. Data sources and licences</h2>

      <Card className="mb-5">
        <Table
          columns={['Dataset', 'Provider', 'Licence or status']}
          rows={[
            ['GEM-15 v1 DSM/DTM, 15 m', 'Google', 'CC-BY 4.0 — "This dataset is produced by Google". Experimental, under review.'],
            ['Copernicus GLO-30 DEM', 'ESA / Airbus', 'Free, with attribution'],
            ['ALOS AW3D30', 'JAXA', 'Free, with attribution'],
            ['NASADEM', 'NASA', 'Public domain'],
            ['WorldCover 10 m, 2021', 'ESA', 'CC-BY 4.0'],
            ['SoilGrids 250 m v2.0', 'ISRIC', 'CC-BY 4.0'],
            ['TR-55 curve number tables', 'USDA NRCS (1986)', 'Public domain'],
            ['HEC-RAS 7.0.2', 'US Army Corps of Engineers', 'Public domain software'],
            ['Basemaps', 'OpenStreetMap contributors, CARTO, Esri', 'ODbL / provider terms'],
            ['August 2025 flood figures', 'Dawn, The Express Tribune', 'Cited per figure; see Historical Floods'],
            ['Project boundary', 'Supplied by the project', 'Single polygon, EPSG:4326, no attributes'],
          ]}
        />
      </Card>

      <h2>8. Reproducing this</h2>

      <Card className="mb-5">
        <p>
          The terrain pipeline, curve-number build and depth analysis were run in Python (rasterio,
          geopandas, scipy, scikit-image) against Google Earth Engine exports. The hydraulic model is
          a HEC-RAS 7.0.2 project. The portal itself is React, TypeScript, Vite, MapLibre GL JS and
          Apache ECharts, with no backend and no API keys.
        </p>
        <p>
          Every figure quoted in this portal is held in a JSON file under <code>public/data/</code>{' '}
          with its own <code>source</code>, <code>data_date</code> and <code>status</code>, and{' '}
          <code>npm run validate</code> checks all of them. Nothing is hard-coded into a component.
        </p>
        <p className="text-sm text-slate-500">
          Layer registry schema {layers.data?.schema_version}, updated {layers.data?.updated}.
        </p>
      </Card>
    </div>
  );
}
