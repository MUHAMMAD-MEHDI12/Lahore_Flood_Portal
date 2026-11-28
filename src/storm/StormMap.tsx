import { useEffect, useRef, useState } from 'react';
import { Map as MlMap, Marker, Popup, type RasterTileSource, type StyleSpecification } from 'maplibre-gl';
import { asset } from '../lib/data';

const BASE = {
  light: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
  satellite: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
};
const BASE_ATTR = {
  light: 'Esri, HERE, Garmin, © OpenStreetMap contributors',
  satellite: 'Esri, Maxar, Earthstar Geographics',
};

export interface Camera {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  duration?: number;
}

export interface MapLabel {
  id: string;
  lngLat: [number, number];
  text: string;
  tone?: 'dark' | 'red';
}

export interface StormMapProps {
  canvas: HTMLCanvasElement | null;
  coordinates: [number, number][] | null;
  /** bumped whenever the canvas content changes */
  canvasVersion: number;
  satellite: boolean;
  terrain3d: boolean;
  /** Ground (hillshade) visible */
  ground: boolean;
  buildings: boolean;
  naturalWater: boolean;
  camera: Camera | null;
  labels: MapLabel[];
  onProbe?: (lngLat: [number, number]) => string | null;
  onMap?: (m: MlMap | null) => void;
}

