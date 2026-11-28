"""Features for the 3D city view (runs in layers3d.yml).

    python build_3d_layers.py <raw dir> <out dir>

Writes newline-delimited GeoJSON for tippecanoe:
  buildings.geojsonseq  every Overture building footprint in the model area.
      h  = height in metres when the source gives it (OpenStreetMap height,
           or building:levels x 3.2 m); otherwise absent
      hs = 'osm-height' | 'osm-levels' | 'none'
      c  = 0..4 colour index (decoration only, from the feature id)
  trees.geojsonseq      tree crowns: OpenStreetMap natural=tree points, plus one
      crown every ~20 m on ESA WorldCover 2021 "tree cover" pixels (10 m), as a
      small hexagon with r (crown radius, m) and h (top height, m) — the size is a
      display convention, not a measurement.
  roads.geojsonseq      OSM roads (for placing illustrative vehicles)
"""
import hashlib, json, math, os, sys
import numpy as np
import duckdb
import rasterio

from shapely.geometry import shape, Point
from shapely.prepared import prep

RAW, OUT = sys.argv[1], sys.argv[2]
# Only Lahore District is shown: every feature must touch the district polygon.
_d = json.load(open(os.path.join(os.path.dirname(__file__), "..", "..", "public/data/boundary/lahore_district.geojson")))
DIST = prep(shape(_d["features"][0]["geometry"]))
os.makedirs(OUT, exist_ok=True)
W, S, E, N = map(float, os.environ.get("BBOX", "73.96,31.17,74.69,31.75").split(","))

# ---------------------------------------------------------------- buildings
con = duckdb.connect()
con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
rows = con.execute("""
SELECT id, ST_AsGeoJSON(geometry) g, height, num_floors, sources[1].dataset ds
FROM read_parquet('buildings.parquet')
""").fetchall()
stats = {"total": 0, "osm-height": 0, "osm-levels": 0, "none": 0}
with open(os.path.join(OUT, "buildings.geojsonseq"), "w") as f:
    for bid, g, h, fl, ds in rows:
        if not DIST.intersects(shape(json.loads(g))):
            continue
        p = {"c": int(hashlib.md5(str(bid).encode()).hexdigest()[:2], 16) % 5}
        if h is not None and 2 <= h <= 400:
            p["h"] = round(float(h), 1); p["hs"] = "osm-height"
        elif fl is not None and 1 <= fl <= 120:
            p["h"] = round(float(fl) * 3.2, 1); p["hs"] = "osm-levels"
        else:
            p["hs"] = "none"
        stats[p["hs"]] += 1
        stats["total"] += 1
        f.write('{"type":"Feature","properties":%s,"geometry":%s}\n' % (json.dumps(p), g))
print("buildings", stats)

# ---------------------------------------------------------------- trees
# Each tree is drawn as three stacked parts so it reads as a tree, not a block:
# a thin trunk, a wide lower crown and a narrower rounded top. Positions are real
# (OpenStreetMap trees, ESA WorldCover tree-cover pixels); size and shape are a
# display convention, not measurements.
def ngon(lon, lat, r_m, n=10, rot=0.0):
    dlat = r_m / 111320.0
    dlon = r_m / (111320.0 * math.cos(math.radians(lat)))
    ring = [[round(lon + dlon * math.cos(rot + 2 * math.pi * k / n), 7), round(lat + dlat * math.sin(rot + 2 * math.pi * k / n), 7)]
            for k in range(n)]
    ring.append(ring[0])
    return {"type": "Polygon", "coordinates": [ring]}

def tree_parts(lo, la, r, h, g):
    rot = (lo * 1e5 % 1.0) * math.pi
    return [
        {"p": "t", "b": 0, "t": round(h * 0.42, 1), "g": g, "geom": ngon(lo, la, max(0.35, r * 0.12), 6, rot)},
        {"p": "c", "b": round(h * 0.32, 1), "t": round(h * 0.74, 1), "g": g, "geom": ngon(lo, la, r, 10, rot)},
        {"p": "c", "b": round(h * 0.74, 1), "t": round(h, 1), "g": g, "geom": ngon(lo, la, r * 0.62, 8, rot + 0.3)},
    ]

