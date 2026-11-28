"""Road network for the illustrative traffic layer.

    python3 scripts/preprocessing/build_traffic.py <data-raw dir>

Reads osm_roads.geojsonseq (OpenStreetMap, from fetch-data.yml) and writes
public/data/traffic/14/<x>_<y>.json: the drivable roads of Lahore District, split
at every junction, one file per z14 tile (by the middle of each road piece).

Each file: {"e": [[ax, ay, bx, by, cls, oneway, level, lanes, tunnel, [dx, dy, ...]], ...]}
  ax, ay / bx, by  end points, integer 1e-6 degrees (junction keys: equal = same node)
  cls      0 motorway 1 trunk 2 primary 3 secondary 4 tertiary 5 minor 6 service
  oneway   1 = only a→b, 0 = both ways (roundabouts count as one-way)
  level    OSM layer; bridges at least 1, tunnels at most -1
  lanes    OSM lanes if mapped, else 0
  tunnel   1 = tunnel or covered road (cars there are hidden)
  dx, dy   inner points, as steps from the previous point (1e-6 degrees)
Only for the moving cars on the map: not used by the flood model.
"""
import json, math, os, sys
from collections import defaultdict
from shapely.geometry import shape, Point
from shapely.prepared import prep

RAW = sys.argv[1]
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "public/data/traffic/14")
os.makedirs(OUT, exist_ok=True)
Z = 14

CLS = {"motorway": 0, "motorway_link": 0, "trunk": 1, "trunk_link": 1, "primary": 2, "primary_link": 2,
       "secondary": 3, "secondary_link": 3, "tertiary": 4, "tertiary_link": 4,
       "unclassified": 5, "residential": 5, "living_street": 5, "service": 6}

dist = json.load(open(os.path.join(ROOT, "public/data/boundary/lahore_district.geojson")))
district = prep(shape(dist["features"][0]["geometry"]).buffer(0.003))


def q(v):
    return int(round(v * 1e6))


ways = []
for line in open(os.path.join(RAW, "osm_roads.geojsonseq"), encoding="utf8"):
    line = line.strip().lstrip("\x1e")
    if not line:
        continue
    f = json.loads(line)
    p = f["properties"]
    g = f["geometry"]
    if g["type"] != "LineString":
        continue
    hw = p.get("highway")
    if hw not in CLS:
        continue
    if hw == "service" and p.get("service") in ("parking_aisle", "driveway", "drive-through"):
        continue
    if p.get("access") in ("no", "private") or p.get("motor_vehicle") in ("no", "private") or p.get("area") == "yes":
        continue
    pts = [(q(x), q(y)) for x, y in g["coordinates"]]
    pts = [pt for i, pt in enumerate(pts) if i == 0 or pt != pts[i - 1]]
    if len(pts) < 2:
        continue
    ow = p.get("oneway", "")
    oneway = 0
    if ow in ("yes", "1", "true") or p.get("junction") in ("roundabout", "circular") or hw in ("motorway",):
        oneway = 1
    if ow == "-1":
        oneway = 1
        pts = pts[::-1]
    try:
        level = int(float(p.get("layer", "0")))
    except ValueError:
        level = 0
    if p.get("bridge") not in (None, "no"):
        level = max(level, 1)
    tunnel = 1 if (p.get("tunnel") not in (None, "no") or p.get("covered") == "yes") else 0
    if tunnel:
        level = min(level, -1)
    try:
        lanes = int(float(str(p.get("lanes", "0")).split(";")[0]))
    except ValueError:
        lanes = 0
    ways.append((pts, CLS[hw], oneway, level, max(0, min(lanes, 8)), tunnel))

# a node is a junction if more than one way uses it, or a way passes it twice
use = defaultdict(int)
for pts, *_ in ways:
    for pt in pts:
        use[pt] += 1
    use[pts[0]] += 1
    use[pts[-1]] += 1

tiles = defaultdict(list)
n_edges = 0
for pts, cls, oneway, level, lanes, tunnel in ways:
    start = 0
    for i in range(1, len(pts)):
        if i == len(pts) - 1 or use[pts[i]] > 1:
            seg = pts[start:i + 1]
            start = i
            mid = seg[len(seg) // 2] if len(seg) > 2 else ((seg[0][0] + seg[-1][0]) // 2, (seg[0][1] + seg[-1][1]) // 2)
            lon, lat = mid[0] / 1e6, mid[1] / 1e6
            if not district.contains(Point(lon, lat)):
                continue
            n = 2 ** Z
            tx = int((lon + 180) / 360 * n)
            r = math.radians(lat)
            ty = int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)
            inner = []
            for k in range(1, len(seg) - 1):
                inner += [seg[k][0] - seg[k - 1][0], seg[k][1] - seg[k - 1][1]]
            tiles[(tx, ty)].append([seg[0][0], seg[0][1], seg[-1][0], seg[-1][1], cls, oneway, level, lanes, tunnel, inner])
            n_edges += 1

for f in os.listdir(OUT):
    os.remove(os.path.join(OUT, f))
total = 0
for (tx, ty), edges in tiles.items():
    s = json.dumps({"e": edges}, separators=(",", ":"))
    total += len(s)
    open(os.path.join(OUT, f"{tx}_{ty}.json"), "w").write(s)
json.dump({"z": Z, "tiles": sorted(f"{x}_{y}" for x, y in tiles), "edges": n_edges,
           "source": "OpenStreetMap contributors (ODbL), drivable roads only",
           "note": "For the illustrative traffic layer only. Not real or live traffic."},
          open(os.path.join(ROOT, "public/data/traffic/index.json"), "w"))
print("ways", len(ways), "edges", n_edges, "tiles", len(tiles), "MB", round(total / 1e6, 1))
