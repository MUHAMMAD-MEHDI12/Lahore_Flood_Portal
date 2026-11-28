/**
 * Smoke test: render every route with the real data files and assert that
 * nothing throws, that the real figures reach the screen, and that every
 * demo page carries its warning.
 *
 * maplibre-gl and ECharts are stubbed because jsdom has no WebGL or canvas;
 * everything else — data loading, formatting, the whole component tree — is real.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('maplibre-gl', () => {
  class FakeMap {
    doubleClickZoom = { enable() {}, disable() {} };
    on() {}
    off() {}
    once() {}
    remove() {}
    addControl() {}
    addSource() {}
    addLayer() {}
    removeLayer() {}
    removeSource() {}
    getLayer() {
      return undefined;
    }
    getSource() {
      return undefined;
    }
    setStyle() {}
    setFilter() {}
    setPaintProperty() {}
    fitBounds() {}
    isStyleLoaded() {
      return false;
    }
    queryRenderedFeatures() {
      return [];
    }
    triggerRepaint() {}
    setTerrain() {}
    setLayoutProperty() {}
    flyTo() {}
    getZoom() { return 10; }
    moveLayer() {}
    getCanvas() {
      return { style: {}, toDataURL: () => 'data:,' };
    }
  }
  class FakeBounds {
    extend() {}
    isEmpty() {
      return true;
    }
  }
  return {
    Map: FakeMap,
    LngLatBounds: FakeBounds,
    GeoJSONSource: class {},
    NavigationControl: class {},
    ScaleControl: class {},
    Popup: class {
      setLngLat() { return this; }
      setHTML() { return this; }
      addTo() { return this; }
      remove() {}
    },
    setWorkerUrl: () => {},
    addProtocol: () => {},
    Marker: class {
      setLngLat() { return this; }
      addTo() { return this; }
      remove() {}
      getElement() { return document.createElement('div'); }
    },
  };
});

vi.mock('echarts-for-react', () => ({
  default: ({ option }: { option: unknown }) => {
    // Touch the option so a malformed chart spec still surfaces as a render error.
    JSON.stringify(option, (_k, v) => (typeof v === 'function' ? 'fn' : v));
    return <div data-testid="chart" />;
  },
}));

const PUBLIC = join(process.cwd(), 'public');

beforeAll(() => {
  // Serve public/data from disk, exactly as the deployed app fetches it.
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = String(input).replace(/^\.?\//, '').split('?')[0];
    try {
      const body = readFileSync(join(PUBLIC, url), 'utf8');
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
  vi.stubGlobal('URL', Object.assign(globalThis.URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});

afterEach(cleanup);

const ROUTES: [string, string, string[]][] = [
  // path, a string that must appear, extra strings that must appear
  ['/', 'Flood depth and warnings', ['Example storms', 'My simulations', 'Alerts', 'Severe storm (1 in 10 years)', '74 mm / 3 h', 'Raining now', 'Flooded ≥ 15 cm', 'Out of bank', 'Hazard', 'Lightning', 'Ahmed', 'Street photos', 'Riverine (Ravi) · Coming soon', 'Flash flood (rain)', "Bird's-eye flight"]],
  ['/map', 'Terrain & 3D', ['Start animation', 'Test rain on an area', 'Make it rain', 'Draw an area', 'Basemap', 'Layers', 'GEM-15 background', '3D buildings', 'Data not supplied yet']],
  ['/dashboard', 'Dashboard', ['146.5', '14.35', 'interpolation artifact', 'upper bound']],
  ['/scenarios', 'Scenario Lab', ['S1 — 30 mm in 2 h', 'S3 — 90 mm in 6 h', '11.3 mm', '63.2 mm', 'Compare two scenarios']],
  ['/river-rainfall', 'River & Rainfall', ['DEMO DATA', '219,770']],
  ['/flood-extent', 'Flood Extent', ['489.1', '450.5', 'Two ways to read the same model result', 'The model run ends here']],
  ['/risk', 'Hazard, Vulnerability & Risk', ['DEMO DATA', 'Method']],
  ['/impact', 'Impact', ['Data not available', 'DEMO DATA']],
  ['/urban-flooding', 'Urban Flooding', ['552', 'Riverine', 'curve number']],
  ['/emergency', 'Emergency Response', ['Do not use this page in an emergency', 'DEMO-000-0000']],
  ['/historical', 'Historical Floods', ['219,770', '250,000']],
  ['/preparedness', 'Preparedness', ['Before a flood', 'general advice']],
  ['/reports', 'Reports & Data', ['Layer catalogue', 'Depth']],
  ['/methodology', 'About & Methodology', ['GEM-15', 'Depth (Max) is not a snapshot']],
];

describe('every route renders with real data', () => {
  for (const [path, must, extras] of ROUTES) {
    it(`${path} renders and shows its key content`, async () => {
      const App = (await import('../App')).default;
      render(
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/*" element={<App />} />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(
        () => {
          expect(screen.queryByText(/Loading /)).toBeNull();
        },
        { timeout: 8000 },
      );

      const text = document.body.textContent ?? '';
      expect(text).toContain(must);
      for (const e of extras) expect(text).toContain(e);
      // No page may surface a load failure.
      expect(text).not.toContain('Could not load this data');
    });
  }
});

async function renderAt(path: string) {
  const App = (await import('../App')).default;
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/*" element={<App />} />
      </Routes>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.queryByText(/Loading /)).toBeNull(), { timeout: 8000 });
}

describe('Rain test panel', () => {
  it('asks for an area before it will run', async () => {
    await renderAt('/map');
    // the area is drawn by hand only — no place search
    expect(document.body.textContent).not.toContain('Find a place');
    const run = screen.getByRole('button', { name: /Make it rain/ });
    expect((run as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Draw an area/ }));
    expect(document.body.textContent).toContain('Click on the map to add corners');
    const finish = screen.getByRole('button', { name: /Finish area/ });
    expect((finish as HTMLButtonElement).disabled).toBe(true); // fewer than 3 corners
  });
});

describe('Scenario Lab', () => {
  it('rejects an invalid scenario with inline errors and does not add it', async () => {
    window.localStorage.clear();
    await renderAt('/scenarios');
    fireEvent.click(screen.getByRole('button', { name: 'Add scenario' }));
    expect(document.body.textContent).toContain('Give the scenario a name.');
    expect(document.body.textContent).toContain('Enter the rainfall total in mm.');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Too much' } });
    fireEvent.change(screen.getByLabelText('Rainfall total (mm)'), { target: { value: '900' } });
    fireEvent.change(screen.getByLabelText('Duration (hours)'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add scenario' }));
    expect(document.body.textContent).toContain('Rainfall must be between 1 and 500 mm.');
    expect(screen.queryByText('Mine')).toBeNull();
  });

  it('adds a valid scenario, selects it as B, saves it and computes it', async () => {
    window.localStorage.clear();
    await renderAt('/scenarios');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Test burst' } });
    fireEvent.change(screen.getByLabelText('Rainfall total (mm)'), { target: { value: '60' } });
    fireEvent.change(screen.getByLabelText('Duration (hours)'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add scenario' }));
    const text = document.body.textContent ?? '';
    expect(text).toContain('Added “Test burst”');
    expect(text).toContain('B — Test burst');
    expect(text).toContain('60.0 mm/h');
    // 60 mm on built-up CN 90 = 35.8 mm, the published urban figure
    expect(text).toContain('35.8 mm');
    const stored = JSON.parse(window.localStorage.getItem('lfsa.scenarios.v1') ?? '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0].rain_mm).toBe(60);
  });
});

describe('data integrity reaches the UI', () => {
  it('district runoff figures are the area-weighted SCS values', async () => {
    const { scsRunoffWeighted } = await import('../lib/format');
    const ro = JSON.parse(readFileSync(join(PUBLIC, 'data/real/runoff.json'), 'utf8'));
    const dist = ro.curve_number.distribution;
    for (const r of ro.runoff.district) {
      expect(Math.abs(scsRunoffWeighted(r.rain_mm, dist) - r.runoff_mm), `${r.rain_mm} mm`).toBeLessThan(0.06);
    }
    for (const r of ro.runoff.district_wet_soil) {
      expect(Math.abs(scsRunoffWeighted(r.rain_mm, dist, true) - r.runoff_mm), `${r.rain_mm} mm wet`).toBeLessThan(0.06);
    }
  });

  it('the per-cell depth table is internally consistent and shallower than the RAS export', () => {
    const da = JSON.parse(readFileSync(join(PUBLIC, 'data/real/depth_area.json'), 'utf8'));
    const pc = da.per_cell.thresholds;
    for (const t of pc) expect(Math.abs((t.cells * 225) / 1e6 - t.area_km2)).toBeLessThan(0.06);
    for (let i = 1; i < pc.length; i++) expect(pc[i].area_km2).toBeLessThanOrEqual(pc[i - 1].area_km2);
    expect(da.per_cell.max_depth.m).toBeLessThan(da.max_depth.m);
  });

  it('the animation metadata is complete and physically sensible', () => {
    const m = JSON.parse(readFileSync(join(PUBLIC, 'data/animation/s1/meta.json'), 'utf8'));
    expect(m.frames).toHaveLength(13);
    expect(m.frames[0].minute).toBe(0);
    expect(m.frames[12].minute).toBe(120);
    // rain accumulates to the scenario total, and flooded area never shrinks while it rains
    expect(m.frames[12].rain_cumulative_mm).toBeCloseTo(30, 0);
    for (let i = 1; i < 13; i++) {
      expect(m.frames[i].rain_cumulative_mm).toBeGreaterThan(m.frames[i - 1].rain_cumulative_mm);
      expect(m.frames[i].wet_area_km2['gt_0.1ft']).toBeGreaterThanOrEqual(m.frames[i - 1].wet_area_km2['gt_0.1ft']);
    }
    // the last step agrees with the per-cell maximum table to within a few percent
    const da = JSON.parse(readFileSync(join(PUBLIC, 'data/real/depth_area.json'), 'utf8'));
    const pcMax = da.per_cell.thresholds.find((t: { ft: number }) => t.ft === 0.1).area_km2;
    expect(Math.abs(m.frames[12].wet_area_km2['gt_0.1ft'] - pcMax) / pcMax).toBeLessThan(0.03);
  });

  it('terrain tiles decode to plausible Lahore elevations', async () => {
    const t = JSON.parse(readFileSync(join(PUBLIC, 'data/terrain/terrain.json'), 'utf8'));
    expect(t.encoding).toBe('terrarium');
    expect(t.elevation_m.p50).toBeGreaterThan(195);
    expect(t.elevation_m.p50).toBeLessThan(230);
    expect(t.tiles).toBeGreaterThan(100);
  });

  it('every layer in the registry has a source and a known status', () => {
    const cfg = JSON.parse(readFileSync(join(PUBLIC, 'data/layers.json'), 'utf8'));
    const ok = ['verified', 'verified-model', 'generalised', 'demo', 'pending'];
    for (const l of cfg.layers) {
      expect(l.source, `${l.id} source`).toBeTruthy();
      expect(ok, `${l.id} status`).toContain(l.status);
      if (l.type === 'raster-dem') expect(l.crs).toMatch(/3857/);
      else expect(l.crs).toBe('EPSG:4326');
    }
  });

  it('the depth-area table is internally consistent', () => {
    const da = JSON.parse(readFileSync(join(PUBLIC, 'data/real/depth_area.json'), 'utf8'));
    for (const t of da.thresholds) {
      // area = cells x 225 m2, to within rounding
      expect(Math.abs((t.cells * 225) / 1e6 - t.area_km2)).toBeLessThan(0.06);
      // percentage matches the stated reference area
      expect(Math.abs((100 * t.area_km2) / da.reference_area_km2 - t.pct_of_model_area)).toBeLessThan(0.02);
    }
    // cumulative thresholds must decrease as depth increases
    const areas = da.thresholds.map((t: { area_km2: number }) => t.area_km2);
    for (let i = 1; i < areas.length; i++) expect(areas[i]).toBeLessThan(areas[i - 1]);
  });

  it('the published runoff figures match the SCS formula', async () => {
    const { scsRunoff, cnWet } = await import('../lib/format');
    const ro = JSON.parse(readFileSync(join(PUBLIC, 'data/real/runoff.json'), 'utf8'));
    const cnU = ro.curve_number.mean_urban;
    for (const r of ro.runoff.urban) {
      expect(Math.abs(scsRunoff(r.rain_mm, cnU) - r.runoff_mm)).toBeLessThan(0.1);
    }
    for (const r of ro.runoff.urban_wet_soil) {
      expect(Math.abs(scsRunoff(r.rain_mm, cnWet(cnU)) - r.runoff_mm)).toBeLessThan(0.15);
    }
    for (const r of ro.runoff.soil_group_sensitivity_30mm) {
      expect(Math.abs(scsRunoff(30, r.cn_builtup) - r.runoff_mm)).toBeLessThan(0.1);
    }
  });

  it('no demo feature is missing its warning', () => {
    const cfg = JSON.parse(readFileSync(join(PUBLIC, 'data/layers.json'), 'utf8'));
    for (const l of cfg.layers.filter((x: { status: string; available?: boolean }) => x.status === 'demo' && x.available !== false)) {
      const fc = JSON.parse(readFileSync(join(PUBLIC, l.path), 'utf8'));
      for (const f of fc.features) {
        expect(f.properties.warning, `${l.id}`).toBe('DEMO DATA - NOT FOR REAL USE');
      }
    }
  });
});
