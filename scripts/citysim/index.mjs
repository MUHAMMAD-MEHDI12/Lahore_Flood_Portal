// Writes public/data/storms/index.json: the storm list the Storm view shows,
// with the IDF source, and which storms have results on disk.
import fs from 'node:fs';
import path from 'node:path';
import { STORMS, IDF_SOURCE } from './storms.mjs';
const root = path.resolve(import.meta.dirname, '../..');
const dir = path.join(root, 'public/data/storms');
fs.mkdirSync(dir, { recursive: true });
const storms = STORMS.map((s) => ({ ...s, has_results: fs.existsSync(path.join(dir, s.id, 'stats.json')) }));
fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({
  status: 'verified-model',
  title: 'City-wide design storms for Lahore',
  idf: IDF_SOURCE,
  model: 'Local-inertial shallow-water solver (Bates et al. 2010) on GEM-15 terrain at ~33 m; SCS curve-number losses and Manning n from ESA WorldCover 2021; no sewer or drain capacity removed; uncalibrated.',
  storms,
}, null, 1));
console.log(storms.map((s) => `${s.id} ${s.total_mm} mm results=${s.has_results}`).join('\n'));
