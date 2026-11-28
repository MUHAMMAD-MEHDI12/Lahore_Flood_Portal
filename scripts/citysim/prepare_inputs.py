"""Build the per-cell inputs for the city-wide storm runs, and the map layers.

    python3 scripts/citysim/prepare_inputs.py <data-raw dir> [zoom=12]

Reads the open data committed by fetch-data.yml (branch `data-raw`) and writes:
  scripts/citysim/cache/landcover_z<z>.bin   ESA WorldCover class, majority per grid cell
  scripts/citysim/cache/channel_z<z>.bin     1 = river/canal/drain/stream (OSM) or water (WorldCover)
  public/data/storm_layers/natural_water.geojson   OSM water bodies + waterways, for display
The grid is the same Web-Mercator pixel grid run.ts uses (model area bbox at that zoom).
"""
import json, math, os, sys, warnings
warnings.filterwarnings("ignore", category=DeprecationWarning)
import numpy as np
import rasterio
from rasterio.features import rasterize
from shapely.geometry import shape, mapping
from shapely.ops import transform  # noqa: E402

RAW = sys.argv[1]
Z = int(sys.argv[2]) if len(sys.argv) > 2 else 12
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CACHE = os.path.join(ROOT, "scripts/citysim/cache")
os.makedirs(CACHE, exist_ok=True)
WORLD = 256 * 2 ** Z


def lon2px(lon):
    return (np.asarray(lon) + 180) / 360 * WORLD


