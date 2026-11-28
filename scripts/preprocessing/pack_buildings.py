"""Summarise the Overture buildings for the portal (runs in fetch-data.yml).

Writes buildings_points.csv.gz (one row per building: centroid, footprint area,
height and floors when the source gives them, and which dataset it came from)
and adds the height coverage to manifest.json. Heights are never guessed here.
"""
import json, sys
import duckdb

out = sys.argv[1]
con = duckdb.connect()
con.execute("INSTALL spatial; LOAD spatial; SET geometry_always_xy = true;")
src = f"{out}/overture_buildings.parquet"
con.execute(f"""
CREATE TABLE b AS
SELECT ST_X(ST_Centroid(geometry)) AS lon, ST_Y(ST_Centroid(geometry)) AS lat,
       ST_Area_Spheroid(geometry) AS area_m2,
       height, num_floors,
       sources[1].dataset AS dataset
FROM read_parquet('{src}')
""")
con.execute(f"COPY (SELECT round(lon,6) lon, round(lat,6) lat, round(area_m2,1) area_m2, round(height,1) height, num_floors, dataset FROM b) TO '{out}/buildings_points.csv.gz' (HEADER, COMPRESSION gzip)")
stats = con.execute("""SELECT count(*), count(height), count(num_floors), round(sum(area_m2)/1e6,2),
  round(quantile_cont(height,0.5),1), round(quantile_cont(height,0.9),1) FROM b""").fetchone()
by_ds = con.execute("SELECT dataset, count(*), count(height) FROM b GROUP BY 1 ORDER BY 2 DESC").fetchall()
m = json.load(open(f"{out}/manifest.json"))
m["sources"].setdefault("overture_buildings", {}).update({
    "count": stats[0], "with_height": stats[1], "with_floors": stats[2], "footprint_km2": stats[3],
    "height_p50_m": stats[4], "height_p90_m": stats[5],
    "by_dataset": [{"dataset": d, "count": c, "with_height": h} for d, c, h in by_ds]})
json.dump(m, open(f"{out}/manifest.json", "w"), indent=2)
print(json.dumps(m["sources"]["overture_buildings"], indent=2))
