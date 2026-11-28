import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  GeoJSONSource,
  LngLatBounds,
  Map as MlMap,
  NavigationControl,
  Popup,
  ScaleControl,
  type LngLatBoundsLike,
  type LngLatLike,
  type MapMouseEvent,
  type StyleSpecification,
} from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { asset, fetchJson } from '../lib/data';
import type { LayerConfig, RasterMeta, TerrainMeta } from '../lib/types';

/* ------------------------------------------------------------------ basemaps */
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
  none: { label: 'No basemap', tiles: [] as string[], attribution: '', maxzoom: 19 },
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

/* ---------------------------------------------------------- geodesic helpers */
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

/* ------------------------------------------------------------------- z-order */
// Every layer this component adds gets a rank; after each paint the layers are
// re-stacked by rank, so the stacking never depends on the order of clicks.
function rankOf(id: string, layers: LayerConfig[]): number {
  if (id === 'bg') return 0;
  if (id === 'base') return 1;
  if (id === 'gem15-elev') return 2;
  if (id === 'gem15-hill') return 3;
  if (id === 'anim-raster') return 10;
  if (id.startsWith('measure-')) return 95;
  if (id === 'user-fill') return 80;
  if (id === 'user-line') return 81;
  if (id === 'user-vertex') return 82;
  if (id === 'user-pond') return 83;
  if (id === 'district-mask') return 34;
  if (id === 'district-wall') return 52;
  if (id === 'district-glow') return 70;
  if (id === 'district-line') return 71;
  const base = id.replace(/-(fill|line|circle|raster|extrude)$/, '');
  const L = layers.find((l) => l.id === base);
  const isBoundary = base === 'model_area';
  if (id.endsWith('-raster')) return 10;
  if (id.endsWith('-fill')) return L?.type === 'geojson-classified' ? 20 : 30;
  if (id.endsWith('-extrude')) return 50;
  if (id.endsWith('-circle')) return 60;
  if (id.endsWith('-line')) return isBoundary ? 68 : 40;
  return 45;
}

export interface CanvasOverlay {
  canvas: HTMLCanvasElement;
  coordinates: [number, number][];
  opacity?: number;
}

export interface MapViewProps {
  layers: LayerConfig[];
  active: string[];
  opacity?: Record<string, number>;
  basemap?: BasemapKey;
  height?: string;
  fitTo?: string;
  onFeatureClick?: (layer: LayerConfig, props: Record<string, unknown>) => void;
  showMeasure?: boolean;
  showCoordinates?: boolean;
  showExport?: boolean;
  classFilter?: { field: string; values: (string | number)[] } | null;
  background?: TerrainBackground;
  terrain3d?: boolean;
  exaggeration?: number;
  /** an animated canvas drawn as a raster (water animation) */
  canvasOverlay?: CanvasOverlay | null;
  /** called on map click; return text to show it in a popup at the click */
  probe?: (lng: number, lat: number) => string | null;
  /** receives the map instance (for overlays that need to project coordinates) */
  onMap?: (m: MlMap | null) => void;
  /** HTML drawn over the map, e.g. the rain canvas */
  overlay?: ReactNode;
  /** called first on every click; return true to consume it (drawing tools) */
  onMapClick?: (lng: number, lat: number) => boolean;
  onMapDblClick?: (lng: number, lat: number) => void;
  /** drawing mode: crosshair cursor, no double-click zoom */
  drawing?: boolean;
  /** user geometry: features with properties.kind = 'area' | 'vertex' | 'pond' */
  shapes?: FeatureCollection | null;
}