export default function StormMap(p: StormMapProps) {
  const el = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [ready, setReady] = useState(false);
  const live = useRef(p);
  live.current = p;

  /* ---- create the map once ---- */
  useEffect(() => {
    if (!el.current) return;
    const root = new URL(import.meta.env.BASE_URL, window.location.href).href;
    const dem = {
      type: 'raster-dem' as const,
      tiles: [root + 'data/terrain/{z}/{x}/{y}.png'],
      tileSize: 256,
      encoding: 'terrarium' as const,
      minzoom: 8,
      maxzoom: 13,
      bounds: [73.92278, 31.13576, 74.7219, 31.77423] as [number, number, number, number],
      attribution: 'GEM-15 © Google (CC-BY 4.0)',
    };
    const style: StyleSpecification = {
      version: 8,
      glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
      sources: {
        base: { type: 'raster', tiles: [...BASE.light], tileSize: 256, maxzoom: 18, attribution: BASE_ATTR.light },
        dem: dem,
        demT: dem,
        district: { type: 'geojson', data: asset('data/boundary/lahore_district.geojson') },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#e9ecef' } },
        { id: 'base', type: 'raster', source: 'base', paint: { 'raster-saturation': -0.25 } },
        {
          id: 'hill', type: 'hillshade', source: 'dem',
          paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': '#3b4a5a', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#64748b' },
        },
        { id: 'district-line', type: 'line', source: 'district', paint: { 'line-color': '#dc2626', 'line-width': 2, 'line-opacity': 0.85 } },
      ],
    };
    const m = new MlMap({
      container: el.current,
      style,
      center: [74.33, 31.47],
      zoom: 10.2,
      pitch: 0,
      maxPitch: 80,
      attributionControl: { compact: true },
      canvasContextAttributes: { preserveDrawingBuffer: true },
    });
    mapRef.current = m;
    m.on('load', () => {
      setReady(true);
      live.current.onMap?.(m);
    });
    m.on('click', (e) => {
      const txt = live.current.onProbe?.([e.lngLat.lng, e.lngLat.lat]);
      if (txt) new Popup({ closeButton: true, maxWidth: '260px' }).setLngLat(e.lngLat).setHTML(txt).addTo(m);
    });
    return () => {
      live.current.onMap?.(null);
      m.remove();
      mapRef.current = null;
    };
  }, []);

  /* ---- basemap ---- */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const src = m.getSource('base') as RasterTileSource | undefined;
    src?.setTiles(p.satellite ? [...BASE.satellite] : [...BASE.light]);
    m.setPaintProperty('base', 'raster-saturation', p.satellite ? -0.1 : -0.25);
  }, [p.satellite, ready]);

  /* ---- ground + 3D ---- */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    m.setLayoutProperty('hill', 'visibility', p.ground ? 'visible' : 'none');
    m.setTerrain(p.terrain3d ? { source: 'demT', exaggeration: 1.6 } : null);
  }, [p.ground, p.terrain3d, ready]);

  /* ---- water canvas ---- */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    if (!p.canvas || !p.coordinates) {
      if (m.getLayer('water')) m.removeLayer('water');
      if (m.getSource('water')) m.removeSource('water');
      return;
    }
    const src = m.getSource('water') as unknown as { canvas?: HTMLCanvasElement; setCoordinates?: (c: unknown) => void } | undefined;
    if (src && src.canvas !== p.canvas) {
      m.removeLayer('water');
      m.removeSource('water');
    }
    if (!m.getSource('water')) {
      m.addSource('water', { type: 'canvas', canvas: p.canvas, coordinates: p.coordinates, animate: true } as never);
      m.addLayer(
        { id: 'water', type: 'raster', source: 'water', paint: { 'raster-opacity': 0.95, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } },
        m.getLayer('buildings') ? 'buildings' : 'district-line',
      );
    }
  }, [p.canvas, p.coordinates, ready]);

  /* ---- natural water and buildings (loaded only when their files exist) ---- */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const ensure = async (id: string, file: string, add: () => void) => {
      if (m.getSource(id)) return;
      try {
        const r = await fetch(asset(file), { method: 'HEAD' });
        if (!r.ok) return;
        m.addSource(id, { type: 'geojson', data: asset(file) });
        add();
      } catch {
        /* layer not built yet: stays off */
      }
    };
    if (p.naturalWater)
      void ensure('natwater', 'data/storm_layers/natural_water.geojson', () =>
        m.addLayer({ id: 'natwater', type: 'fill', source: 'natwater', paint: { 'fill-color': '#4f9fd8', 'fill-opacity': 0.75 } }, 'water'),
      );
    if (m.getLayer('natwater')) m.setLayoutProperty('natwater', 'visibility', p.naturalWater ? 'visible' : 'none');
    if (p.buildings)
      void ensure('bld', 'data/storm_layers/buildings.geojson', () =>
        m.addLayer({
          id: 'buildings', type: 'fill-extrusion', source: 'bld', minzoom: 12.5,
          paint: {
            'fill-extrusion-color': ['coalesce', ['get', 'c'], '#d6d3cd'],
            'fill-extrusion-height': ['coalesce', ['get', 'h'], 6],
            'fill-extrusion-opacity': 0.92,
          },
        } as never),
      );
    if (m.getLayer('buildings')) m.setLayoutProperty('buildings', 'visibility', p.buildings ? 'visible' : 'none');
  }, [p.naturalWater, p.buildings, ready]);

  /* ---- camera (story steps) ---- */
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !p.camera) return;
    m.flyTo({ ...p.camera, duration: p.camera.duration ?? 3500, essential: true });
  }, [p.camera, ready]);

  /* ---- labels ---- */
  const markers = useRef(new Map<string, Marker>());
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const keep = new Set(p.labels.map((l) => l.id));
    for (const [id, mk] of markers.current) if (!keep.has(id)) { mk.remove(); markers.current.delete(id); }
    for (const l of p.labels) {
      let mk = markers.current.get(l.id);
      if (!mk) {
        const div = document.createElement('div');
        mk = new Marker({ element: div, anchor: 'bottom' }).setLngLat(l.lngLat).addTo(m);
        markers.current.set(l.id, mk);
      }
      mk.setLngLat(l.lngLat);
      const div = mk.getElement();
      div.className =
        l.tone === 'red'
          ? 'pointer-events-none flex flex-col items-center'
          : 'pointer-events-none rounded-full border border-amber-300 bg-slate-900/85 px-2.5 py-0.5 text-xs font-medium text-white shadow';
      div.innerHTML =
        l.tone === 'red'
          ? `<span class="rounded bg-white/90 px-1 text-[10px] text-slate-800 shadow">${l.text}</span><span class="mt-0.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-red-500 shadow"></span>`
          : l.text;
    }
  }, [p.labels, ready]);

  /* ---- repaint the canvas source when its pixels change ---- */
  useEffect(() => {
    const m = mapRef.current;
    if (m && ready) m.triggerRepaint();
  }, [p.canvasVersion, ready]);

  return <div ref={el} className="absolute inset-0" />;
}
