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
const OK_STATUS = ['verified', 'verified-model', 'generalised', 'demo'];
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
  if (L.crs && L.crs !== 'EPSG:4326') err(`${tag} crs is ${L.crs}; the web map needs EPSG:4326`);
  if (L.status === 'verified' && !L.data_date) warn(`${tag} verified layer has no data_date`);
  if (L.status === 'demo' && !/placeholder|demo/i.test(L.source)) {
    warn(`${tag} demo layer whose source does not say it is a placeholder`);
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
  console.log(`  ok  ${T.id.padEnd(22)} table (${r.json.status}), ${(r.bytes / 1024).toFixed(0)} KB`);
}

console.log('');
warnings.forEach((w) => console.log(`WARNING  ${w}`));
errors.forEach((e) => console.log(`ERROR    ${e}`));
console.log(`\n${errors.length} error(s), ${warnings.length} warning(s)`);
process.exit(errors.length ? 1 : 0);
