import type { FeatureCollection } from 'geojson';

export type DataStatus = 'verified' | 'verified-model' | 'generalised' | 'demo' | 'pending';

export interface LayerStyle {
  line?: string | null;
  lineWidth?: number;
  lineDash?: number[];
  fill?: string | null;
  fillOpacity?: number;
  colour?: string;
  radius?: number;
}

export interface LayerConfig {
  id: string;
  name: string;
  group: string;
  path: string;
  metaPath?: string;
  type:
    | 'geojson-polygon'
    | 'geojson-line'
    | 'geojson-point'
    | 'geojson-classified'
    | 'geojson-extrusion'
    | 'image-raster'
    | 'raster-dem';
  style?: LayerStyle;
  classField?: string;
  classLabels?: Record<string, string>;
  classColours?: Record<string, string>;
  labelField?: string;
  units?: string | null;
  source: string;
  data_date?: string | null;
  status: DataStatus;
  area_km2?: number;
  area_caveat?: string;
  crs: string;
  defaultOn?: boolean;
  /** false = defined but data not supplied yet */
  available?: boolean;
  /** property holding building height in metres (extrusion layers) */
  heightField?: string;
  /** district only: polygon of everything outside it, dimmed on the map */
  maskPath?: string;
  /** district only: thin ring polygon extruded as a 3D wall */
  wallPath?: string;
  note?: string;
}

export interface TerrainMeta {
  status: DataStatus;
  title: string;
  source: string;
  data_date: string;
  encoding: 'terrarium' | 'mapbox';
  tile_size: number;
  minzoom: number;
  maxzoom: number;
  bounds: [number, number, number, number];
  datum_offset_m: number;
  datum_note: string;
  vertical_datum: string;
  elevation_m: { p1: number; p50: number; p99: number };
  caveats: string[];
  tiles: number;
  bytes: number;
}

export interface TableConfig {
  id: string;
  path: string;
  status: DataStatus;
}

export interface LayersFile {
  schema_version: string;
  updated: string;
  status_values: Record<string, string>;
  layers: LayerConfig[];
  tables: TableConfig[];
}

export interface RasterMeta {
  status: DataStatus;
  title: string;
  scenario: string;
  source: string;
  data_date: string;
  units: string;
  crs: string;
  bounds: { west: number; south: number; east: number; north: number };
  coordinates: [number, number][];
  pixels: [number, number];
  classes: { label: string; min_ft: number; max_ft: number | null; colour: string }[];
  depth_area_native_15m: { ft: number; cells: number; area_km2: number }[];
  note: string;
}

export type Loaded =
  | { kind: 'geojson'; data: FeatureCollection }
  | { kind: 'raster'; meta: RasterMeta };
