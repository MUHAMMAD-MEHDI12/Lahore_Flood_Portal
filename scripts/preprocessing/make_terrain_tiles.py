"""Cut the corrected GEM-15 15 m DTM into Terrarium-encoded raster-dem tiles for
MapLibre (3D terrain, hillshade and elevation colour from one source).

Encoding: Terrarium, value = (R*256 + G + B/256) - 32768.
Stored elevation = true elevation - DATUM_OFFSET_M. The offset keeps the 3D
surface near zero, so where the tiles end (elevation reads 0) the edge drops by
a few metres instead of 200 m — which, multiplied by the 3D exaggeration needed
on a district with ~25 m of relief, would show as a wall around the map.
"""
import json
import math
import os

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds

SRC = "/mnt/user-data/uploads/flood/dem/LAHORE_DTM_15m_full.tif"
OUT = "/home/claude/work/lfsa/public/data/terrain"
ZMIN, ZMAX, TS = 8, 13, 256
DATUM_OFFSET_M = 200.0
QUANT_M = 0.1          # 10 cm steps: far below the DEM's own accuracy, compresses well
R = 6378137.0
ORIGIN = math.pi * R


def tile_bounds_3857(x, y, z):
    size = 2 * ORIGIN / 2 ** z
    return (-ORIGIN + x * size, ORIGIN - (y + 1) * size, -ORIGIN + (x + 1) * size, ORIGIN - y * size)


def lonlat_to_tile(lon, lat, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


with rasterio.open(SRC) as s:
    dem = s.read(1, masked=True).filled(np.nan).astype("float32")
    src_crs, src_tr = s.crs, s.transform
    w, so, e, n = transform_bounds(s.crs, "EPSG:4326", *s.bounds)
fill = float(np.nanmedian(dem))
print(f"bounds lon {w:.4f}..{e:.4f} lat {so:.4f}..{n:.4f}, median {fill:.1f} m")

os.makedirs(OUT, exist_ok=True)
total_bytes, count = 0, 0
for z in range(ZMIN, ZMAX + 1):
    x0, y0 = lonlat_to_tile(w, n, z)
    x1, y1 = lonlat_to_tile(e, so, z)
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            b = tile_bounds_3857(x, y, z)
            dst = np.full((TS, TS), np.nan, dtype="float32")
            reproject(dem, dst, src_transform=src_tr, src_crs=src_crs, src_nodata=np.nan,
                      dst_transform=from_bounds(*b, TS, TS), dst_crs="EPSG:3857",
                      dst_nodata=np.nan, resampling=Resampling.bilinear)
            if np.all(np.isnan(dst)):
                continue
            dst = np.where(np.isnan(dst), fill, dst) - DATUM_OFFSET_M
            dst = np.round(dst / QUANT_M) * QUANT_M
            v = dst + 32768.0
            r = np.floor(v / 256)
            g = np.floor(v) - r * 256
            bb = np.round((v - np.floor(v)) * 256)
            img = np.dstack([r, g, np.clip(bb, 0, 255)]).astype("uint8")
            p = f"{OUT}/{z}/{x}"
            os.makedirs(p, exist_ok=True)
            Image.fromarray(img, "RGB").save(f"{p}/{y}.png", optimize=True)
            total_bytes += os.path.getsize(f"{p}/{y}.png")
            count += 1
    print(f"z{z}: cumulative {count} tiles, {total_bytes/1e6:.1f} MB")

meta = {
    "status": "verified",
    "title": "GEM-15 terrain, 15 m — tilt-corrected (raster-dem tiles)",
    "source": 'GEM-15 v1 (Google, CC-BY 4.0) — "This dataset is produced by Google"; long-wavelength tilt corrected against Copernicus GLO-30',
    "data_date": "2026-11-19",
    "encoding": "terrarium",
    "tile_size": TS,
    "minzoom": ZMIN,
    "maxzoom": ZMAX,
    "bounds": [round(w, 5), round(so, 5), round(e, 5), round(n, 5)],
    "datum_offset_m": DATUM_OFFSET_M,
    "datum_note": (f"Tiles store elevation minus {DATUM_OFFSET_M:.0f} m. Add {DATUM_OFFSET_M:.0f} m to any "
                   "value read from them. The offset only stops the 3D surface from dropping "
                   "to sea level at the tile edge."),
    "quantisation_m": QUANT_M,
    "vertical_datum": "EGM96 (EPSG:5773), long-wavelength matched to Copernicus GLO-30",
    "elevation_m": {"p1": round(float(np.nanpercentile(dem, 1)), 1),
                    "p50": round(fill, 1),
                    "p99": round(float(np.nanpercentile(dem, 99)), 1)},
    "caveats": [
        "DEM fusion, not a measurement: assumes Copernicus is correct at wavelengths over ~1 km.",
        "The Ravi channel is burned 4 m below the interpolated surface; this is not surveyed bathymetry.",
        "Flood bunds are not in this surface.",
        "Depressions are intentionally NOT filled.",
    ],
    "tiles": count,
    "bytes": total_bytes,
}
json.dump(meta, open(f"{OUT}/terrain.json", "w"), indent=1)
print("done", count, "tiles", round(total_bytes / 1e6, 1), "MB")