const DISTRICT_EXTRA = ['district-mask', 'district-glow', 'district-line', 'district-wall'];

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
  canvasOverlay = null,
  probe,
  onMap,
  overlay,
  onMapClick,
  onMapDblClick,
  drawing = false,
  shapes = null,
}: MapViewProps) {
  const holder = useRef<HTMLDivElement | null>(null);
  const map = useRef<MlMap | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const popup = useRef<Popup | null>(null);
  const [ready, setReady] = useState(false);
  const [cursor, setCursor] = useState<{ lng: number; lat: number } | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const measuringRef = useRef(false);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [failed, setFailed] = useState<string[]>([]);
  const fitted = useRef<string | null>(null);

  // the latest props, read inside the serialized painter and the click handler
  const latest = useRef({ layers, active, opacity, background, terrain3d, exaggeration, canvasOverlay, classFilter, onFeatureClick, probe, onMapClick, onMapDblClick });
  latest.current = { layers, active, opacity, background, terrain3d, exaggeration, canvasOverlay, classFilter, onFeatureClick, probe, onMapClick, onMapDblClick };
  const animKey = useRef<{ canvas: HTMLCanvasElement | null; coords: string }>({ canvas: null, coords: '' });

  /* ---------- create the map once ---------- */
  useEffect(() => {
    if (!holder.current || map.current) return;
    const bm = BASEMAPS[basemap];
    const style: StyleSpecification = {
      version: 8,
      sources: bm.tiles.length
        ? {
            base: {
              type: 'raster',
              tiles: [...bm.tiles],
              tileSize: 256,
              attribution: bm.attribution,
              maxzoom: bm.maxzoom,
            },
          }
        : {},
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#eef2f7' } },
        ...(bm.tiles.length ? [{ id: 'base', type: 'raster' as const, source: 'base' }] : []),
      ],
    };
    const m = new MlMap({
      container: holder.current,
      style,
      center: LAHORE_CENTER,
      zoom: 9.2,
      attributionControl: { compact: true },
      canvasContextAttributes: { preserveDrawingBuffer: true }, // PNG export reads the canvas
    });
    m.addControl(new NavigationControl({ visualizePitch: true }), 'top-right');
    m.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left');
    m.on('load', () => setReady(true));
    m.on('mousemove', (e: MapMouseEvent) => setCursor({ lng: e.lngLat.lng, lat: e.lngLat.lat }));
    m.on('mouseout', () => setCursor(null));
    m.on('click', (e: MapMouseEvent) => {
      if (measuringRef.current) {
        setPoints((p) => [...p, [e.lngLat.lng, e.lngLat.lat]]);
        return;
      }
      if (latest.current.onMapClick?.(e.lngLat.lng, e.lngLat.lat)) return;
      const { probe: pr, onFeatureClick: ofc, layers: ls } = latest.current;
      const text = pr?.(e.lngLat.lng, e.lngLat.lat);
      if (text) {
        popup.current?.remove();
        popup.current = new Popup({ closeButton: true, maxWidth: '260px' })
          .setLngLat(e.lngLat)
          .setHTML(text)
          .addTo(m);
      }
      if (ofc) {
        for (const h of m.queryRenderedFeatures(e.point)) {
          const base = String(h.layer.id).replace(/-(fill|line|circle|raster|extrude)$/, '');
          const L = ls.find((x) => x.id === base);
          if (L) {
            ofc(L, (h.properties ?? {}) as Record<string, unknown>);
            return;
          }
        }
      }
    });
    m.on('dblclick', (e: MapMouseEvent) => latest.current.onMapDblClick?.(e.lngLat.lng, e.lngLat.lat));
    map.current = m;
    onMap?.(m);
    return () => {
      onMap?.(null);
      m.remove();
      map.current = null;
    };
    // created once on purpose; props are read through `latest`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- the painter: one run at a time, always from the latest props ---------- */
  const paintOnce = useCallback(async () => {
    const m = map.current;
    if (!m || !ready) return;
    const P = latest.current;
    const bad: string[] = [];

    // prefetch everything we will need, before touching the map
    const want = P.layers.filter(
      (l) => P.active.includes(l.id) && l.type !== 'raster-dem' && l.available !== false,
    );
    const data = new Map<string, FeatureCollection | RasterMeta>();
    const extras = new Map<string, FeatureCollection>();
    await Promise.all(
      want.map(async (L) => {
        try {
          if (L.type === 'image-raster') data.set(L.id, await fetchJson<RasterMeta>(L.metaPath!));
          else data.set(L.id, await fetchJson<FeatureCollection>(L.path));
          if (L.maskPath) extras.set('mask', await fetchJson<FeatureCollection>(L.maskPath));
          if (L.wallPath) extras.set('wall', await fetchJson<FeatureCollection>(L.wallPath));
        } catch (e) {
          bad.push(`${L.name}: ${(e as Error).message}`);
        }
      }),
    );
    const terrainL = P.layers.find((l) => l.type === 'raster-dem' && l.available !== false);
    const terrain = terrainL?.metaPath ? await fetchJson<TerrainMeta>(terrainL.metaPath).catch(() => null) : null;
    if (map.current !== m) return; // unmounted while fetching

    const rm = (id: string) => m.getLayer(id) && m.removeLayer(id);
    const rmSrc = (id: string) => m.getSource(id) && m.removeSource(id);

    /* data layers */
    for (const L of P.layers) {
      if (L.type === 'raster-dem' || L.available === false) continue;
      const on = want.some((w) => w.id === L.id) && data.has(L.id);
      const srcId = `src-${L.id}`;
      const ids = ['fill', 'line', 'circle', 'raster', 'extrude'].map((s) => `${L.id}-${s}`);
      const isDistrict = !!(L.maskPath || L.wallPath);
      if (!on) {
        ids.forEach(rm);
        rmSrc(srcId);
        if (isDistrict) {
          DISTRICT_EXTRA.forEach(rm);
          rmSrc('src-district-mask');
          rmSrc('src-district-wall');
        }
        continue;
      }
      const op = P.opacity[L.id] ?? 1;
      if (!m.getSource(srcId)) {
        if (L.type === 'image-raster') {
          const meta = data.get(L.id) as RasterMeta;
          const c = meta.coordinates;
          m.addSource(srcId, { type: 'image', url: asset(L.path), coordinates: [c[0], c[1], c[2], c[3]] });
        } else {
          m.addSource(srcId, { type: 'geojson', data: data.get(L.id) as FeatureCollection });
        }
      }
      const add = (spec: Parameters<MlMap['addLayer']>[0]) => {
        if (!m.getLayer(spec.id)) m.addLayer(spec);
      };
      if (L.type === 'image-raster') {
        add({ id: `${L.id}-raster`, type: 'raster', source: srcId, paint: { 'raster-opacity': op, 'raster-resampling': 'nearest' } });
      } else if (L.type === 'geojson-classified') {
        const field = L.classField ?? 'class';
        const stops: (string | number)[] = [];
        Object.entries(L.classColours ?? {}).forEach(([k, v]) => stops.push(Number(k), v));
        add({ id: `${L.id}-fill`, type: 'fill', source: srcId, paint: { 'fill-color': ['match', ['get', field], ...stops, '#cbd5e1'] as never, 'fill-opacity': 0.75 * op } });
        add({ id: `${L.id}-line`, type: 'line', source: srcId, paint: { 'line-color': '#475569', 'line-width': 0.3, 'line-opacity': 0.6 * op } });
      } else if (L.type === 'geojson-polygon') {
        if (L.style?.fill) {
          add({ id: `${L.id}-fill`, type: 'fill', source: srcId, paint: { 'fill-color': L.style.fill, 'fill-opacity': (L.style.fillOpacity ?? 0.4) * op } });
        }
        if (L.style?.line && !isDistrict) {
          add({ id: `${L.id}-line`, type: 'line', source: srcId, paint: { 'line-color': L.style.line, 'line-width': L.style.lineWidth ?? 1, 'line-opacity': op, ...(L.style.lineDash ? { 'line-dasharray': L.style.lineDash } : {}) } });
        }
      } else if (L.type === 'geojson-line') {
        add({ id: `${L.id}-line`, type: 'line', source: srcId, paint: { 'line-color': L.style?.line ?? '#7c3aed', 'line-width': L.style?.lineWidth ?? 2, 'line-opacity': op } });
      } else if (L.type === 'geojson-point') {
        add({ id: `${L.id}-circle`, type: 'circle', source: srcId, paint: { 'circle-color': L.style?.colour ?? '#1d4ed8', 'circle-radius': L.style?.radius ?? 6, 'circle-opacity': op, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5, 'circle-stroke-opacity': op } });
      } else if (L.type === 'geojson-extrusion') {
        const hf = L.heightField ?? 'height_m';
        add({ id: `${L.id}-extrude`, type: 'fill-extrusion', source: srcId, paint: { 'fill-extrusion-color': ['interpolate', ['linear'], ['coalesce', ['get', hf], 0], 0, '#e2e8f0', 15, '#94a3b8', 40, '#475569', 100, '#1e293b'] as never, 'fill-extrusion-height': ['coalesce', ['get', hf], 0] as never, 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.9 * op, 'fill-extrusion-vertical-gradient': true } });
      }

      /* the district: dimmed outside, red line with a glow, 3D wall */
      if (isDistrict) {
        const red = L.style?.line ?? '#dc2626';
        const mask = extras.get('mask');
        if (mask && !m.getSource('src-district-mask')) m.addSource('src-district-mask', { type: 'geojson', data: mask });
        if (mask) add({ id: 'district-mask', type: 'fill', source: 'src-district-mask', paint: { 'fill-color': '#0f172a', 'fill-opacity': 0.32 * op } });
        add({ id: 'district-glow', type: 'line', source: srcId, layout: { 'line-join': 'round' }, paint: { 'line-color': red, 'line-width': 12, 'line-blur': 8, 'line-opacity': 0.45 * op } });
        add({ id: 'district-line', type: 'line', source: srcId, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': red, 'line-width': L.style?.lineWidth ?? 3, 'line-opacity': op } });
        const wall = extras.get('wall');
        if (wall && P.terrain3d) {
          if (!m.getSource('src-district-wall')) m.addSource('src-district-wall', { type: 'geojson', data: wall });
          // The wall is a visual cue, not a terrain feature: it scales with the 3D
          // exaggeration so it reads as a rim at district scale (~60 km across).
          const wallH = Math.max(400, 80 * P.exaggeration);
          add({ id: 'district-wall', type: 'fill-extrusion', source: 'src-district-wall', paint: { 'fill-extrusion-color': red, 'fill-extrusion-height': wallH, 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.6 * op, 'fill-extrusion-vertical-gradient': true } });
          m.setPaintProperty('district-wall', 'fill-extrusion-height', wallH);
        } else {
          rm('district-wall');
        }
      }
    }

    /* animated canvas (water animation) */
    const co = P.canvasOverlay;
    if (co) {
      const coordsKey = JSON.stringify(co.coordinates);
      if (m.getSource('anim') && animKey.current.canvas !== co.canvas) {
        rm('anim-raster');
        rmSrc('anim');
      }
      const src = m.getSource('anim') as { setCoordinates?: (c: unknown) => void } | undefined;
      if (!src) {
        m.addSource('anim', { type: 'canvas', canvas: co.canvas, coordinates: co.coordinates as never, animate: true } as never);
      } else if (animKey.current.coords !== coordsKey) {
        src.setCoordinates?.(co.coordinates);
      }
      animKey.current = { canvas: co.canvas, coords: coordsKey };
      if (!m.getLayer('anim-raster')) {
        m.addLayer({ id: 'anim-raster', type: 'raster', source: 'anim', paint: { 'raster-opacity': co.opacity ?? 1, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } });
      }
    } else {
      rm('anim-raster');
      rmSrc('anim');
      animKey.current = { canvas: null, coords: '' };
    }

    /* GEM-15 background and 3D */
    if (terrainL && terrain) {
      const root = new URL(import.meta.env.BASE_URL, window.location.href).href;
      const src = {
        type: 'raster-dem' as const,
        tiles: [root + terrainL.path],
        tileSize: terrain.tile_size,
        encoding: terrain.encoding,
        minzoom: terrain.minzoom,
        maxzoom: terrain.maxzoom,
        bounds: terrain.bounds,
        attribution: 'GEM-15 © Google (CC-BY 4.0)',
      };
      if (!m.getSource('gem15-dem')) m.addSource('gem15-dem', src);
      if (!m.getSource('gem15-terrain')) m.addSource('gem15-terrain', src);
      const off = terrain.datum_offset_m;
      const wantElev = P.background === 'elevation' || P.background === 'both';
      const wantHill = P.background === 'hillshade' || P.background === 'both';
      if (wantElev && !m.getLayer('gem15-elev')) {
        m.addLayer({ id: 'gem15-elev', type: 'color-relief', source: 'gem15-dem', paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], ...ELEV_RAMP.flatMap(([h, c]) => [h - off, c])] as never, 'color-relief-opacity': 0.75 } } as never);
      }
      if (!wantElev) rm('gem15-elev');
      if (wantHill && !m.getLayer('gem15-hill')) {
        m.addLayer({ id: 'gem15-hill', type: 'hillshade', source: 'gem15-dem', paint: { 'hillshade-exaggeration': 1, 'hillshade-shadow-color': '#1e293b', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#475569' } });
      }
      if (!wantHill) rm('gem15-hill');
      m.setTerrain(P.terrain3d ? { source: 'gem15-terrain', exaggeration: P.exaggeration } : null);
    }

    /* class filter */
    for (const L of P.layers) {
      const id = `${L.id}-fill`;
      if (L.type !== 'geojson-classified' || !m.getLayer(id)) continue;
      const cf = P.classFilter;
      m.setFilter(id, !cf || cf.values.length === 0 ? null : (['in', ['get', cf.field], ['literal', cf.values]] as never));
    }

    /* opacity, for layers that already existed */
    for (const L of P.layers) {
      const op = P.opacity[L.id] ?? 1;
      const set = (id: string, prop: string, v: number) => {
        if (m.getLayer(id)) (m.setPaintProperty as (a: string, b: string, c: number) => void)(id, prop, v);
      };
      set(`${L.id}-raster`, 'raster-opacity', op);
      set(`${L.id}-fill`, 'fill-opacity', (L.type === 'geojson-classified' ? 0.75 : L.style?.fillOpacity ?? 0.4) * op);
      if (!(L.maskPath || L.wallPath)) set(`${L.id}-line`, 'line-opacity', L.type === 'geojson-classified' ? 0.6 * op : op);
      set(`${L.id}-circle`, 'circle-opacity', op);
      set(`${L.id}-circle`, 'circle-stroke-opacity', op);
      set(`${L.id}-extrude`, 'fill-extrusion-opacity', 0.9 * op);
      if (L.maskPath || L.wallPath) {
        set('district-line', 'line-opacity', op);
        set('district-glow', 'line-opacity', 0.45 * op);
        set('district-mask', 'fill-opacity', 0.32 * op);
        set('district-wall', 'fill-extrusion-opacity', 0.6 * op);
      }
    }

    /* re-stack by rank */
    const ids = (m.getStyle().layers ?? []).map((l) => l.id);
    [...ids]
      .sort((a, b) => rankOf(a, P.layers) - rankOf(b, P.layers))
      .forEach((id) => m.moveLayer(id));

    // only update when it changed, or every paint would re-render and repaint again
    setFailed((prev) => (prev.join('|') === bad.join('|') ? prev : bad));
  }, [ready]);

  /** queue a repaint behind any that is still running — never two at once */
  const repaint = useCallback(() => {
    queue.current = queue.current.then(paintOnce).catch((e) => setFailed([String(e)]));
  }, [paintOnce]);

  // compare by value: callers often pass fresh arrays/objects on every render
  const paintKey = JSON.stringify({ active, opacity, background, terrain3d, exaggeration, classFilter });
  useEffect(() => {
    if (ready) repaint();
  }, [ready, repaint, paintKey, layers, canvasOverlay]);

  /* ---------- basemap: swap only the base tiles, never the whole style ---------- */
  const firstBasemap = useRef(basemap);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    if (firstBasemap.current === basemap) return;
    firstBasemap.current = basemap;
    if (m.getLayer('base')) m.removeLayer('base');
    if (m.getSource('base')) m.removeSource('base');
    const bm = BASEMAPS[basemap];
    if (bm.tiles.length) {
      m.addSource('base', { type: 'raster', tiles: [...bm.tiles], tileSize: 256, attribution: bm.attribution, maxzoom: bm.maxzoom });
      const above = (m.getStyle().layers ?? []).find((l) => l.id !== 'bg')?.id;
      m.addLayer({ id: 'base', type: 'raster', source: 'base' }, above);
    }
  }, [basemap, ready]);

  /* ---------- drawing mode ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    if (drawing) m.doubleClickZoom?.disable();
    else m.doubleClickZoom?.enable();
    m.getCanvas().style.cursor = drawing ? 'crosshair' : '';
  }, [drawing, ready]);

  /* ---------- user shapes: rain area, its vertices, the pools found ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const data: FeatureCollection = shapes ?? { type: 'FeatureCollection', features: [] };
    const src = m.getSource('user-src') as GeoJSONSource | undefined;
    if (src) {
      src.setData(data);
      return;
    }
    m.addSource('user-src', { type: 'geojson', data });
    m.addLayer({ id: 'user-fill', type: 'fill', source: 'user-src', filter: ['==', ['get', 'kind'], 'area'], paint: { 'fill-color': '#38bdf8', 'fill-opacity': 0.1 } });
    m.addLayer({ id: 'user-line', type: 'line', source: 'user-src', filter: ['in', ['get', 'kind'], ['literal', ['area', 'path']]], paint: { 'line-color': '#0369a1', 'line-width': 2.5, 'line-dasharray': [2, 1.2] } });
    m.addLayer({ id: 'user-vertex', type: 'circle', source: 'user-src', filter: ['==', ['get', 'kind'], 'vertex'], paint: { 'circle-radius': 4.5, 'circle-color': '#ffffff', 'circle-stroke-color': '#0369a1', 'circle-stroke-width': 2 } });
    m.addLayer({ id: 'user-pond', type: 'circle', source: 'user-src', filter: ['==', ['get', 'kind'], 'pond'], paint: { 'circle-radius': 9, 'circle-color': '#1e3a8a', 'circle-opacity': 0.85, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } });
    repaint(); // re-stack so the shapes sit on top
  }, [shapes, ready, repaint]);

  /* ---------- camera tilt when 3D is toggled ---------- */
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.easeTo({ pitch: terrain3d ? 62 : 0, bearing: terrain3d ? -18 : 0, duration: 900 });
  }, [terrain3d, ready]);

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
    measuringRef.current = measuring;
    const m = map.current;
    if (m) m.getCanvas().style.cursor = measuring ? 'crosshair' : '';
  }, [measuring]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const src = 'measure-src';
    const data: FeatureCollection = {
      type: 'FeatureCollection',
      features: [
        ...points.map((p, i) => ({ type: 'Feature' as const, properties: { i }, geometry: { type: 'Point' as const, coordinates: p } })),
        ...(points.length > 1
          ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: points } }]
          : []),
      ],
    };
    const existing = m.getSource(src) as GeoJSONSource | undefined;
    if (existing) {
      existing.setData(data);
      return;
    }
    m.addSource(src, { type: 'geojson', data });
    m.addLayer({ id: 'measure-line', type: 'line', source: src, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#f59e0b', 'line-width': 2.5, 'line-dasharray': [2, 1] } });
    m.addLayer({ id: 'measure-pt', type: 'circle', source: src, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 4, 'circle-color': '#f59e0b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 1.5 } });
  }, [points, ready]);

  const totalKm = points.length > 1 ? points.slice(1).reduce((s, p, i) => s + haversine(points[i], p), 0) / 1000 : 0;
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

  const showBar = showCoordinates || showMeasure || showExport;

  return (
    <div>
      <div className={`relative overflow-hidden border border-slate-300 ${showBar ? 'rounded-t-lg' : 'rounded-lg'}`}>
        <div ref={holder} style={{ height }} className="w-full" role="application" aria-label="Map" />
        {overlay && <div className="pointer-events-none absolute inset-0">{overlay}</div>}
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

      {/* tools sit BELOW the map, so they can never cover the scale bar or attribution */}
      {showBar && (
        <div className="flex flex-wrap items-center gap-2 rounded-b-lg border border-t-0 border-slate-300 bg-slate-50 px-2 py-1.5">
          {showCoordinates && (
            <span className="font-mono text-[11px] text-slate-600" aria-live="off">
              {cursor ? `${cursor.lat.toFixed(5)}° N, ${cursor.lng.toFixed(5)}° E` : 'Move the pointer over the map for coordinates'}
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {showMeasure && (
              <>
                {points.length > 0 && (
                  <span className="text-[11px] tabular-nums text-slate-700">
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
    </div>
  );
}
