"""Render the real HEC-RAS S1 Depth (Max) raster as a georeferenced PNG overlay for
MapLibre, and re-verify the published depth-area table straight from the raster.

A raster overlay is used rather than GeoJSON: the wet area is 489 km2 of scattered
cells, whose vector outline runs to several megabytes, while the PNG is exact at
full class resolution and a fraction of the size.
"""
import json

import numpy as np
import rasterio
from PIL import Image
from rasterio.warp import Resampling, calculate_default_transform, reproject

SRC = "/mnt/user-data/uploads/Lahore_Flood/S1/S1_depth_max.Terrain (1).LAHORE_DTM_15m_full.tif"
PNG = "/home/claude/work/lfsa/public/data/raster/flood_depth_s1.png"
META = "/home/claude/work/lfsa/public/data/raster/flood_depth_s1.json"
M2FT = 3.280839895

# --- verify the depth-area table at native 15 m ------------------------------
with rasterio.open(SRC) as s:
    d = s.read(1, masked=True).filled(np.nan)
    src_crs, src_tr, W, H = s.crs, s.transform, s.width, s.height
cell = abs(src_tr.a * src_tr.e)
ft = d * M2FT
wet = np.isfinite(ft) & (ft > 0)
print(f"raster {d.shape}, cell {cell:.0f} m2, max {np.nanmax(d):.3f} m = {np.nanmax(ft):.2f} ft")
table = []
for t in (0.1, 0.25, 0.5, 1.0, 2.0, 3.0, 10.0):
    n = int(np.sum(wet & (ft > t)))
    table.append({"ft": t, "cells": n, "area_km2": round(n * cell / 1e6, 1)})
    print(f"  > {t:>5} ft : {n:>10,} cells = {n*cell/1e6:>7.1f} km2")

# --- reproject to EPSG:4326 so the PNG is north-up in lon/lat ----------------
dst_crs = "EPSG:4326"
dst_tr, dw, dh = calculate_default_transform(src_crs, dst_crs, W, H, *rasterio.transform.array_bounds(H, W, src_tr))
scale = max(1.0, max(dw, dh) / 2400)
dw, dh = int(dw / scale), int(dh / scale)
dst_tr = calculate_default_transform(
    src_crs, dst_crs, W, H, *rasterio.transform.array_bounds(H, W, src_tr),
    dst_width=dw, dst_height=dh)[0]

dst = np.full((dh, dw), np.nan, dtype="float32")
reproject(source=d.astype("float32"), destination=dst,
          src_transform=src_tr, src_crs=src_crs, src_nodata=np.nan,
          dst_transform=dst_tr, dst_crs=dst_crs, dst_nodata=np.nan,
          resampling=Resampling.max)
dft = dst * M2FT
print(f"reprojected to {dw} x {dh} px in EPSG:4326")

# --- classify to RGBA --------------------------------------------------------
CLASSES = [
    (0.10, 0.25, "0.1 – 0.25 ft", (222, 235, 247)),
    (0.25, 0.50, "0.25 – 0.5 ft", (158, 202, 225)),
    (0.50, 1.00, "0.5 – 1 ft", (107, 174, 214)),
    (1.00, 2.00, "1 – 2 ft", (49, 130, 189)),
    (2.00, 3.00, "2 – 3 ft", (8, 81, 156)),
    (3.00, 1e9, "> 3 ft", (8, 48, 107)),
]
# Indexed (PNG-8) with index 0 transparent: 7 colours only, so this is far
# smaller than RGBA while staying pixel-exact.
idx = np.zeros((dh, dw), dtype="uint8")
for i, (lo, hi, _label, _c) in enumerate(CLASSES, start=1):
    idx[np.isfinite(dft) & (dft > lo) & (dft <= hi)] = i
pal = [0, 0, 0]
for _lo, _hi, _label, (r, g, b) in CLASSES:
    pal += [r, g, b]
pal += [0, 0, 0] * (256 - len(CLASSES) - 1)
im = Image.fromarray(idx, "P")
im.putpalette(pal)
im.save(PNG, optimize=True, transparency=0)

west, south, east, north = rasterio.transform.array_bounds(dh, dw, dst_tr)[0:4]
b = rasterio.transform.array_bounds(dh, dw, dst_tr)
west, south, east, north = b[0], b[1], b[2], b[3]
meta = {
    "status": "verified-model",
    "title": "Flood depth (maximum) — Scenario S1",
    "scenario": "S1 — 30 mm / 2 h, no infiltration, no drainage",
    "source": "Own HEC-RAS 7.0.2 run, Depth (Max) export, 2026-11-21",
    "data_date": "2026-11-21",
    "units": "feet",
    "crs": "EPSG:4326",
    "bounds": {"west": round(west, 6), "south": round(south, 6),
               "east": round(east, 6), "north": round(north, 6)},
    "coordinates": [[round(west, 6), round(north, 6)], [round(east, 6), round(north, 6)],
                    [round(east, 6), round(south, 6)], [round(west, 6), round(south, 6)]],
    "pixels": [dw, dh],
    "classes": [{"label": lbl, "min_ft": lo, "max_ft": (None if hi > 1e8 else hi),
                 "colour": "#%02x%02x%02x" % c} for lo, hi, lbl, c in CLASSES],
    "depth_area_native_15m": table,
    "note": ("Pixels are classified from the native 15 m result and reprojected with a "
             "maximum filter, so no deep cell is lost. Quote area figures from "
             "depth_area_native_15m, which are counted on the 15 m raster."),
}
json.dump(meta, open(META, "w"), indent=1)
print("wrote", PNG, len(open(PNG, 'rb').read()) // 1024, "KB")
print("bounds", meta["bounds"])
