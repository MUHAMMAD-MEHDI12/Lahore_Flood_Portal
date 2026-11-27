# Data templates — replacing demo data with real data (Phase 2)

Data is kept entirely separate from the interface. To swap a dataset you edit files under
`public/data/` and one entry in `public/data/layers.json`. **No component code changes.**

Run `npm run validate` after every change. It will tell you exactly what is wrong.

---

## The rules

1. **Vectors**: GeoJSON, `FeatureCollection`, **EPSG:4326** (lon, lat). No `crs` member —
   RFC 7946 GeoJSON is always 4326. Compute areas and lengths in **EPSG:32643** (UTM 43N),
   never in degrees.
2. **Tables**: JSON (or CSV) with a `status` field at the top level.
3. **Rasters**: a PNG overlay plus a sidecar JSON giving its four corner coordinates — see
   below. Or Cloud Optimized GeoTIFF if you later add a tile server.
4. **Stable IDs**: any layer that will be joined to a table needs an `area_id` on every
   feature. Keep the same ID across versions.
5. **Demo data must say so**: every demo feature needs
   `"warning": "DEMO DATA - NOT FOR REAL USE"` in its properties, and every demo table
   needs the same string at the top level. The validator enforces this.
6. **Missing is not zero.** If a value is unknown, use `null`. The interface prints
   "Data not available". Never write `0` for an unknown.

---

## Required fields on every layer

| Field | Required | Notes |
|---|---|---|
| `id` | yes | Unique, lowercase, no spaces. Used in URLs and layer names. |
| `name` | yes | What the user sees in the layer switcher. |
| `group` | yes | Heading it appears under. |
| `path` | yes | Relative to `public/`, e.g. `data/boundary/tehsils.geojson`. |
| `type` | yes | One of the five types below. |
| `source` | yes | Who produced it. Be specific — this is printed in the UI and in exports. |
| `status` | yes | `verified` · `verified-model` · `generalised` · `demo` |
| `crs` | yes | Must be `EPSG:4326`. |
| `data_date` | strongly advised | ISO date. A `verified` layer without one raises a warning. |
| `style` | by type | See below. |
| `units` | optional | Printed in layer details. |
| `area_km2` | optional | Computed in UTM 43N, shown in the catalogue. |
| `area_caveat` | optional | Use when the mapped area is not the true area. |
| `labelField` | optional | Property to label points by. |
| `defaultOn` | optional | Whether the layer starts switched on. |

---

## Template: polygon layer

```json
{
  "id": "tehsils",
  "name": "Tehsil boundaries",
  "group": "Boundaries",
  "path": "data/boundary/tehsils.geojson",
  "type": "geojson-polygon",
  "style": { "line": "#1e3a8a", "lineWidth": 1.5, "fill": null },
  "units": null,
  "source": "Pakistan COD-AB administrative boundaries, OCHA / HDX",
  "data_date": "2024-01-01",
  "status": "verified",
  "area_km2": 1798.2,
  "crs": "EPSG:4326",
  "defaultOn": false
}
```

Each feature's properties:

```json
{ "area_id": "PK-PB-LHR-01", "name": "Lahore Cantt", "level": "tehsil",
  "source": "OCHA COD-AB", "status": "verified" }
```

Add a tehsil layer with `area_id` values and the "flooded area by administrative unit"
tables on the Flood Extent and Impact pages become possible.

## Template: line layer

```json
{
  "id": "drains",
  "name": "Storm drains",
  "group": "Urban flooding",
  "path": "data/urban/drains.geojson",
  "type": "geojson-line",
  "style": { "line": "#7c3aed", "lineWidth": 2 },
  "units": "cusecs",
  "source": "WASA Lahore drainage network, supplied 2026-12-01",
  "data_date": "2026-12-01",
  "status": "verified",
  "crs": "EPSG:4326"
}
```

## Template: point layer