rng = np.random.default_rng(7)
ntree = 0
with open(os.path.join(OUT, "trees.geojsonseq"), "w") as f:
    def put(lo, la, r, h, src):
        global ntree
        g = int(rng.integers(0, 4))
        for part in tree_parts(lo, la, r, h, g):
            geom = part.pop("geom")
            part["s"] = src
            f.write(json.dumps({"type": "Feature", "properties": part, "geometry": geom}) + "\n")
        ntree += 1
    for line in open(os.path.join(RAW, "osm_green.geojsonseq")):
        ft = json.loads(line.strip("\x1e"))
        if ft["properties"].get("natural") == "tree" and ft["geometry"]["type"] == "Point":
            lo, la = ft["geometry"]["coordinates"]
            if DIST.contains(Point(lo, la)):
                put(lo, la, 3.5, 9.0, "osm")
    with rasterio.open(os.path.join(RAW, "worldcover_2021.tif")) as src:
        wc = src.read(1)
        T = src.transform
    rr, cc = np.nonzero(wc == 10)
    keep = ((rr % 2) == 0) & ((cc % 2) == 0)  # one crown per 2x2 pixels (~20 m)
    rr, cc = rr[keep], cc[keep]
    jit = rng.uniform(0.2, 1.8, size=(len(rr), 2))
    rad = rng.uniform(3.0, 5.0, size=len(rr))
    top = rng.uniform(7.0, 13.0, size=len(rr))
    for k in range(len(rr)):
        lo = T.c + (cc[k] + jit[k, 0]) * T.a
        la = T.f + (rr[k] + jit[k, 1]) * T.e
        if DIST.contains(Point(lo, la)):
            put(lo, la, float(rad[k]), float(top[k]), "wc")
print("trees", ntree)

# ---------------------------------------------------------------- parks and green areas (OSM)
npark = 0
with open(os.path.join(OUT, "parks.geojsonseq"), "w") as f:
    for line in open(os.path.join(RAW, "osm_green.geojsonseq")):
        ft = json.loads(line.strip("\x1e"))
        p = ft["properties"]
        if ft["geometry"]["type"] in ("Polygon", "MultiPolygon") and (p.get("leisure") == "park" or p.get("landuse") == "forest" or p.get("natural") == "wood"):
            if DIST.intersects(shape(ft["geometry"])):
                f.write(json.dumps({"type": "Feature", "properties": {"k": p.get("leisure") or p.get("landuse") or p.get("natural")}, "geometry": ft["geometry"]}) + "\n")
                npark += 1
print("parks", npark)

# ---------------------------------------------------------------- green ground (ESA WorldCover)
# Tree cover, shrubland and grassland pixels, merged into ~30 m blocks and outlined, so
# green ground shows as light green on the map. Real land cover; the colour is a style.
from rasterio.features import shapes as _shapes
from shapely.geometry import mapping as _mapping
g10 = np.isin(wc, (10, 20, 30)).astype(np.uint8)
H, W2 = (g10.shape[0] // 3) * 3, (g10.shape[1] // 3) * 3
blk = g10[:H, :W2].reshape(H // 3, 3, W2 // 3, 3).sum(axis=(1, 3)) >= 5
T3 = T * T.scale(3, 3)
ngreen = 0
with open(os.path.join(OUT, "greens.geojsonseq"), "w") as f:
    for geom, val in _shapes(blk.astype(np.uint8), mask=blk, transform=T3):
        g = shape(geom).simplify(0.00012)
        if g.is_empty or g.area < 2e-8 or not DIST.intersects(g):
            continue
        f.write(json.dumps({"type": "Feature", "properties": {}, "geometry": _mapping(g)}) + "\n")
        ngreen += 1
print("greens", ngreen)

# ---------------------------------------------------------------- roads
keep_hw = {"motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified",
           "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link", "service", "living_street"}
nr = 0
with open(os.path.join(OUT, "roads.geojsonseq"), "w") as f:
    for line in open(os.path.join(RAW, "osm_roads.geojsonseq")):
        ft = json.loads(line.strip("\x1e"))
        hw = ft["properties"].get("highway")
        if hw in keep_hw and ft["geometry"]["type"] == "LineString" and DIST.intersects(shape(ft["geometry"])):
            f.write(json.dumps({"type": "Feature", "properties": {"hw": hw, "name": ft["properties"].get("name:en") or ft["properties"].get("name")},
                                "geometry": ft["geometry"]}) + "\n")
            nr += 1
print("roads", nr)
json.dump({"buildings": stats, "trees": ntree, "parks": npark, "roads": nr}, open(os.path.join(OUT, "layers3d_stats.json"), "w"))
