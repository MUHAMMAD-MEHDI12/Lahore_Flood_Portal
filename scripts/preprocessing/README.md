# Preprocessing scripts

These built the real data in `public/data/`. They are kept for reproducibility — you do not
need to run them to use the portal.

| Script | What it does | Input |
|---|---|---|
| `make_depth_layer.py` | Verifies the depth–area table on the native 15 m HEC-RAS raster, then reprojects it to EPSG:4326 with a **maximum** filter and writes the classified PNG overlay plus its sidecar JSON. | `S1_depth_max...tif` exported from RAS Mapper |
| `make_real_layers.py` | Polygonises the water and built-up classes out of ESA WorldCover. | `WorldCover_Lahore_15m.tif` |
| `make_demo_data.py` | Generates every clearly-labelled DEMO layer and table. | the district boundary |

Edit the paths at the top of each script, then:

```bash
pip install rasterio geopandas pillow numpy shapely
python make_depth_layer.py
```

Two rules these scripts follow, and any replacement should too:

1. **Reproject depth with a maximum filter, never bilinear.** Averaging a deep cell with
   its dry neighbours makes deep water disappear.
2. **Count areas on the native 15 m raster, never on the reprojected display version.**
   The PNG exists to be looked at; the numbers come from the original grid.
