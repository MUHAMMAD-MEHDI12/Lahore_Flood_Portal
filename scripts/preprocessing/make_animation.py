"""Build the water-movement animation for Scenario S1 from the real HEC-RAS time series.

For each of the 13 output steps (every 10 min, 00:00-02:00):
  depth(pixel) = WSE(cell containing the pixel) - ground(pixel)
on the 15 m GEM-15 terrain, which is how HEC-RAS sub-grid depth works. The cell
containing a pixel is the nearest cell centre (HEC-RAS cells are Voronoi-like around
their centres); pixels outside the 2D perimeter are masked.

Cell velocity vectors are recovered from the face-normal velocities by least squares
(sum over faces of n n^T) v = sum u_f n_f, then sampled to a coarse grid for the
flow-particle overlay.

Outputs (public/data/animation/s1/):
  depth_XX.png  value-encoded depth, cm = R*256 + G, alpha 255 where wet
  flow_XX.png   R,G = vx,vy scaled to [-VMAX, VMAX]; A = wet
  meta.json     grids, times, rainfall, wet area and max depth per step
"""
import json
import os

import h5py
import numpy as np
import rasterio
from PIL import Image
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform, transform_bounds
from scipy.spatial import cKDTree
import shapely
from shapely.geometry import Polygon

HDF = "/mnt/user-data/uploads/Lahore_Flood/lahore_pluvial_prj.p01.hdf"
DEM = "/mnt/user-data/uploads/flood/dem/LAHORE_DTM_15m_full.tif"
OUT = "/home/claude/work/lfsa/public/data/animation/s1"
AREA = "Lahore2D"
DEPTH_W = 1200        # animation grid width in pixels (~67 m)
FLOW_W = 300          # flow grid width (~270 m)
VMAX = 1.5            # m/s mapped to the full byte range
M2FT = 3.280839895
os.makedirs(OUT, exist_ok=True)

# ---------- HEC-RAS geometry and results ----------
f = h5py.File(HDF, "r")
geo = f[f"Geometry/2D Flow Areas/{AREA}"]
attrs = f["Geometry/2D Flow Areas/Attributes"][0]
n_real = int(attrs["Cell Count"])
centres = geo["Cells Center Coordinate"][:n_real]
perim = geo["Perimeter"][:]
face_cells = geo["Faces Cell Indexes"][:]
face_nl = geo["Faces NormalUnitVector and Length"][:]
ts = f["Results/Unsteady/Output/Output Blocks/Base Output/Unsteady Time Series"]
stamps = [s.decode() for s in ts["Time Date Stamp"][:]]
wse = ts[f"2D Flow Areas/{AREA}/Water Surface"][:, :n_real]
fvel = ts[f"2D Flow Areas/{AREA}/Face Velocity"][:]
cum_p = ts[f"2D Flow Areas/{AREA}/Cell Cumulative Precipitation Depth"][:, :n_real]
T = len(stamps)
minutes = [int(s[10:12]) * 60 + int(s[13:15]) for s in stamps]
print(f"{n_real:,} cells, {T} steps: {stamps[0]} .. {stamps[-1]}")

# ---------- terrain and cell lookup ----------
with rasterio.open(DEM) as s:
    z = s.read(1).astype("float32")
    dtr, dcrs, H, W = s.transform, s.crs, s.height, s.width
inside = ~geometry_mask([Polygon(perim)], out_shape=(H, W), transform=dtr)
rows, cols = np.nonzero(inside)
xs, ys = rasterio.transform.xy(dtr, rows, cols)
tree = cKDTree(centres)
dist, idx = tree.query(np.column_stack([xs, ys]), workers=-1)
print(f"{inside.sum():,} terrain pixels inside the perimeter; max distance to a cell centre {dist.max():.0f} m")
zin = z[rows, cols]
cell_area = abs(dtr.a * dtr.e)

