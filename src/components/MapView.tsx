import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GeoJSONSource,
  LngLatBounds,
  Map as MlMap,
  NavigationControl,
  ScaleControl,
  type LngLatBoundsLike,
  type LngLatLike,
  type MapMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { asset, fetchJson } from '../lib/data';
import type { LayerConfig, RasterMeta, TerrainMeta } from '../lib/types';

// All endpoints need no API key. (CARTO's public basemaps now require a key and
// return "API KEY REQUIRED" tiles, so they are not used.)
export const BASEMAPS = {
  light: {
    label: 'Light grey (Esri Canvas)',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors',
    maxzoom: 16,
  },
  dark: {
    label: 'Dark grey (Esri Canvas)',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Esri, HERE, Garmin, © OpenStreetMap contributors',
    maxzoom: 16,
  },
  osm: {
    label: 'OpenStreetMap',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors',
    maxzoom: 19,
  },
  satellite: {
    label: 'Satellite (Esri World Imagery)',
    tiles: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    ],
    attribution: 'Esri, Maxar, Earthstar Geographics and the GIS User Community',
    maxzoom: 19,
  },
  none: { label: 'No basemap', tiles: [], attribution: '', maxzoom: 19 },
} as const;

export type BasemapKey = keyof typeof BASEMAPS;

export const LAHORE_CENTER: LngLatLike = [74.33, 31.46];

/** Hypsometric ramp for the GEM-15 elevation background, in TRUE metres (EGM96). */
export const ELEV_RAMP: [number, string][] = [
  [196, '#1a6e3a'],
  [204, '#78a94e'],
  [211, '#d9d27a'],
  [219, '#c9935a'],
  [228, '#8c5a3c'],
];

export type TerrainBackground = 'off' | 'hillshade' | 'elevation' | 'both';

const styleFor = (key: BasemapKey): StyleSpecification => {
  const bm = BASEMAPS[key];
  if (!bm.tiles.length) {
    return {
      version: 8,
      sources: {},
      layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#eef2f7' } }],
    };
  }
  return {
    version: 8,
    sources: {
      base: {
        type: 'raster',
        tiles: [...bm.tiles],
        tileSize: 256,
        attribution: bm.attribution,
        maxzoom: bm.maxzoom,
      },
    },
    layers: [{ id: 'base', type: 'raster', source: 'base' }],
  };
};

/* ---------- geodesic helpers for the measure tool ---------- */
const R = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

function haversine(a: [number, number], b: [number, number]) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function ringArea(pts: [number, number][]) {
  if (pts.length < 3) return 0;
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    total += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
  }
  return Math.abs((total * R * R) / 2);
}

export interface MapViewProps {
  layers: LayerConfig[];
  /** ids currently switched on */
  active: string[];
  opacity?: Record<string, number>;
  basemap?: BasemapKey;
  height?: string;
  /** zoom to this layer id when it loads */
  fitTo?: string;
  onFeatureClick?: (layer: LayerConfig, props: Record<string, unknown>) => void;
  showMeasure?: boolean;
  showCoordinates?: boolean;
  showExport?: boolean;
  /** extra filter applied to classified layers: [field, allowedValues] */
  classFilter?: { field: string; values: (string | number)[] } | null;
  /** GEM-15 background drawn under the data layers */
  background?: TerrainBackground;
  /** drape everything over the GEM-15 surface in 3D */
  terrain3d?: boolean;
  /** vertical exaggeration for 3D — Lahore has only ~25 m of relief */
  exaggeration?: number;
}

