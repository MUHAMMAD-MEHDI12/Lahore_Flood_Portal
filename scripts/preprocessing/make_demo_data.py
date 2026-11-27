"""Generate clearly-labelled DEMO data for Phase 1.

Everything written here is placeholder data whose only job is to prove the interface
works. Every feature carries status='demo' and a DEMO DATA warning, and no file
contains a real-looking phone number or a real relief-camp location.
"""
import json
import random

import geopandas as gpd
import numpy as np
from shapely.geometry import LineString, Point, mapping

random.seed(7)
np.random.seed(7)
OUT = "/home/claude/work/lfsa/public/data/demo"
BOUND = "/home/claude/work/lfsa/public/data/boundary/lahore_district.geojson"
WATER = "/home/claude/work/lfsa/public/data/boundary/water_worldcover.geojson"

WARN = "DEMO DATA - NOT FOR REAL USE"
bound = gpd.read_file(BOUND)
poly = bound.geometry.iloc[0]
minx, miny, maxx, maxy = poly.bounds


def pts(n):
    out = []
    while len(out) < n:
        p = Point(random.uniform(minx, maxx), random.uniform(miny, maxy))
        if poly.contains(p):
            out.append(p)
    return out


def write(name, gdf):
    gdf["status"] = "demo"
    gdf["warning"] = WARN
    path = f"{OUT}/{name}.geojson"
    gdf.to_file(path, driver="GeoJSON")
    print(f"  {name}: {len(gdf)} features")


# --- 1. River gauges (names real, positions and all values DEMO) -------------
water = gpd.read_file(WATER).to_crs(4326)
ravi = water.loc[water.geometry.area.idxmax()].geometry
cx, cy = ravi.centroid.x, ravi.centroid.y
gauges = gpd.GeoDataFrame({
    "gauge_id": ["RV-SHD", "RV-SIP", "RV-BLK"],
    "name": ["Shahdara", "Ravi Siphon", "Balloki Headworks"],
    "river": ["Ravi"] * 3,
    "discharge_cusecs": [48500, 46200, 31800],
    "category": ["Low flood", "Low flood", "Normal"],
    "position_note": ["Approximate — replace with the surveyed gauge coordinate"] * 3,
}, geometry=[Point(cx, cy + 0.02), Point(cx - 0.05, cy - 0.03), Point(cx - 0.12, cy - 0.16)], crs=4326)
write("gauges", gauges)

# --- 2. Drains and pumping stations ------------------------------------------
lines, names = [], []
for i in range(6):
    p = pts(1)[0]
    lines.append(LineString([(p.x, p.y),
                             (p.x + random.uniform(-0.05, 0.05), p.y + random.uniform(-0.05, 0.05)),
                             (p.x + random.uniform(-0.09, 0.09), p.y + random.uniform(-0.09, 0.09))]))
    names.append(f"DEMO drain {i+1}")
write("drains", gpd.GeoDataFrame({
    "name": names, "type": ["Storm drain"] * 6,
    "capacity_cusecs": [random.choice([120, 200, 350, 480]) for _ in range(6)],
}, geometry=lines, crs=4326))

p = pts(8)
write("pumping_stations", gpd.GeoDataFrame({
    "name": [f"DEMO pumping station {i+1}" for i in range(8)],
    "pumps": [random.randint(2, 8) for _ in range(8)],
    "capacity_cusecs": [random.choice([40, 60, 90, 120]) for _ in range(8)],
    "operational": [random.choice(["Yes", "Unknown"]) for _ in range(8)],
}, geometry=p, crs=4326))

# --- 3. Waterlogging hotspots -------------------------------------------------
p = pts(12)
write("waterlogging_hotspots", gpd.GeoDataFrame({
    "name": [f"DEMO hotspot {i+1}" for i in range(12)],
    "severity": [random.choice(["Low", "Moderate", "High", "Very high"]) for _ in range(12)],
    "typical_depth_ft": [round(random.uniform(0.3, 2.5), 1) for _ in range(12)],
    "reported_events": [random.randint(1, 9) for _ in range(12)],
}, geometry=p, crs=4326))

# --- 4. Emergency facilities (obvious placeholders only) ---------------------
for name, n, kind in [("relief_camps", 10, "Relief camp"), ("hospitals", 12, "Hospital"),
                      ("rescue_stations", 7, "Rescue 1122 station"),
                      ("evacuation_points", 9, "Evacuation point")]:
    p = pts(n)
    write(name, gpd.GeoDataFrame({
        "name": [f"DEMO {kind.lower()} {i+1}" for i in range(n)],
        "type": [kind] * n,
        "capacity": [random.choice([50, 100, 250, 500, None]) for _ in range(n)],
        "contact": ["DEMO-000-0000"] * n,
        "verified": ["No"] * n,
    }, geometry=p, crs=4326))

# --- 5. Hazard / vulnerability / risk grid -----------------------------------
step = 0.02
cells, haz, vul = [], [], []
y = miny
while y < maxy:
    x = minx
    while x < maxx:
        from shapely.geometry import box
        c = box(x, y, x + step, y + step)
        if poly.intersects(c):
            cells.append(c.intersection(poly))
            d = ((x - (minx + maxx) / 2) ** 2 + (y - (miny + maxy) / 2) ** 2) ** 0.5
            haz.append(int(np.clip(5 - d * 18 + np.random.normal(0, 0.8), 1, 5)))
            vul.append(int(np.clip(1 + d * 14 + np.random.normal(0, 1.0), 1, 5)))
        x += step
    y += step
