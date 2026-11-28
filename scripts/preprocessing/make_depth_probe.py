"""Value-encoded maximum depth for click-to-read on the static map.

Same display grid as the animation frames. Depth = per-cell Maximum Water Surface
(HEC-RAS summary output) minus the 15 m ground, i.e. the 'per_cell' figures in
depth_area.json — not RAS Mapper's sloping-surface export.
"""
import json
import h5py
import numpy as np
import rasterio
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject
from scipy.spatial import cKDTree
from shapely.geometry import Polygon

HDF = "/mnt/user-data/uploads/Lahore_Flood/lahore_pluvial_prj.p01.hdf"
DEM = "/mnt/user-data/uploads/flood/dem/LAHORE_DTM_15m_full.tif"
OUT = "/home/claude/work/lfsa/public/data/animation/s1"
meta = json.load(open(f"{OUT}/meta.json"))
f = h5py.File(HDF, "r")
g = f["Geometry/2D Flow Areas/Lahore2D"]
n = int(f["Geometry/2D Flow Areas/Attributes"][0]["Cell Count"])
cc = g["Cells Center Coordinate"][:n]
per = g["Perimeter"][:]
wmax = f["Results/Unsteady/Output/Output Blocks/Base Output/Summary Output/2D Flow Areas/Lahore2D/Maximum Water Surface"][0][:n]
with rasterio.open(DEM) as s:
    z = s.read(1).astype("float32"); tr, crs = s.transform, s.crs; H, W = s.shape
ins = ~geometry_mask([Polygon(per)], out_shape=(H, W), transform=tr)
r, c = np.nonzero(ins)
x, y = rasterio.transform.xy(tr, r, c)
_, idx = cKDTree(cc).query(np.column_stack([x, y]), workers=-1)
full = np.full((H, W), np.nan, dtype="float32")
full[r, c] = np.maximum(wmax[idx] - z[r, c], 0)
gd = meta["depth_grid"]
(w4, n4), (e4, _), (_, s4), _ = gd["coordinates"]
out = np.full((gd["height"], gd["width"]), np.nan, dtype="float32")
reproject(full, out, src_transform=tr, src_crs=crs, src_nodata=np.nan,
          dst_transform=from_bounds(w4, s4, e4, n4, gd["width"], gd["height"]),
          dst_crs="EPSG:4326", dst_nodata=np.nan, resampling=Resampling.max)
cm = np.where(np.isfinite(out), np.clip(np.round(out * 100), 0, 65535), 0).astype("uint32")
rgba = np.zeros((gd["height"], gd["width"], 4), dtype="uint8")
rgba[..., 0] = cm >> 8; rgba[..., 1] = cm & 255; rgba[..., 3] = np.where(cm > 0, 255, 0)
Image.fromarray(rgba, "RGBA").save(f"{OUT}/depth_max.png", optimize=True)
meta["depth_max"] = {"path": "depth_max.png", "max_m": round(float(np.nanmax(out)), 2),
                     "source": "Maximum Water Surface per cell (HEC-RAS summary output) minus 15 m ground"}
json.dump(meta, open(f"{OUT}/meta.json", "w"), indent=1)
import os
print("depth_max.png", os.path.getsize(f"{OUT}/depth_max.png") // 1024, "KB, max", meta["depth_max"]["max_m"], "m")