export default function MapView({
  layers,
  active,
  opacity = {},
  basemap = 'light',
  height = '32rem',
  fitTo,
  onFeatureClick,
  showMeasure = false,
  showCoordinates = false,
  showExport = false,
  classFilter = null,
  background = 'off',
  terrain3d = false,
  exaggeration = 15,
}: MapViewProps) {
  const holder = useRef<HTMLDivElement | null>(null);
  const map = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState<{ lng: number; lat: number } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const fitted = useRef<string | null>(null);

  /* ---------- create the map once ---------- */
  useEffect(() => {
    if (!holder.current || map.current) return;
    const m = new MlMap({
      container: holder.current,
      style: styleFor(basemap),
      center: LAHORE_CENTER,
      zoom: 9.2,
      attributionControl: { compact: true },
      // preserveDrawingBuffer keeps the canvas readable after render, which the PNG export needs
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    m.addControl(new NavigationControl({ visualizePitch: false }), 'top-right');
    m.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
    m.on('load', () => setReady(true));
    m.on('mousemove', (e: MapMouseEvent) => setCursor({ lng: e.lngLat.lng, lat: e.lngLat.lat }));
    m.on('mouseout', () => setCursor(null));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
    };
    // basemap is handled by its own effect; creating once is deliberate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- swap basemap without losing data layers ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    setReady(false);
    fitted.current = null;
    m.setStyle(styleFor(basemap));
    const onStyle = () => setReady(true);
    m.once('styledata', onStyle);
  }, [basemap]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- (re)add data layers whenever the style or selection changes ---------- */
  const paintLayers = useCallback(async () => {
    const m = map.current;
    if (!m || !m.isStyleLoaded()) return;
    const bad: string[] = [];

    for (const L of layers) {
      if (L.type === 'raster-dem' || L.available === false) continue;
      const on = active.includes(L.id);
      const srcId = `src-${L.id}`;
      const ids = [
        `${L.id}-fill`,
        `${L.id}-line`,
        `${L.id}-circle`,
        `${L.id}-label`,
        `${L.id}-raster`,
        `${L.id}-extrude`,
      ];

      if (!on) {
        ids.forEach((i) => m.getLayer(i) && m.removeLayer(i));
        if (m.getSource(srcId)) m.removeSource(srcId);
        continue;
      }
      if (m.getSource(srcId)) continue; // already painted

      const op = opacity[L.id] ?? 1;
      try {
        if (L.type === 'image-raster') {
          const meta = await fetchJson<RasterMeta>(L.metaPath!);
          const c = meta.coordinates;
          m.addSource(srcId, {
            type: 'image',
            url: asset(L.path),
            coordinates: [c[0], c[1], c[2], c[3]],
          });
          m.addLayer({
            id: `${L.id}-raster`,
            type: 'raster',
            source: srcId,
            paint: { 'raster-opacity': op, 'raster-resampling': 'nearest' },
          });
          continue;
        }

        const data = await fetchJson<FeatureCollection>(L.path);
        m.addSource(srcId, { type: 'geojson', data });

        if (L.type === 'geojson-classified') {
          const field = L.classField ?? 'class';
          const stops: (string | number)[] = [];
          Object.entries(L.classColours ?? {}).forEach(([k, v]) => stops.push(Number(k), v));
          m.addLayer({
            id: `${L.id}-fill`,
            type: 'fill',
            source: srcId,
            paint: {
              'fill-color': ['match', ['get', field], ...stops, '#cbd5e1'] as never,
              'fill-opacity': 0.75 * op,
            },
          });
          m.addLayer({
            id: `${L.id}-line`,
            type: 'line',
            source: srcId,
            paint: { 'line-color': '#475569', 'line-width': 0.3, 'line-opacity': 0.6 * op },
          });
        } else if (L.type === 'geojson-polygon') {
          if (L.style?.fill) {
            m.addLayer({
              id: `${L.id}-fill`,
              type: 'fill',
              source: srcId,
              paint: {
                'fill-color': L.style.fill,
                'fill-opacity': (L.style.fillOpacity ?? 0.4) * op,
              },
            });
          }
          if (L.style?.line) {
            m.addLayer({
              id: `${L.id}-line`,
              type: 'line',
              source: srcId,
              paint: {
                'line-color': L.style.line,
                'line-width': L.style.lineWidth ?? 1,
                'line-opacity': op,
                ...(L.style.lineDash ? { 'line-dasharray': L.style.lineDash } : {}),
              },
            });
          }
        } else if (L.type === 'geojson-line') {
          m.addLayer({
            id: `${L.id}-line`,
            type: 'line',
            source: srcId,
            paint: {
              'line-color': L.style?.line ?? '#7c3aed',
              'line-width': L.style?.lineWidth ?? 2,
              'line-opacity': op,
            },
          });
        } else if (L.type === 'geojson-extrusion') {
          const hf = L.heightField ?? 'height_m';
          m.addLayer({
            id: `${L.id}-extrude`,
            type: 'fill-extrusion',
            source: srcId,
            paint: {
              'fill-extrusion-color': [
                'interpolate',
                ['linear'],
                ['coalesce', ['get', hf], 0],
                0,
                '#cbd5e1',
                15,
                '#94a3b8',
                40,
                '#475569',
                100,
                '#1e293b',
              ] as never,
              'fill-extrusion-height': ['coalesce', ['get', hf], 0] as never,
              'fill-extrusion-base': 0,
              'fill-extrusion-opacity': 0.88 * op,
            },
          });
        } else if (L.type === 'geojson-point') {
          m.addLayer({
            id: `${L.id}-circle`,
            type: 'circle',
            source: srcId,
            paint: {
              'circle-color': L.style?.colour ?? '#1d4ed8',
              'circle-radius': L.style?.radius ?? 6,
              'circle-opacity': op,
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 1.5,
              'circle-stroke-opacity': op,
            },
          });
        }
      } catch (e) {
        bad.push(`${L.name}: ${(e as Error).message}`);
      }
    }
    setFailed(bad);

    /* click handling — bind once per style load */
    if (onFeatureClick && !(m as unknown as { __clickBound?: boolean }).__clickBound) {
      (m as unknown as { __clickBound?: boolean }).__clickBound = true;
      m.on('click', (e) => {
        if ((m as unknown as { __measuring?: boolean }).__measuring) return;
        const hits = m.queryRenderedFeatures(e.point);
        for (const h of hits) {
          const base = String(h.layer.id).replace(/-(fill|line|circle|label|raster|extrude)$/, '');
          const L = layers.find((x) => x.id === base);
          if (L) {
            onFeatureClick(L, (h.properties ?? {}) as Record<string, unknown>);
            return;
          }
        }
      });
    }
  }, [layers, active, opacity, onFeatureClick]);

  useEffect(() => {
    if (ready) void paintLayers();
  }, [ready, paintLayers]);

  /* ---------- opacity updates without a repaint ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    for (const L of layers) {
      const op = opacity[L.id] ?? 1;
      const set = (id: string, prop: string, v: number) => {
        if (m.getLayer(id)) (m.setPaintProperty as (a: string, b: string, c: number) => void)(id, prop, v);
      };
      set(`${L.id}-raster`, 'raster-opacity', op);
      set(`${L.id}-fill`, 'fill-opacity', (L.style?.fillOpacity ?? 0.6) * op);
      set(`${L.id}-line`, 'line-opacity', op);
      set(`${L.id}-circle`, 'circle-opacity', op);
      set(`${L.id}-circle`, 'circle-stroke-opacity', op);
      set(`${L.id}-extrude`, 'fill-extrusion-opacity', 0.88 * op);
    }
  }, [opacity, layers, ready]);

  /* ---------- GEM-15 background and 3D terrain ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const L = layers.find((l) => l.type === 'raster-dem' && l.available !== false);
    if (!L?.metaPath) return;
    let alive = true;

    void fetchJson<TerrainMeta>(L.metaPath).then((t) => {
      if (!alive || !map.current || !m.isStyleLoaded()) return;
      const root = new URL(import.meta.env.BASE_URL, window.location.href).href;
      const src = {
        type: 'raster-dem' as const,
        tiles: [root + L.path],
        tileSize: t.tile_size,
        encoding: t.encoding,
        minzoom: t.minzoom,
        maxzoom: t.maxzoom,
        bounds: t.bounds,
        attribution: 'GEM-15 © Google (CC-BY 4.0)',
      };
      // MapLibre recommends separate sources for 3D terrain and for hillshade.
      if (!m.getSource('gem15-dem')) m.addSource('gem15-dem', src);
      if (!m.getSource('gem15-terrain')) m.addSource('gem15-terrain', src);

      const firstData = m
        .getStyle()
        .layers.find((l) => !['base', 'bg'].includes(l.id) && !l.id.startsWith('gem15-'))?.id;
      const off = t.datum_offset_m;

      const wantElev = background === 'elevation' || background === 'both';
      const wantHill = background === 'hillshade' || background === 'both';

      if (wantElev && !m.getLayer('gem15-elev')) {
        m.addLayer(
          {
            id: 'gem15-elev',
            type: 'color-relief',
            source: 'gem15-dem',
            paint: {
              'color-relief-color': [
                'interpolate',
                ['linear'],
                ['elevation'],
                ...ELEV_RAMP.flatMap(([h, c]) => [h - off, c]),
              ] as never,
              'color-relief-opacity': 0.75,
            },
          } as never,
          firstData,
        );
      }
      if (!wantElev && m.getLayer('gem15-elev')) m.removeLayer('gem15-elev');

      if (wantHill && !m.getLayer('gem15-hill')) {
        m.addLayer(
          {
            id: 'gem15-hill',
            type: 'hillshade',
            source: 'gem15-dem',
            paint: {
              'hillshade-exaggeration': 1,
              'hillshade-shadow-color': '#1e293b',
              'hillshade-highlight-color': '#ffffff',
              'hillshade-accent-color': '#475569',
            },
          },
          firstData,
        );
      }
      if (!wantHill && m.getLayer('gem15-hill')) m.removeLayer('gem15-hill');

      m.setTerrain(terrain3d ? { source: 'gem15-terrain', exaggeration } : null);
    });
    return () => {
      alive = false;
    };
  }, [ready, layers, background, terrain3d, exaggeration]);

  /* tilt the camera when 3D is switched on or off (not on every exaggeration change) */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.easeTo({ pitch: terrain3d ? 60 : 0, bearing: terrain3d ? -20 : 0, duration: 900 });
  }, [terrain3d, ready]);

  /* ---------- class filter ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    for (const L of layers) {
      const id = `${L.id}-fill`;
      if (L.type !== 'geojson-classified' || !m.getLayer(id)) continue;
      if (!classFilter || classFilter.values.length === 0) {
        m.setFilter(id, null);
      } else {
        m.setFilter(id, ['in', ['get', classFilter.field], ['literal', classFilter.values]] as never);
      }
    }
  }, [classFilter, layers, ready]);

  /* ---------- fit to a layer ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !fitTo || fitted.current === fitTo) return;
    const L = layers.find((x) => x.id === fitTo);
    if (!L) return;
    fitted.current = fitTo;
    const go = (bb: LngLatBoundsLike) => m.fitBounds(bb, { padding: 30, duration: 600 });
    if (L.type === 'image-raster' && L.metaPath) {
      void fetchJson<RasterMeta>(L.metaPath).then((mt) =>
        go([
          [mt.bounds.west, mt.bounds.south],
          [mt.bounds.east, mt.bounds.north],
        ]),
      );
    } else {
      void fetchJson<FeatureCollection>(L.path).then((fc) => {
        const b = new LngLatBounds();
        const walk = (c: unknown): void => {
          if (!Array.isArray(c)) return;
          if (typeof c[0] === 'number') {
            b.extend(c as [number, number]);
            return;
          }
          (c as unknown[]).forEach(walk);
        };
        fc.features.forEach((f) => f.geometry && walk((f.geometry as { coordinates: unknown }).coordinates));
        if (!b.isEmpty()) go(b);
      });
    }
  }, [fitTo, layers, ready]);

  /* ---------- measure tool ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m as unknown as { __measuring?: boolean }).__measuring = measuring;
    m.getCanvas().style.cursor = measuring ? 'crosshair' : '';
    if (!measuring) return;
    const onClick = (e: MapMouseEvent) =>
      setPoints((p) => [...p, [e.lngLat.lng, e.lngLat.lat]]);
    m.on('click', onClick);
    return () => {
      m.off('click', onClick);
      m.getCanvas().style.cursor = '';
    };
  }, [measuring, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const src = 'measure-src';
    const data: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        ...points.map((p, i) => ({
          type: 'Feature' as const,
          properties: { i },
          geometry: { type: 'Point' as const, coordinates: p },
        })),
        ...(points.length > 1
          ? [
              {
                type: 'Feature' as const,
                properties: {},
                geometry: { type: 'LineString' as const, coordinates: points },
              },
            ]
          : []),
      ],
    };
    const existing = m.getSource(src) as GeoJSONSource | undefined;
    if (existing) {
      existing.setData(data);
      return;
    }
    m.addSource(src, { type: 'geojson', data });
    m.addLayer({
      id: 'measure-line',
      type: 'line',
      source: src,
      filter: ['==', ['geometry-type'], 'LineString'],
      paint: { 'line-color': '#dc2626', 'line-width': 2, 'line-dasharray': [2, 1] },
    });
    m.addLayer({
      id: 'measure-pt',
      type: 'circle',
      source: src,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 4,
        'circle-color': '#dc2626',
        'circle-stroke-color': '#fff',
        'circle-stroke-width': 1.5,
      },
    });
  }, [points, ready]);

  const totalKm =
    points.length > 1
      ? points.slice(1).reduce((s, p, i) => s + haversine(points[i], p), 0) / 1000
      : 0;
  const areaKm2 = points.length > 2 ? ringArea(points) / 1e6 : 0;

  const exportPng = () => {
    const m = map.current;
    if (!m) return;
    m.once('render', () => {
      const url = m.getCanvas().toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = `lfsa-map-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
    });
    m.triggerRepaint();
  };

  return (
    <div className="relative overflow-hidden rounded-lg border border-slate-300">
      <div ref={holder} style={{ height }} className="w-full" role="application" aria-label="Map" />

      {(showCoordinates || showMeasure || showExport) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-end justify-between gap-2 p-2">
          {showCoordinates && (
            <div className="pointer-events-auto rounded border border-slate-300 bg-white/95 px-2 py-1 font-mono text-[11px] text-slate-600 shadow-sm">
              {cursor
                ? `${cursor.lat.toFixed(5)}° N, ${cursor.lng.toFixed(5)}° E`
                : 'move the pointer over the map'}
            </div>
          )}
          <div className="pointer-events-auto ml-auto flex items-center gap-2">
            {showMeasure && (
              <>
                {points.length > 0 && (
                  <span className="rounded border border-slate-300 bg-white/95 px-2 py-1 text-[11px] tabular-nums text-slate-700 shadow-sm">
                    {totalKm > 0 && `${totalKm.toFixed(2)} km`}
                    {areaKm2 > 0 && ` · ${areaKm2.toFixed(2)} km²`}
                  </span>
                )}
                <button
                  type="button"
                  className="btn !py-1 !text-xs"
                  onClick={() => {
                    setMeasuring((v) => !v);
                    if (measuring) setPoints([]);
                  }}
                >
                  {measuring ? 'Finish measuring' : 'Measure'}
                </button>
                {points.length > 0 && (
                  <button type="button" className="btn !py-1 !text-xs" onClick={() => setPoints([])}>
                    Clear
                  </button>
                )}
              </>
            )}
            {showExport && (
              <button type="button" className="btn !py-1 !text-xs" onClick={exportPng}>
                Export PNG
              </button>
            )}
          </div>
        </div>
      )}

      {failed.length > 0 && (
        <div className="absolute left-2 top-2 max-w-xs rounded border border-rose-300 bg-rose-50 p-2 text-[11px] text-rose-900 shadow">
          <p className="font-semibold">Some layers did not load</p>
          <ul className="mt-1 list-disc pl-4">
            {failed.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