haz, vul = np.array(haz), np.array(vul)
risk = np.clip(np.round(0.6 * haz + 0.4 * vul), 1, 5).astype(int)
LBL = {1: "Very low", 2: "Low", 3: "Moderate", 4: "High", 5: "Very high"}
write("hazard_risk_grid", gpd.GeoDataFrame({
    "cell_id": [f"D{i:04d}" for i in range(len(cells))],
    "hazard_class": haz, "hazard_label": [LBL[v] for v in haz],
    "vulnerability_class": vul, "vulnerability_label": [LBL[v] for v in vul],
    "risk_class": risk, "risk_label": [LBL[v] for v in risk],
}, geometry=cells, crs=4326))

# --- 6. Flood extent for demo events -----------------------------------------
feats = []
for ev, label, scale in [("demo-event-a", "DEMO event A (small)", 0.35),
                         ("demo-event-b", "DEMO event B (medium)", 0.6),
                         ("demo-event-c", "DEMO event C (large)", 0.9)]:
    g = ravi.buffer(0.01 + 0.03 * scale).intersection(poly)
    feats.append({"type": "Feature",
                  "properties": {"event_id": ev, "event_name": label,
                                 "date": "0000-00-00", "status": "demo", "warning": WARN,
                                 "area_km2": None,
                                 "note": "Buffer around the mapped water body. NOT an observed or modelled extent."},
                  "geometry": mapping(g)})
json.dump({"type": "FeatureCollection", "features": feats}, open(f"{OUT}/flood_extent_events.geojson", "w"))
print(f"  flood_extent_events: {len(feats)} features")

# --- 7. Tables ----------------------------------------------------------------
hours = [f"{h:02d}:00" for h in range(24)]
rain = [0, 0, 0, 0, 1, 3, 8, 14, 11, 6, 2, 1, 0, 0, 2, 9, 17, 12, 5, 1, 0, 0, 0, 0]
json.dump({
    "status": "demo", "warning": WARN,
    "title": "Hourly rainfall (DEMO)", "station": "DEMO station",
    "source": "Synthetic placeholder. Replace with PMD observations.",
    "date": "0000-00-00", "units": "mm",
    "hours": hours, "rainfall_mm": rain,
}, open(f"{OUT}/rainfall_hourly.json", "w"), indent=1)

json.dump({
    "status": "demo", "warning": WARN,
    "title": "Ravi discharge at Shahdara, last 14 days (DEMO)",
    "source": "Synthetic placeholder. Replace with Flood Forecasting Division data.",
    "units": "cusecs",
    "thresholds_note": "Thresholds below are EDITABLE PLACEHOLDERS and are not verified against any official source.",
    "thresholds": [
        {"label": "Low flood", "min_cusecs": 75000, "colour": "#fbbf24", "verified": False},
        {"label": "Medium flood", "min_cusecs": 125000, "colour": "#f97316", "verified": False},
        {"label": "High flood", "min_cusecs": 175000, "colour": "#dc2626", "verified": False},
        {"label": "Very high flood", "min_cusecs": 225000, "colour": "#7f1d1d", "verified": False},
        {"label": "Design capacity", "min_cusecs": 250000, "colour": "#111827", "verified": True,
         "source": "Dawn, 29 Aug 2025, quoting the Lahore Deputy Commissioner"}
    ],
    "days": [f"Day {i+1}" for i in range(14)],
    "discharge_cusecs": [21000, 24500, 28000, 33000, 41000, 52000, 68000,
                         81000, 74000, 63000, 55000, 49000, 44000, 40000],
}, open(f"{OUT}/discharge_series.json", "w"), indent=1)

json.dump({
    "status": "demo", "warning": WARN,
    "title": "Exposure and impact (DEMO)",
    "source": "Synthetic placeholder. Replace with WorldPop, OSM/Microsoft buildings, "
              "Punjab school and health facility registers.",
    "note": "Figures are invented to prove the interface. Do not quote them.",
    "categories": [
        {"key": "population", "label": "Exposed population", "unit": "people", "value": None},
        {"key": "buildings", "label": "Buildings in flood extent", "unit": "count", "value": None},
        {"key": "roads", "label": "Roads affected", "unit": "km", "value": None},
        {"key": "cropland", "label": "Cropland affected", "unit": "km2", "value": None},
        {"key": "schools", "label": "Schools affected", "unit": "count", "value": None},
        {"key": "health", "label": "Health facilities affected", "unit": "count", "value": None}
    ],
    "by_depth_class": [
        {"depth_class": "> 0.5 ft", "population": None, "buildings": None, "roads_km": None},
        {"depth_class": "> 1 ft", "population": None, "buildings": None, "roads_km": None},
        {"depth_class": "> 2 ft", "population": None, "buildings": None, "roads_km": None}
    ]
}, open(f"{OUT}/impact.json", "w"), indent=1)

json.dump({
    "status": "demo", "warning": WARN,
    "title": "Helplines (DEMO placeholders)",
    "note": "Deliberately NOT real numbers. Replace with verified numbers before any public use.",
    "entries": [
        {"service": "DEMO rescue service", "number": "DEMO-000-0000", "verified": False},
        {"service": "DEMO disaster management authority", "number": "DEMO-000-0000", "verified": False},
        {"service": "DEMO water and sanitation agency", "number": "DEMO-000-0000", "verified": False},
        {"service": "DEMO district control room", "number": "DEMO-000-0000", "verified": False}
    ]
}, open(f"{OUT}/helplines.json", "w"), indent=1)
print("  tables: rainfall_hourly, discharge_series, impact, helplines")
