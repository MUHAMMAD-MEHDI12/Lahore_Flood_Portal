#!/usr/bin/env node
/**
 * Validates public/data against layers.json.
 *
 * Checks: required fields present, file exists, JSON parses, GeoJSON shape and
 * geometry type match the declared layer type, coordinates look like EPSG:4326
 * lon/lat in the Lahore window, declared CRS is 4326, status is a known value,
 * verified layers carry a source and data_date, and demo layers carry the
 * DEMO warning on every feature.
 *
 * Run:  npm run validate
 * Exit: 0 clean (warnings allowed), 1 if any error was found.
 */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'public');
const WARN_TEXT = 'DEMO DATA - NOT FOR REAL USE';
const OK_STATUS = ['verified', 'verified-model', 'generalised', 'demo', 'pending'];
// Generous window around Lahore; anything outside is almost certainly a CRS mistake.
const BOX = { w: 73.0, e: 75.5, s: 30.5, n: 32.5 };
const REQUIRED = ['id', 'name', 'group', 'path', 'type', 'source', 'status', 'crs'];

const errors = [];
const warnings = [];
const err = (m) => errors.push(m);
const warn = (m) => warnings.push(m);

const readJson = (rel) => {
  const p = join(DATA, rel);
  if (!existsSync(p)) return { missing: true };
  try {
    return { json: JSON.parse(readFileSync(p, 'utf8')), bytes: readFileSync(p).length };
  } catch (e) {
    return { parseError: e.message };
  }
};

const eachCoord = (c, fn) => {
  if (!Array.isArray(c)) return;
  if (typeof c[0] === 'number') return fn(c);
  c.forEach((x) => eachCoord(x, fn));
};

const EXPECT_GEOM = {
  'geojson-polygon': ['Polygon', 'MultiPolygon'],
  'geojson-classified': ['Polygon', 'MultiPolygon'],
  'geojson-line': ['LineString', 'MultiLineString'],
  'geojson-point': ['Point', 'MultiPoint'],
  'geojson-extrusion': ['Polygon', 'MultiPolygon'],
};

const cfgRead = readJson('data/layers.json');
if (cfgRead.missing || cfgRead.parseError) {
  console.error('FATAL: public/data/layers.json is missing or invalid JSON.');
  process.exit(1);
}
const cfg = cfgRead.json;
console.log(`layers.json  schema ${cfg.schema_version}, updated ${cfg.updated}`);
console.log(`checking ${cfg.layers.length} layers and ${cfg.tables.length} tables\n`);