```json
{
  "id": "gauges",
  "name": "River gauges",
  "group": "River and rainfall",
  "path": "data/river/gauges.geojson",
  "type": "geojson-point",
  "style": { "colour": "#0c4a6e", "radius": 7 },
  "labelField": "name",
  "units": "cusecs",
  "source": "Punjab Irrigation Department, surveyed gauge coordinates",
  "data_date": "2026-12-01",
  "status": "verified",
  "crs": "EPSG:4326"
}
```

## Template: classified polygon layer (hazard, vulnerability, risk)

```json
{
  "id": "hazard",
  "name": "Flood hazard",
  "group": "Risk",
  "path": "data/risk/hazard.geojson",
  "type": "geojson-classified",
  "classField": "hazard_class",
  "classLabels": { "1": "Very low", "2": "Low", "3": "Moderate", "4": "High", "5": "Very high" },
  "classColours": { "1": "#eff6ff", "2": "#bfdbfe", "3": "#60a5fa", "4": "#2563eb", "5": "#1e3a8a" },
  "units": "class 1-5",
  "source": "Own analysis: depth, slope, distance to river, rainfall return period",
  "data_date": "2026-12-15",
  "status": "verified-model",
  "crs": "EPSG:4326"
}
```

`classField` must exist on every feature, and every value must have an entry in
`classColours`.

## Template: 3D buildings (when the height data arrives)

The layer is already registered in `layers.json` as `buildings_3d` with
`"available": false`. To switch it on:

1. Save footprints as `public/data/buildings/buildings.geojson` — Polygon or MultiPolygon,
   EPSG:4326.
2. Every feature needs `height_m`: building height in metres above ground, a number ≥ 0.
   If the data gives storeys instead, convert (about 3 m per storey) and say so in `source`.
3. In `layers.json`, on `buildings_3d`: set `"available": true`, `"status": "verified"`,
   write the real `source` and `data_date`.
4. `npm run validate` checks every building has a numeric, non-negative `height_m`.

```json
{ "type": "Feature",
  "properties": { "building_id": "B000123", "height_m": 12.5, "use": "residential" },
  "geometry": { "type": "Polygon", "coordinates": [[[74.31, 31.52], [74.3102, 31.52], [74.3102, 31.5202], [74.31, 31.5202], [74.31, 31.52]]] } }
```

Large building sets (over ~30 MB of GeoJSON) load slowly in a browser. If that happens,
convert them to vector tiles (PMTiles via `tippecanoe`) — the layer entry then changes,
not the components.

## Template: a new scenario with a depth map

1. Run the scenario in HEC-RAS and export Depth (Max) from RAS Mapper.
2. Run `scripts/preprocessing/make_depth_layer.py` on it to get the PNG and sidecar JSON.
3. Register the PNG in `layers.json` (template below).
4. In `public/data/scenarios.json`, set that scenario's `depth_layer` to the new layer id.

The Scenario Lab then shows its depth map next to any other scenario's.

## Template: raster overlay

```json
{
  "id": "flood_depth_s2",
  "name": "Flood depth — S2 (60 mm / 4 h)",
  "group": "Flood model",
  "path": "data/raster/flood_depth_s2.png",
  "metaPath": "data/raster/flood_depth_s2.json",
  "type": "image-raster",
  "units": "ft",
  "source": "Own HEC-RAS 7.0.2 run, Depth (Max)",
  "data_date": "2026-12-05",
  "status": "verified-model",
  "crs": "EPSG:4326"
}
```

The sidecar JSON must give the four corners in EPSG:4326, clockwise from top-left:

