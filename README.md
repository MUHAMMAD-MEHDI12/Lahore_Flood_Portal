# Lahore Flood Susceptibility Atlas (LFSA)

A flood information and decision-support portal for Lahore, Pakistan.

**This is a scenario explorer, not a forecast or early-warning system.** It shows what a
given rainfall would do according to a hydraulic model built from open data. It does not
predict floods, issue warnings, or give evacuation advice.

An independent student research project. Not affiliated with, endorsed by, or approved by
any government department or agency.

---

## What is real and what is demo

Phase 1 deliberately mixes real data with clearly-labelled placeholders. Every layer,
table and figure in the portal carries a status badge, and the status lives in the data
files themselves — not in the interface code.

| Status | Meaning |
|---|---|
| **Verified** | Real measured or officially published data. |
| **Model output** | Real output of this project's own HEC-RAS model — a real number, but a model result, not an observation. |
| **Generalised** | Real data simplified for display. Do not quote areas from it. |
| **DEMO** | Placeholder that exists only to prove the interface works. Never quote it. |

### Real in Phase 1

- **Project boundary** — Lahore district (1,798.2 km²) and the model area, district + 3 km
  (2,527.7 km²). Single polygons, EPSG:4326, validated.
- **Flood depth, Scenario S1** — the actual HEC-RAS 7.0.2 rain-on-grid result for 30 mm in
  2 hours. 266,903 cells, 100 m mesh on 15 m sub-grid terrain, volume accounting error
  0.00001%.
- **Depth–area table** — counted directly on the native 15 m raster. 489.1 km² above
  0.1 ft, 146.5 km² above 1 ft, 15.3 km² above 3 ft. Maximum depth 10.74 m (35.24 ft).
- **Terrain validation and correction** — GEM-15 15 m DEM, with the 10 m bias and the
  west-to-east tilt diagnosed and corrected against three independent DEMs.
- **Land cover** — ESA WorldCover 10 m. Built-up 552 km² (21.8%), cropland 57%.
- **Soil and curve number** — ISRIC SoilGrids. Loam, Hydrologic Soil Group C. Mean CN 84.9
  district-wide, 90.0 in built-up areas.
- **Runoff analysis** — SCS curve-number runoff for 30/60/90 mm, for average and wet soil.
- **Water bodies** — polygonised from the WorldCover water mask.
- **GEM-15 terrain tiles** — the tilt-corrected 15 m DTM cut into 477 Terrarium raster-dem
  tiles (z8–13, 19 MB) for the hillshade, elevation colour and 3D view. Tiles store
  elevation − 200 m so the 3D edge does not fall to sea level; add 200 m to any value read
  from them.
- **August 2025 Ravi flood figures** — each with a named source and URL.

### Pending

- **3D buildings** — the layer is defined (`buildings_3d`, height field `height_m`) and waits
  for the building-height data from the supervisor. See `DATA_TEMPLATES.md`.

### Demo in Phase 1

River gauge readings, rainfall series, flood-category thresholds, flood-extent event
polygons, the hazard/vulnerability/risk grid, all impact figures, drains, pumping
stations, waterlogging hotspots, and every emergency facility and helpline.

Emergency contact numbers are the literal string `DEMO-000-0000` on purpose. Facility
positions were generated at random inside the district boundary and correspond to nothing
on the ground.

---

## Known limitations — read before quoting anything

1. **The depth figures are an upper bound.** Scenario S1 has no infiltration and no
   drainage, so every millimetre of rain became runoff. The curve-number analysis shows
   real runoff would be about 25% of rainfall district-wide, not 100%.
2. **The model has never been validated.** It has not been compared with any observed
   flood. Mapping the August 2025 extent from Sentinel-1 SAR is the outstanding step that
   would turn this from plausible into tested.
3. **Riverine flooding is not modelled.** The Ravi flood bunds are not in the terrain, so
   any riverine run would spread water where embankments would hold it.
4. **The terrain correction is a DEM fusion, not a measurement.** It assumes Copernicus
   GLO-30 is correct at wavelengths longer than 1 km. No ground control was used.
5. **No administrative breakdown is possible.** The supplied boundary is a single polygon
   with no subdivisions. Tehsil boundaries were not invented; pages that would need them
   say "Data not available" instead.