const seen = new Set();
for (const L of cfg.layers) {
  const tag = `[${L.id || '(no id)'}]`;
  for (const f of REQUIRED) {
    if (L[f] === undefined || L[f] === null || L[f] === '') err(`${tag} missing required field: ${f}`);
  }
  if (seen.has(L.id)) err(`${tag} duplicate layer id`);
  seen.add(L.id);
  if (!OK_STATUS.includes(L.status)) err(`${tag} unknown status "${L.status}"`);
  const crsOk = L.type === 'raster-dem' ? /3857/.test(L.crs ?? '') : L.crs === 'EPSG:4326';
  if (L.crs && !crsOk) err(`${tag} crs is ${L.crs}; ${L.type === 'raster-dem' ? 'terrain tiles must be EPSG:3857' : 'the web map needs EPSG:4326'}`);
  if (L.status === 'verified' && !L.data_date) warn(`${tag} verified layer has no data_date`);
  if (L.status === 'demo' && !/placeholder|demo/i.test(L.source)) {
    warn(`${tag} demo layer whose source does not say it is a placeholder`);
  }

  // A layer whose data has not arrived yet: the entry must say so, and must
  // already declare what it will need, but there is no file to check.
  if (L.available === false) {
    if (L.status !== 'pending') err(`${tag} available:false but status is "${L.status}" — use "pending"`);
    if (L.type === 'geojson-extrusion' && !L.heightField) err(`${tag} extrusion layer needs heightField`);
    console.log(`  --  ${L.id.padEnd(22)} pending (no data yet: ${L.path})`);
    continue;
  }
  if (L.status === 'pending') err(`${tag} status "pending" but available is not false`);

  if (L.type === 'raster-dem') {
    if (!L.metaPath) { err(`${tag} raster-dem needs metaPath`); continue; }
    const m = readJson(L.metaPath);
    if (m.missing || m.parseError) { err(`${tag} terrain metadata missing or invalid: ${L.metaPath}`); continue; }
    const t = m.json;
    if (t.encoding !== 'terrarium' && t.encoding !== 'mapbox') err(`${tag} unknown DEM encoding "${t.encoding}"`);
    const [w, s2, e, n] = t.bounds ?? [];
    if ([w, s2, e, n].some((v) => typeof v !== 'number')) err(`${tag} terrain bounds missing`);
    else if (w < BOX.w || e > BOX.e || s2 < BOX.s || n > BOX.n) err(`${tag} terrain bounds outside the Lahore window`);
    // spot-check: the top-left tile at max zoom must exist
    const z = t.maxzoom;
    const nT = 2 ** z;
    const x = Math.floor(((w + 180) / 360) * nT);
    const latR = (n * Math.PI) / 180;
    const y = Math.floor(((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * nT);
    const sample = L.path.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    if (!existsSync(join(DATA, sample))) err(`${tag} expected tile not found: ${sample}`);
    console.log(`  ok  ${L.id.padEnd(22)} terrain ${t.tiles} tiles, z${t.minzoom}-${t.maxzoom}, ${(t.bytes / 1e6).toFixed(1)} MB`);
    continue;
  }

  for (const extra of ['maskPath', 'wallPath']) {
    if (L[extra] && !existsSync(join(DATA, L[extra]))) err(`${tag} ${extra} not found: ${L[extra]}`);
  }

  const r = readJson(L.path);
  if (r.missing) { err(`${tag} file not found: ${L.path}`); continue; }

  if (L.type === 'image-raster') {
    if (!L.metaPath) { err(`${tag} image-raster needs metaPath`); continue; }
    const m = readJson(L.metaPath);
    if (m.missing) { err(`${tag} metaPath not found: ${L.metaPath}`); continue; }
    if (m.parseError) { err(`${tag} metaPath is not valid JSON: ${m.parseError}`); continue; }
    const c = m.json.coordinates;
    if (!Array.isArray(c) || c.length !== 4) err(`${tag} metadata needs 4 corner coordinates`);
    else c.forEach(([x, y], i) => {
      if (x < BOX.w || x > BOX.e || y < BOX.s || y > BOX.n) {
        err(`${tag} corner ${i} (${x}, ${y}) is outside the Lahore window — check the CRS`);
      }
    });
    const kb = (statSync(join(DATA, L.path)).size / 1024).toFixed(0);
    console.log(`  ok  ${L.id.padEnd(22)} raster ${kb} KB, ${m.json.pixels?.join(' x ')} px`);
    continue;
  }

  if (r.parseError) { err(`${tag} not valid JSON: ${r.parseError}`); continue; }
  const g = r.json;
  if (g.type !== 'FeatureCollection') { err(`${tag} is not a FeatureCollection`); continue; }
  if (!Array.isArray(g.features) || g.features.length === 0) { err(`${tag} has no features`); continue; }
  if (g.crs) warn(`${tag} carries a "crs" member; GeoJSON (RFC 7946) is always EPSG:4326 — remove it`);

  const want = EXPECT_GEOM[L.type];
  let bad = 0, outside = 0, noWarn = 0, nullGeom = 0;
  for (const f of g.features) {
    if (!f.geometry) { nullGeom++; continue; }
    if (want && !want.includes(f.geometry.type)) bad++;
    eachCoord(f.geometry.coordinates, ([x, y]) => {
      if (x < BOX.w || x > BOX.e || y < BOX.s || y > BOX.n) outside++;
    });
    if (L.status === 'demo' && f.properties?.warning !== WARN_TEXT) noWarn++;
  }
  if (nullGeom) err(`${tag} ${nullGeom} feature(s) with null geometry`);
  if (bad) err(`${tag} ${bad} feature(s) are not ${want.join('/')} as declared by type "${L.type}"`);
  if (outside) err(`${tag} ${outside} coordinate(s) outside the Lahore window — check the CRS`);
  if (noWarn) err(`${tag} ${noWarn} demo feature(s) missing warning "${WARN_TEXT}"`);
  if (L.type === 'geojson-classified') {
    const missing = g.features.filter((f) => f.properties?.[L.classField] === undefined).length;
    if (missing) err(`${tag} ${missing} feature(s) missing classField "${L.classField}"`);
  }
  if (L.type === 'geojson-extrusion') {
    const bad = g.features.filter((f) => typeof f.properties?.[L.heightField] !== 'number' || f.properties[L.heightField] < 0).length;
    if (bad) err(`${tag} ${bad} building(s) without a numeric, non-negative "${L.heightField}"`);
  }
  if (L.labelField) {
    const missing = g.features.filter((f) => !f.properties?.[L.labelField]).length;
    if (missing) warn(`${tag} ${missing} feature(s) missing labelField "${L.labelField}"`);
  }
  if (!bad && !outside && !noWarn && !nullGeom) {
    console.log(`  ok  ${L.id.padEnd(22)} ${String(g.features.length).padStart(5)} features, ${(r.bytes / 1024).toFixed(0)} KB`);
  }
}

console.log('');
for (const T of cfg.tables) {
  const r = readJson(T.path);
  if (r.missing) { err(`[${T.id}] table file not found: ${T.path}`); continue; }
  if (r.parseError) { err(`[${T.id}] table is not valid JSON: ${r.parseError}`); continue; }
  if (!r.json.status) err(`[${T.id}] table has no status field`);
  else if (r.json.status !== T.status) {
    err(`[${T.id}] status mismatch: layers.json says "${T.status}", the file says "${r.json.status}"`);
  }
  if (r.json.status === 'demo' && r.json.warning !== WARN_TEXT) {
    err(`[${T.id}] demo table missing warning "${WARN_TEXT}"`);
  }
  if (r.json.status !== 'demo' && !r.json.source) err(`[${T.id}] non-demo table has no source`);
  if (Array.isArray(r.json.frames) && r.json.depth_grid) {
    // an animation: every frame named in the metadata must exist
    const dir = T.path.replace(/[^/]+$/, '');
    const pad = (i) => String(i).padStart(2, '0');
    let missing = 0;
    r.json.frames.forEach((_, i) => {
      for (const kind of ['depth', 'flow']) if (!existsSync(join(DATA, `${dir}${kind}_${pad(i)}.png`))) missing++;
    });
    if (r.json.depth_max && !existsSync(join(DATA, dir + r.json.depth_max.path))) missing++;
    if (missing) err(`[${T.id}] ${missing} animation frame file(s) missing`);
    const mins = r.json.frames.map((f) => f.minute);
    if (mins.some((m, i) => i && m <= mins[i - 1])) err(`[${T.id}] frame times are not increasing`);
  }
  console.log(`  ok  ${T.id.padEnd(22)} table (${r.json.status}), ${(r.bytes / 1024).toFixed(0)} KB`);
}

// Mapillary: the token setting must be empty or a public CLIENT token (MLY|id|hex).
// Anything else (for example a pasted client secret) stops the build, so it is never published.
{
  const cfg = readFileSync(new URL('../src/config/mapillary.ts', import.meta.url), 'utf8');
  const m = cfg.match(/MAPILLARY_CLIENT_TOKEN\s*=\s*'([^']*)'/);
  if (!m) err('src/config/mapillary.ts: MAPILLARY_CLIENT_TOKEN line not found');
  else if (m[1].trim() && !/^MLY\|\d+\|[0-9a-f]{20,}$/i.test(m[1].trim()))
    err('src/config/mapillary.ts: this is not a Mapillary CLIENT token (must start with MLY|). Never paste the Client Secret.');
  else console.log(`  ok  Mapillary token        ${m[1].trim() ? 'client token set (street photos on)' : 'empty (street photos off)'}`);
}

console.log('');
warnings.forEach((w) => console.log(`WARNING  ${w}`));
errors.forEach((e) => console.log(`ERROR    ${e}`));
console.log(`\n${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
