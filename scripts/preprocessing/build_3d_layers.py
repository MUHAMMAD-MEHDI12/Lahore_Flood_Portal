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
def hexagon(lon, lat, r_m):
    dlat = r_m / 111320.0
    dlon = r_m / (111320.0 * math.cos(math.radians(lat)))
    ring = [[round(lon + dlon * math.cos(a), 7), round(lat + dlat * math.sin(a), 7)]
            for a in (math.radians(30 + 60 * k) for k in range(7))]
    return {"type": "Polygon", "coordinates": [ring]}

rng = np.random.default_rng(7)
ntree = 0
with open(os.path.join(OUT, "trees.geojsonseq"), "w") as f:
    for line in open(os.path.join(RAW, "osm_green.geojsonseq")):
        ft = json.loads(line.strip("\x1e"))
        if ft["properties"].get("natural") == "tree" and ft["geometry"]["type"] == "Point":
            lo, la = ft["geometry"]["coordinates"]
            if not DIST.contains(Point(lo, la)):
                continue
            f.write(json.dumps({"type": "Feature", "properties": {"r": 3.5, "h": 9, "s": "osm"},
                                "geometry": hexagon(lo, la, 3.5)}) + "\n")
            ntree += 1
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
        if not DIST.contains(Point(lo, la)):
            continue
        f.write(json.dumps({"type": "Feature", "properties": {"r": round(float(rad[k]), 1), "h": round(float(top[k]), 1), "s": "wc"},
                            "geometry": hexagon(lo, la, float(rad[k]))}) + "\n")
        ntree += 1
print("trees", ntree)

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
json.dump({"buildings": stats, "trees": ntree, "roads": nr}, open(os.path.join(OUT, "layers3d_stats.json"), "w"))