6. **One outflow boundary only**, so water may pond against the other mesh edges.
7. **Uniform Manning's n of 0.06.** The land-cover-weighted value is 0.0538 and is not yet
   applied.
8. **The HEC-RAS mesh (2,674 km²) is slightly larger than the project boundary
   (2,527.7 km²)** because the 2D perimeter was redrawn by hand in RAS Mapper.

---

## Pages

| Page | What it shows |
|---|---|
| **Map** (first tab) | Depth over the GEM-15 15 m terrain; hillshade / elevation-colour background; **3D view** with adjustable exaggeration; 3D buildings slot; layer switcher, opacity, legend, search, area filter, feature details, measure tool, coordinates, basemaps, PNG export |
| Dashboard | Summary cards, the depth map, alerts, river and rainfall panels |
| **Scenario Lab** | Add your own rainfall scenarios (saved in the browser, export/import as JSON) and compare any two: runoff, infiltration, volume, differences and ratios, side-by-side depth maps where a HEC-RAS run exists |
| River & Rainfall | Gauges, discharge, editable flood-category thresholds, rainfall |
| Flood Extent | Event selector, before/after comparison, timeline, depth–area table |
| Hazard, Vulnerability & Risk | Three separate layers, stated weights, input-readiness table |
| Impact | Exposure categories (all "Data not available"), land cover, datasets needed |
| Urban Flooding | Interactive rainfall-to-runoff explorer, soil sensitivity, drainage network |
| Emergency Response | Facilities, helplines, and an explicit refusal to route |
| Historical Floods | August 2025 and 1988, every figure cited |
| Preparedness | Before / during / after guidance, plus Lahore-specific findings |
| Reports & Data | GeoJSON, CSV and metadata downloads; print to PDF; Phase 2 instructions |
| About & Methodology | Full method from terrain to figures, with every limitation |

---

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
```

| Script | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the built output locally |
| `npm run validate` | Validate `public/data` against `layers.json` |
| `npm run test` | Render every page against the real data and check the figures |
| `npm run check` | validate + test + build |

`npm run check` is the one to run before every deploy.

### What the tests actually check

Beyond rendering all twelve pages, the test suite re-derives the published numbers:

- every depth-area row satisfies `area = cells × 225 m²`, and the percentages match the
  stated reference area;
- cumulative areas decrease as depth increases;
- every published runoff figure matches `Q = (P − Ia)² / (P + 0.8S)` computed from the
  stated curve number, for average and wet soil;
- every demo feature carries its DEMO warning.

If a future edit changes a figure without changing the underlying data, the tests fail.

---

## Technology

React 19, TypeScript, Vite, MapLibre GL JS, Apache ECharts, Tailwind CSS.

No backend, no database, no API key, and no paid service. Basemaps come from
OpenStreetMap, CARTO and Esri tile endpoints that need no token. PDF export uses the
browser's own print-to-PDF.

Routing uses `HashRouter` and the Vite `base` is `./`, so the same build works at a domain
root, inside a GitHub Pages project path, or from any static file server with no rebuild.

See [`DEPLOYMENT.md`](DEPLOYMENT.md) to publish it, and
[`DATA_TEMPLATES.md`](DATA_TEMPLATES.md) to replace demo data with real data.

---

## Attribution

- Terrain: **GEM-15 v1** — © Google, CC-BY 4.0. *"This dataset is produced by Google."*
  Experimental, under review.
- Reference DEMs: Copernicus GLO-30 (ESA/Airbus), ALOS AW3D30 (JAXA), NASADEM (NASA)
- Land cover: **ESA WorldCover 10 m, 2021** — CC-BY 4.0
- Soil: **ISRIC SoilGrids 250 m v2.0** — CC-BY 4.0
- Curve numbers: USDA NRCS **TR-55** (1986)
- Hydraulics: **HEC-RAS 7.0.2**, US Army Corps of Engineers
- Basemaps: © OpenStreetMap contributors, © CARTO, Esri / Maxar / Earthstar Geographics
- August 2025 flood figures: *Dawn* and *The Express Tribune*, cited per figure

No government logo is used and no official approval is implied.

## Licence

Code: MIT. Data retains the licence of its original provider — see the `source` field of
each entry in `public/data/layers.json`.