def lat2px(lat):
    r = np.radians(np.asarray(lat))
    return (1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * WORLD


# grid: same rule as run.ts modelGrid()
gj = json.load(open(os.path.join(ROOT, "public/data/boundary/lahore_model_3km.geojson")))
g = gj["features"][0]["geometry"]
rings = [g["coordinates"][0]] if g["type"] == "Polygon" else [p[0] for p in g["coordinates"]]
allc = np.array([c for r in rings for c in r])
px0 = int(math.floor(lon2px(allc[:, 0]).min())); px1 = int(math.ceil(lon2px(allc[:, 0]).max()))
py0 = int(math.floor(lat2px(allc[:, 1]).min())); py1 = int(math.ceil(lat2px(allc[:, 1]).max()))
nx, ny = px1 - px0, py1 - py0
print("grid", Z, nx, ny)

# ---- land cover: majority class per cell ----
with rasterio.open(os.path.join(RAW, "worldcover_2021.tif")) as src:
    wc = src.read(1)
    T = src.transform
rows, cols = wc.shape
lons = T.c + (np.arange(cols) + 0.5) * T.a
lats = T.f + (np.arange(rows) + 0.5) * T.e
ci = np.floor(lon2px(lons) - px0).astype(int)
cj = np.floor(lat2px(lats) - py0).astype(int)
classes = [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100]
counts = np.zeros((len(classes), ny, nx), np.int32)
okc = (ci >= 0) & (ci < nx)
for r in range(rows):
    j = cj[r]
    if j < 0 or j >= ny:
        continue
    row = wc[r]
    for q, c in enumerate(classes):
        m = (row == c) & okc
        if m.any():
            np.add.at(counts[q, j], ci[m], 1)
lc = np.array(classes, np.uint8)[counts.argmax(0)]
lc[counts.sum(0) == 0] = 40
lc.tofile(os.path.join(CACHE, f"landcover_z{Z}.bin"))
u, n = np.unique(lc, return_counts=True)
print("landcover", dict(zip(u.tolist(), n.tolist())))

# ---- channels + natural water layer ----
feats = []
shapes = []
for line in open(os.path.join(RAW, "osm_water.geojsonseq")):
    f = json.loads(line.strip("\x1e"))
    p = f["properties"]
    gt = f["geometry"]["type"]
    ww = p.get("waterway")
    if gt in ("LineString", "MultiLineString") and ww in ("river", "canal", "drain", "stream", "ditch"):
        feats.append({"type": "Feature", "geometry": f["geometry"], "properties": {"kind": ww, "name": p.get("name")}})
        shapes.append(f["geometry"])
    elif gt in ("Polygon", "MultiPolygon") and (p.get("natural") == "water" or ww == "riverbank" or p.get("landuse") in ("reservoir", "basin")):
        feats.append({"type": "Feature", "geometry": f["geometry"], "properties": {"kind": "water", "name": p.get("name")}})
        shapes.append(f["geometry"])

proj = lambda x, y, z=None: (lon2px(x) - px0, lat2px(y) - py0)
from affine import Affine
pix = [(transform(proj, shape(s)), 1) for s in shapes]
ch = rasterize(pix, out_shape=(ny, nx), transform=Affine.identity(), all_touched=True, dtype="uint8")
ch[lc == 80] = 1
ch.tofile(os.path.join(CACHE, f"channel_z{Z}.bin"))
print("channel cells", int(ch.sum()))

out = os.path.join(ROOT, "public/data/storm_layers")
os.makedirs(out, exist_ok=True)


def rnd(o):
    if isinstance(o, float):
        return round(o, 5)
    if isinstance(o, list):
        return [rnd(x) for x in o]
    return o


# only Lahore District is shown: clip the display layer to the district
_dist = shape(json.load(open(os.path.join(ROOT, "public/data/boundary/lahore_district.geojson")))["features"][0]["geometry"]).buffer(0)
clipped = []
for f in feats:
    gi = shape(f["geometry"]).buffer(0).intersection(_dist) if f["geometry"]["type"].endswith("Polygon") else shape(f["geometry"]).intersection(_dist)
    if gi.is_empty:
        continue
    if gi.geom_type == "GeometryCollection":
        continue
    f["geometry"] = mapping(gi)
    clipped.append(f)
feats = clipped
for f in feats:
    f["geometry"]["coordinates"] = rnd(json.loads(json.dumps(f["geometry"]["coordinates"])))
json.dump({"type": "FeatureCollection",
           "source": "OpenStreetMap contributors (ODbL), Geofabrik extract", "features": feats},
          open(os.path.join(out, "natural_water.geojson"), "w"), separators=(",", ":"))
print("natural water features", len(feats))

# ---------------------------------------------------------------- areas to warn
# Tehsils: OpenStreetMap admin_level=7 polygons (the five current tehsils of
# Lahore District; the HDX COD-AB still has the older two-tehsil split).
# Localities: every cell inside the district takes the name of the nearest OSM
# place point (suburb, neighbourhood, quarter, town, village, hamlet). These are
# NOT official boundaries and are never drawn as such.
from scipy.spatial import cKDTree  # noqa: E402

dist_geom = shape(json.load(open(os.path.join(ROOT, "public/data/boundary/lahore_district.geojson")))["features"][0]["geometry"])
inside = rasterize([(transform(proj, dist_geom), 1)], out_shape=(ny, nx), transform=Affine.identity(), dtype="uint8")

teh_names, teh_shapes = [], []
for line in open(os.path.join(RAW, "osm_admin.geojsonseq")):
    f = json.loads(line.strip("\x1e"))
    p = f["properties"]
    if p.get("admin_level") == "7" and f["geometry"]["type"] in ("Polygon", "MultiPolygon"):
        teh_names.append(p.get("name:en") or p.get("name"))
        teh_shapes.append((transform(proj, shape(f["geometry"])), len(teh_names)))
tehsil = rasterize(teh_shapes, out_shape=(ny, nx), transform=Affine.identity(), dtype="uint8")
tehsil[inside == 0] = 0
print("tehsils", teh_names)

places = []
for line in open(os.path.join(RAW, "osm_places.geojsonseq")):
    f = json.loads(line.strip("\x1e"))
    p = f["properties"]
    if p.get("place") in ("suburb", "neighbourhood", "quarter", "town", "village", "hamlet") and p.get("name"):
        lo, la = f["geometry"]["coordinates"]
        x, y = float(lon2px(lo) - px0), float(lat2px(la) - py0)
        if 0 <= x < nx and 0 <= y < ny and inside[int(y), int(x)]:
            places.append({"name": p.get("name:en") or p["name"], "name_local": p["name"], "place": p["place"],
                           "lon": lo, "lat": la, "x": x, "y": y})
tree = cKDTree([(p["x"], p["y"]) for p in places])
jj, ii = np.nonzero(inside)
_, near = tree.query(np.c_[ii + 0.5, jj + 0.5])
loc = np.full((ny, nx), 65535, np.uint16)
loc[jj, ii] = near
loc.tofile(os.path.join(CACHE, f"locality_z{Z}.bin"))
tehsil.tofile(os.path.join(CACHE, f"tehsil_z{Z}.bin"))
for k, p in enumerate(places):
    sel = loc == k
    vals = tehsil[sel]
    p["tehsil"] = teh_names[np.bincount(vals[vals > 0]).argmax() - 1] if (vals > 0).any() else None
    p["cells"] = int(sel.sum())
print("localities", len(places))

# Population: WorldPop 2020 constrained (people per ~100 m pixel), each pixel
# spread evenly over a 5x5 grid of sample points so the count lands in the
# right 33 m cells. Total is preserved exactly.
with rasterio.open(os.path.join(RAW, "worldpop_2020.tif")) as src:
    wp = src.read(1).astype(np.float64)
    T = src.transform
    nod = src.nodata
wp[(wp < 0) | (wp == nod) | ~np.isfinite(wp)] = 0
pop = np.zeros((ny, nx), np.float64)
R, C = np.nonzero(wp > 0)
for su in (0.1, 0.3, 0.5, 0.7, 0.9):
    for sv in (0.1, 0.3, 0.5, 0.7, 0.9):
        lo = T.c + (C + su) * T.a
        la = T.f + (R + sv) * T.e
        x = np.floor(lon2px(lo) - px0).astype(int)
        y = np.floor(lat2px(la) - py0).astype(int)
        ok = (x >= 0) & (x < nx) & (y >= 0) & (y < ny)
        np.add.at(pop, (y[ok], x[ok]), wp[R[ok], C[ok]] / 25)
pop.astype(np.float32).tofile(os.path.join(CACHE, f"pop_z{Z}.bin"))
print("population in district", int(pop[inside == 1].sum()), "in grid", int(pop.sum()))

# Water crossings: OSM bridges, footbridges, fords and culverts that touch a channel cell
cross = []
for line in open(os.path.join(RAW, "osm_crossings.geojsonseq")):
    f = json.loads(line.strip("\x1e"))
    p = f["properties"]
    hw = p.get("highway")
    kind = ("ford" if (p.get("ford") not in (None, "no") or hw == "ford") else
            "culvert" if p.get("tunnel") == "culvert" else
            "footbridge" if hw in ("footway", "path", "pedestrian", "steps", "cycleway") else
            "road bridge" if (p.get("bridge") not in (None, "no") and hw) else None)
    if not kind:
        continue
    gpx = transform(proj, shape(f["geometry"]))
    r = rasterize([(gpx.buffer(0.5) if gpx.geom_type == "Point" else gpx, 1)], out_shape=(ny, nx),
                  transform=Affine.identity(), all_touched=True, dtype="uint8")
    cells = np.flatnonzero(r.ravel() & (ch.ravel() > 0) & (inside.ravel() > 0))
    if len(cells) == 0:
        continue
    c = gpx.centroid
    cross.append({"kind": kind, "name": p.get("name:en") or p.get("name"), "osm": f"{p.get('@type')}/{p.get('@id')}",
                  "lon": round(float(np.interp(0, [0], [0])) or 0, 1), "x": float(c.x), "y": float(c.y),
                  "cells": cells.tolist()})
for c in cross:
    c["lon"] = round(float(((c["x"] + px0) / WORLD) * 360 - 180), 6)
    yy = (c["y"] + py0) / WORLD
    c["lat"] = round(float(math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * yy))))), 6)
print("crossings over water", {k: sum(1 for c in cross if c["kind"] == k) for k in ("footbridge", "road bridge", "ford", "culvert")})

json.dump({"tehsils": teh_names, "localities": [{k: v for k, v in p.items() if k not in ("x", "y")} for p in places],
           "crossings": cross,
           "sources": {
               "tehsils": "OpenStreetMap admin_level=7 (ODbL), Geofabrik extract " + json.load(open(os.path.join(RAW, "manifest.json")))["sources"]["osm_admin"].get("osm_timestamp", ""),
               "localities": "Nearest OpenStreetMap place point (suburb/neighbourhood/quarter/town/village/hamlet) — not an official boundary",
               "population": "WorldPop 2020 constrained (CC BY 4.0), people per 100 m pixel",
               "crossings": "OpenStreetMap bridges, footbridges, fords and culverts that cross a mapped waterway"}},
          open(os.path.join(CACHE, f"units_z{Z}.json"), "w"))