# ---------- output grid in EPSG:4326 ----------
w4, s4, e4, n4 = transform_bounds(dcrs, "EPSG:4326", *rasterio.transform.array_bounds(H, W, dtr))
DEPTH_H = int(round(DEPTH_W * (n4 - s4) / (e4 - w4)))
dst_tr = from_bounds(w4, s4, e4, n4, DEPTH_W, DEPTH_H)
FLOW_H = int(round(FLOW_W * (n4 - s4) / (e4 - w4)))

# ---------- velocity: least squares per cell ----------
nx, ny = face_nl[:, 0], face_nl[:, 1]
A11 = np.zeros(n_real); A12 = np.zeros(n_real); A22 = np.zeros(n_real)
for side in (0, 1):
    c = face_cells[:, side]
    ok = (c >= 0) & (c < n_real)
    np.add.at(A11, c[ok], nx[ok] * nx[ok])
    np.add.at(A12, c[ok], nx[ok] * ny[ok])
    np.add.at(A22, c[ok], ny[ok] * ny[ok])
det = A11 * A22 - A12 * A12
det[np.abs(det) < 1e-9] = np.nan

# flow grid: centres -> UTM -> nearest cell
fl_lon = w4 + (np.arange(FLOW_W) + 0.5) * (e4 - w4) / FLOW_W
fl_lat = n4 - (np.arange(FLOW_H) + 0.5) * (n4 - s4) / FLOW_H
LON, LAT = np.meshgrid(fl_lon, fl_lat)
ux, uy = transform("EPSG:4326", dcrs, LON.ravel(), LAT.ravel())
fd, fidx = tree.query(np.column_stack([ux, uy]), workers=-1)
# the perimeter is in UTM, so test the flow-grid points after projecting them to UTM
f_inside = shapely.contains_xy(Polygon(perim), np.asarray(ux), np.asarray(uy))
cell_min_depth = None

frames = []
for t in range(T):
    # depth on the 15 m grid
    d = wse[t][idx] - zin
    d[d < 0] = 0
    full = np.full((H, W), np.nan, dtype="float32")
    full[rows, cols] = d
    wet01 = (d > 0.1 / M2FT).sum() * cell_area / 1e6
    wet05 = (d > 0.5 / M2FT).sum() * cell_area / 1e6
    wet1 = (d > 1.0 / M2FT).sum() * cell_area / 1e6
    dmax = float(np.nanmax(d))

    # reproject with a maximum filter so no deep pixel is averaged away
    out = np.full((DEPTH_H, DEPTH_W), np.nan, dtype="float32")
    reproject(full, out, src_transform=dtr, src_crs=dcrs, src_nodata=np.nan,
              dst_transform=dst_tr, dst_crs="EPSG:4326", dst_nodata=np.nan,
              resampling=Resampling.max)
    cm = np.where(np.isfinite(out), np.clip(np.round(out * 100), 0, 65535), 0).astype("uint32")
    rgba = np.zeros((DEPTH_H, DEPTH_W, 4), dtype="uint8")
    rgba[..., 0] = cm >> 8
    rgba[..., 1] = cm & 255
    rgba[..., 3] = np.where(cm > 0, 255, 0)
    Image.fromarray(rgba, "RGBA").save(f"{OUT}/depth_{t:02d}.png", optimize=True)

    # velocity vectors
    u = fvel[t]
    b1 = np.zeros(n_real); b2 = np.zeros(n_real)
    for side in (0, 1):
        c = face_cells[:, side]
        ok = (c >= 0) & (c < n_real)
        np.add.at(b1, c[ok], u[ok] * nx[ok])
        np.add.at(b2, c[ok], u[ok] * ny[ok])
    vx = (A22 * b1 - A12 * b2) / det
    vy = (A11 * b2 - A12 * b1) / det
    vx = np.nan_to_num(vx); vy = np.nan_to_num(vy)
    fx, fy = vx[fidx], vy[fidx]
    # every cell holds some water in rain-on-grid, so "wet" for particles is decided
    # in the browser from the depth frame; here alpha only marks the model domain
    fwet = f_inside
    frgba = np.zeros((FLOW_H * FLOW_W, 4), dtype="uint8")
    frgba[:, 0] = np.clip(np.round(fx / VMAX * 127 + 128), 0, 255)
    frgba[:, 1] = np.clip(np.round(fy / VMAX * 127 + 128), 0, 255)
    frgba[:, 3] = np.where(fwet, 255, 0)
    Image.fromarray(frgba.reshape(FLOW_H, FLOW_W, 4), "RGBA").save(f"{OUT}/flow_{t:02d}.png", optimize=True)
    spd = np.hypot(fx, fy)[fwet]

    rain = float(np.mean(cum_p[t]))
    frames.append({
        "t": t, "minute": minutes[t], "label": f"{minutes[t] // 60:02d}:{minutes[t] % 60:02d}",
        "rain_cumulative_mm": round(rain, 2),
        "wet_area_km2": {"gt_0.1ft": round(wet01, 1), "gt_0.5ft": round(wet05, 1), "gt_1ft": round(wet1, 1)},
        "max_depth_m": round(dmax, 2),
        "flow_speed_ms": {"p50": round(float(np.median(spd)), 3),
                          "p95": round(float(np.percentile(spd, 95)), 3)},
    })
    print(f"  {frames[-1]['label']}: rain {rain:5.1f} mm  >0.1ft {wet01:6.1f} km2  >1ft {wet1:5.1f} km2  "
          f"max {dmax:5.2f} m  speed p95 {frames[-1]['flow_speed_ms']['p95']:.2f} m/s")

