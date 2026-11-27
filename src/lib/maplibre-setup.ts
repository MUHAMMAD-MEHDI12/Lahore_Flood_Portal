/**
 * MapLibre 6 loads its web worker from `./maplibre-gl-worker.mjs` next to its own
 * module file. Once Vite bundles MapLibre into a hashed chunk, that sibling file no
 * longer exists, the worker fails to start, and every GeoJSON and raster-dem layer
 * silently fails to draw (image overlays still work, which hides the problem).
 *
 * Importing the worker with `?url` makes Vite emit it as a real asset, and
 * setWorkerUrl points MapLibre at it. Import this module once, before any map.
 */
import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

setWorkerUrl(workerUrl);
