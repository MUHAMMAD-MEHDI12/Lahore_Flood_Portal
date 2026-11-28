"""Download the open datasets for the city-wide storm view.

Runs in GitHub Actions (fetch-data.yml) because the build machine has no
general internet access. Every source is tried on its own; a failure is
written to manifest.json and the others still run, so a missing source shows
up as "Data not available" in the portal instead of being filled in.

Sources (all free, no API key):
  OpenStreetMap via Overpass  roads, rivers/canals/drains, footbridges, fords,
                              trees, admin boundaries, place names  (ODbL)
  Overture Maps buildings     footprints, height where known      (ODbL/CDLA)
  WorldPop 2020 constrained   people per 100 m cell              (CC BY 4.0)
  ESA WorldCover 2021         10 m land cover (trees, built-up)  (CC BY 4.0)
  HDX COD-AB Pakistan         official admin boundaries          (CC BY-IGO)
"""
import json, os, subprocess, sys, time, datetime
import requests

OUT = sys.argv[1] if len(sys.argv) > 1 else "raw"
os.makedirs(OUT, exist_ok=True)
W, S, E, N = map(float, os.environ.get("BBOX", "73.96,31.17,74.69,31.75").split(","))
manifest = {"fetched_utc": datetime.datetime.utcnow().isoformat() + "Z",
            "bbox_wsen": [W, S, E, N], "sources": {}}


def note(key, **kw):
    manifest["sources"][key] = kw
    print(key, kw.get("status"), kw.get("error", ""), flush=True)


# OpenStreetMap: the Geofabrik Pakistan extract, cut to the bbox with osmium.
# (Overpass mirrors rate-limit CI runners; the extract is one plain download.)
PBF = "https://download.geofabrik.de/asia/pakistan-latest.osm.pbf"
OSM_FILTERS = {
    "osm_water": ["w/waterway", "nwr/natural=water", "w/landuse=reservoir,basin"],
    "osm_roads": ["w/highway"],
    "osm_crossings": ["w/bridge", "w/man_made=bridge", "nw/ford", "n/highway=ford", "w/tunnel=culvert"],
    "osm_green": ["n/natural=tree", "w/natural=tree_row", "wr/natural=wood", "wr/landuse=forest", "wr/leisure=park"],
    "osm_admin": ["r/boundary=administrative"],
    "osm_places": ["n/place"],
}
try:
    with requests.get(PBF, stream=True, timeout=1800) as d:
        d.raise_for_status()
        with open("pak.osm.pbf", "wb") as f:
            for c in d.iter_content(1 << 22):
                f.write(c)
    subprocess.run(["osmium", "extract", "-b", f"{W},{S},{E},{N}", "--strategy=smart",
                    "pak.osm.pbf", "-o", "lahore.osm.pbf", "--overwrite"], check=True)
    ts = subprocess.run(["osmium", "fileinfo", "-g", "header.option.osmosis_replication_timestamp", "pak.osm.pbf"],
                        capture_output=True, text=True).stdout.strip()
    for key, flt in OSM_FILTERS.items():
        try:
            subprocess.run(["osmium", "tags-filter", "lahore.osm.pbf", *flt, "-o", f"{key}.osm.pbf", "--overwrite"], check=True)
            subprocess.run(["osmium", "export", f"{key}.osm.pbf", "-f", "geojsonseq", "-a", "type,id",
                            "-o", f"{OUT}/{key}.geojsonseq", "--overwrite"], check=True)
            n = sum(1 for _ in open(f"{OUT}/{key}.geojsonseq"))
            note(key, status="ok", url=PBF, osm_timestamp=ts, features=n,
                 license="ODbL 1.0, (c) OpenStreetMap contributors")
        except Exception as e:
            note(key, status="failed", error=str(e)[:300])
except Exception as e:
    note("osm", status="failed", url=PBF, error=str(e)[:300])

# Overture buildings (includes Google/Microsoft footprints; height when known)
try:
    subprocess.run(["overturemaps", "download", f"--bbox={W},{S},{E},{N}", "-f", "geoparquet",
                    "--type=building", "-o", f"{OUT}/overture_buildings.parquet"],
                   check=True, timeout=3000)
    note("overture_buildings", status="ok", license="ODbL / CDLA-Permissive-2.0 (per feature sources)")
except Exception as e:
    note("overture_buildings", status="failed", error=str(e)[:300])

# Rasters: read only the Lahore window over HTTP
try:
    import rasterio
    from rasterio.windows import from_bounds

    def clip(url, dst, key, lic):
        try:
            with rasterio.open(url) as src:
                win = from_bounds(W, S, E, N, src.transform).round_offsets().round_lengths()
                arr = src.read(1, window=win)
                prof = src.profile.copy()
                prof.update(width=arr.shape[1], height=arr.shape[0],
                            transform=src.window_transform(win), compress="deflate",
                            tiled=False, driver="GTiff")
                prof.pop("blockxsize", None); prof.pop("blockysize", None)
                with rasterio.open(dst, "w", **prof) as d:
                    d.write(arr, 1)
            note(key, status="ok", url=url, license=lic, shape=list(arr.shape))
            return True
        except Exception as e:
            note(key, status="failed", url=url, error=str(e)[:300])
            return False

    wp = "https://data.worldpop.org/GIS/Population/Global_2000_2020_Constrained/2020/BSGM/PAK/pak_ppp_2020_constrained.tif"
    try:
        with requests.get(wp, stream=True, timeout=1800) as d:
            d.raise_for_status()
            with open("wp.tif", "wb") as f:
                for c in d.iter_content(1 << 22):
                    f.write(c)
        clip("wp.tif", f"{OUT}/worldpop_2020.tif", "worldpop_2020", "CC BY 4.0, WorldPop (www.worldpop.org), 2020 constrained, BSGM")
        manifest["sources"]["worldpop_2020"]["url"] = wp
    except Exception as e:
        note("worldpop_2020", status="failed", url=wp, error=str(e)[:300])
    clip("/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N30E072_Map.tif",
         f"{OUT}/worldcover_2021.tif", "worldcover_2021", "CC BY 4.0, ESA WorldCover project 2021")
except Exception as e:
    note("rasters", status="failed", error=str(e)[:300])

# HDX official administrative boundaries for Pakistan
try:
    pk = requests.get("https://data.humdata.org/api/3/action/package_show?id=cod-ab-pak", timeout=60).json()
    res = pk["result"]["resources"]
    got = []
    for r in res:
        name = (r.get("name") or "").lower()
        if any(s in name for s in ("shp", "geojson", "gdb")) and r.get("url"):
            fn = f"{OUT}/hdx_{os.path.basename(r['url'].split('?')[0])}"
            with requests.get(r["url"], timeout=600, stream=True) as d:
                d.raise_for_status()
                with open(fn, "wb") as f:
                    for c in d.iter_content(1 << 20):
                        f.write(c)
            got.append(os.path.basename(fn))
    note("hdx_cod_ab_pak", status="ok" if got else "failed", files=got,
         license=pk["result"].get("license_title"), dataset_date=pk["result"].get("dataset_date"))
except Exception as e:
    note("hdx_cod_ab_pak", status="failed", error=str(e)[:300])

with open(f"{OUT}/manifest.json", "w") as f:
    json.dump(manifest, f, indent=2)
print(json.dumps(manifest, indent=2))