for i, fr in enumerate(frames):
    if i == 0:
        fr["rain_rate_mm_h"] = 0.0
    else:
        dt_h = (fr["minute"] - frames[i - 1]["minute"]) / 60
        fr["rain_rate_mm_h"] = round((fr["rain_cumulative_mm"] - frames[i - 1]["rain_cumulative_mm"]) / dt_h, 1)

meta = {
    "status": "verified-model",
    "title": "Scenario S1 water movement — HEC-RAS time series",
    "scenario": "S1 — 30 mm / 2 h, no infiltration, no drainage",
    "source": "Own HEC-RAS 7.0.2 run (lahore_pluvial_prj.p01): cell water surface and face velocity every 10 min",
    "data_date": "2026-11-21",
    "method": ("Depth = cell water-surface elevation minus the 15 m GEM-15 ground under each pixel "
               "(sub-grid depth), resampled to the display grid with a maximum filter. Velocity per cell "
               "from face-normal velocities by least squares."),
    "caveats": [
        "The model run stops at 02:00, when the rain stops. What happens to the water afterwards was not simulated.",
        "Upper bound: no infiltration and no drainage were modelled.",
        "Depth here uses the water surface HEC-RAS computed for each cell (horizontal within the cell, as the 2D solver assumes). RAS Mapper's exported Depth (Max) uses a sloping interpolation between cells and reads deeper; at its deepest pixels it places the water up to 12 m above the cell's computed level.",
        "Flow particles show the direction and relative speed of the modelled velocities; their on-screen speed is exaggerated so that a 2-hour event can be watched in under a minute.",
        f"The animation grid is about {round((e4 - w4) * 111320 * np.cos(np.radians((s4 + n4) / 2)) / DEPTH_W)} m per pixel; click values give the deepest point within that pixel.",
    ],
    "depth_grid": {"width": DEPTH_W, "height": DEPTH_H, "encoding": "cm = R*256 + G; alpha 255 = wet",
                   "coordinates": [[w4, n4], [e4, n4], [e4, s4], [w4, s4]]},
    "flow_grid": {"width": FLOW_W, "height": FLOW_H, "vmax_ms": VMAX,
                  "encoding": "v = (byte - 128) / 127 * vmax; R = east, G = north; alpha 255 = wet",
                  "coordinates": [[w4, n4], [e4, n4], [e4, s4], [w4, s4]]},
    "frames": frames,
}
json.dump(meta, open(f"{OUT}/meta.json", "w"), indent=1)
tot = sum(os.path.getsize(f"{OUT}/{x}") for x in os.listdir(OUT))
print(f"wrote {len(os.listdir(OUT))} files, {tot / 1e6:.1f} MB")