```json
{
  "status": "verified-model",
  "title": "Flood depth (maximum) — Scenario S2",
  "scenario": "S2 — 60 mm / 4 h",
  "source": "Own HEC-RAS 7.0.2 run",
  "data_date": "2026-12-05",
  "units": "feet",
  "crs": "EPSG:4326",
  "bounds": { "west": 73.92, "south": 31.15, "east": 74.72, "north": 31.77 },
  "coordinates": [[73.92, 31.77], [74.72, 31.77], [74.72, 31.15], [73.92, 31.15]],
  "pixels": [2400, 1885],
  "classes": [
    { "label": "0.1 - 0.25 ft", "min_ft": 0.1, "max_ft": 0.25, "colour": "#deebf7" },
    { "label": "> 3 ft", "min_ft": 3, "max_ft": null, "colour": "#08306b" }
  ],
  "depth_area_native_15m": [
    { "ft": 0.5, "cells": 1299174, "area_km2": 292.3 }
  ],
  "note": "Quote areas from depth_area_native_15m, counted on the native 15 m raster."
}
```

### Making the PNG from a HEC-RAS depth raster

The script used for Scenario S1 is reusable — change `SRC` and the output names:

```python
# reproject the UTM result to EPSG:4326, classify to an indexed PNG, write the sidecar
# see the project notes for make_depth_layer.py
```

Two points that matter:

- Reproject with a **maximum** filter, not bilinear, so no deep cell is averaged away.
- Count areas on the **native 15 m** raster, never on the reprojected display version.

## Template: table

```json
{
  "status": "verified",
  "title": "Ravi discharge at Shahdara",
  "source": "Flood Forecasting Division, PMD",
  "data_date": "2026-12-01",
  "units": "cusecs",
  "days": ["2026-08-20", "2026-08-21"],
  "discharge_cusecs": [21000, 24500]
}
```

Register it under `tables` in `layers.json`:

```json
{ "id": "discharge", "path": "data/river/discharge.json", "status": "verified" }
```

The `status` in `layers.json` and the `status` inside the file must match — the validator
checks this, so a file cannot be quietly promoted from demo to verified in one place only.

---

## What the validator checks

```bash
npm run validate
```

- Required fields present; no duplicate layer `id`.
- `status` is one of the four known values; `crs` is `EPSG:4326`.
- File exists at `path`, and parses.
- GeoJSON is a non-empty `FeatureCollection` with no null geometries.
- Geometry types match the declared layer `type`.
- Every coordinate falls inside the Lahore window (73.0–75.5 E, 30.5–32.5 N) — this is the
  check that catches a forgotten reprojection, the single most common mistake.
- `classField` present on every feature of a classified layer.
- Demo layers: every feature carries the DEMO warning.
- Tables: `status` matches `layers.json`; non-demo tables have a `source`.
- Raster: `metaPath` exists, parses, and its four corners are in the Lahore window.

Warnings (not failures) cover a missing `data_date` on verified data, a stray `crs`
member, and features missing their `labelField`.

---

## Priority list for Phase 2

| # | Dataset | Holder | Unblocks |
|---|---|---|---|
| 1 | Ravi flood bund alignment and crest levels | Punjab Irrigation Department | All riverine modelling |
| 2 | Sentinel-1 SAR, 28–29 Aug 2025 | ESA (free via Copernicus) | Model validation — the biggest gap |
| 3 | WASA drainage network and capacity | WASA Lahore | Realistic urban flooding |
| 4 | Hourly rainfall by station | Pakistan Meteorological Department | Real scenarios and return periods |
| 5 | Gauge records and official thresholds | Flood Forecasting Division | River & Rainfall page |
| 6 | Tehsil / union-council boundaries | OCHA COD-AB (free on HDX) | Every administrative breakdown |
| 7 | Population grid | WorldPop (free) | Impact page |
| 8 | Building footprints | Microsoft / OSM (free) | Impact page |
| 9 | Schools and health facilities | Government of Punjab | Impact and Emergency pages |
| 10 | Verified emergency facilities and helplines | PDMA / Rescue 1122 | Emergency Response page |

Items 2, 6, 7 and 8 are free and need no permission — those are the quickest wins.
