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


OVERPASS = ["https://overpass-api.de/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter",
            "https://overpass.private.coffee/api/interpreter"]
bb = f"({S},{W},{N},{E})"
QUERIES = {
    "osm_roads": f'[out:json][timeout:600];way["highway"]{bb};out geom tags;',
    "osm_water": f'[out:json][timeout:600];(way["waterway"]{bb};way["natural"="water"]{bb};relation["natural"="water"]{bb};);out geom tags;',
    "osm_crossings": f'[out:json][timeout:600];(way["bridge"]["highway"]{bb};way["man_made"="bridge"]{bb};node["ford"]{bb};way["ford"]{bb};node["highway"="ford"]{bb};way["tunnel"="culvert"]{bb};);out geom tags;',
    "osm_trees": f'[out:json][timeout:600];(node["natural"="tree"]{bb};way["natural"="wood"]{bb};way["landuse"="forest"]{bb};way["leisure"="park"]{bb};);out geom tags;',
    "osm_admin": f'[out:json][timeout:900];relation["boundary"="administrative"]["admin_level"~"^(5|6|7|8|9|10)$"]{bb};out geom tags;',
    "osm_places": f'[out:json][timeout:300];node["place"~"suburb|neighbourhood|quarter|town|village|city"]{bb};out tags;',
}
for key, q in QUERIES.items():
    err = None
    for url in OVERPASS:
        try:
            r = requests.post(url, data={"data": q}, timeout=900)
            r.raise_for_status()
            js = r.json()
            with open(f"{OUT}/{key}.json", "w") as f:
                json.dump(js, f)
            note(key, status="ok", url=url, elements=len(js.get("elements", [])),
                 license="ODbL 1.0, (c) OpenStreetMap contributors")
            err = None
            break
        except Exception as e:  # try the next mirror
            err = str(e)[:300]
            time.sleep(20)
    if err:
        note(key, status="failed", error=err)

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

    for u in ["https://data.worldpop.org/GIS/Population/Global_2000_2020_Constrained/2020/BSGM/PAK/pak_ppp_2020_constrained.tif",
              "https://data.worldpop.org/GIS/Population/Global_2000_2020_Constrained/2020/maxar_v1/PAK/pak_ppp_2020_UNadj_constrained.tif"]:
        if clip("/vsicurl/" + u, f"{OUT}/worldpop_2020.tif", "worldpop_2020", "CC BY 4.0, WorldPop (www.worldpop.org)"):
            break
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
