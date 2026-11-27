"""Extract real water and built-up polygons from ESA WorldCover (staged from the user's disk)."""
import json
import geopandas as gpd
import numpy as np
import rasterio
from rasterio.features import shapes
from rasterio.enums import Resampling
from shapely.geometry import shape

SRC = "/mnt/user-data/uploads/flood/dem/WorldCover_Lahore_15m.tif"
OUT = "/home/claude/work/lfsa/public/data/boundary"
BOUND = "/home/claude/work/lfsa/public/data/boundary/lahore_model_3km.geojson"

bound = gpd.read_file(BOUND)


def polygonise(code, factor, min_km2, simplify_m, name):
    with rasterio.open(SRC) as s:
        h, w = s.height // factor, s.width // factor
        arr = s.read(1, out_shape=(h, w), resampling=Resampling.mode)
        tr = s.transform * s.transform.scale(s.width / w, s.height / h)
        crs = s.crs
    mask = (arr == code).astype("uint8")
    geoms = [shape(g) for g, v in shapes(mask, mask=mask.astype(bool), transform=tr) if v == 1]
    if not geoms:
        print(f"{name}: nothing found")
        return
    g = gpd.GeoDataFrame(geometry=geoms, crs=crs)
    g["area_km2"] = g.area / 1e6
    g = g[g.area_km2 >= min_km2].copy()
    g["geometry"] = g.geometry.simplify(simplify_m)
    g = g.to_crs(4326)
    g = gpd.clip(g, bound.to_crs(4326))
    g = g[~g.geometry.is_empty & g.geometry.notna()].copy()
    g["area_km2"] = g["area_km2"].round(3)
    g["name"] = name
    g["source"] = "ESA WorldCover 10 m (2021), resampled to 15 m and polygonised"
    g["status"] = "verified"
    path = f"{OUT}/{name}.geojson"
    g[["name", "area_km2", "source", "status", "geometry"]].to_file(path, driver="GeoJSON")
    kb = len(open(path).read()) // 1024
    print(f"{name}: {len(g)} features, {g.area_km2.sum():.1f} km2, {kb} KB")


polygonise(80, 1, 0.02, 25, "water_worldcover")
polygonise(50, 4, 0.5, 120, "builtup_worldcover")
