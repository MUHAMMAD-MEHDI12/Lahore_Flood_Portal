import type { DataStatus } from './types';

export interface ModelRun {
  status: DataStatus;
  title: string;
  source: string;
  data_date: string;
  model: {
    software: string;
    method: string;
    solver: string;
    computation_interval_s: number;
    mesh_cells: number;
    nominal_cell_size_m: number;
    terrain: string;
    mesh_area_km2: number;
    project_boundary_area_km2: number;
    manning_n: number;
    manning_note: string;
    infiltration: string;
    drainage: string;
    boundary_conditions: string;
    run_time_min: number;
    volume_accounting_error_pct: number;
  };
  rainfall: { scenario: string; intensity_mm_per_hr: number; duration_hr: number; total_mm: number };
  depth: {
    max_m: number;
    max_ft: number;
    mean_wet_ft: number;
    note: string;
    max_m_note?: string;
    model_cell_max_m?: number;
    model_cell_max_ft?: number;
  };
  caveats: string[];
}

export interface DepthArea {
  status: DataStatus;
  title: string;
  source: string;
  data_date: string;
  units: string;
  reference_area_km2: number;
  reference_area_note: string;
  method: string;
  max_depth: { m: number; ft: number };
  thresholds: { ft: number; m: number; cells: number; area_km2: number; pct_of_model_area: number }[];
  notes: string[];
  max_depth_note?: string;
  per_cell?: {
    title: string;
    source: string;
    method: string;
    max_depth: { m: number; ft: number };
    thresholds: { ft: number; m: number; cells: number; area_km2: number; pct_of_model_area: number }[];
  };
}

export interface Terrain {
  status: DataStatus;
  title: string;
  source: string;
  data_date: string;
  dataset: Record<string, string | number>;
  validation: { test: string; result: string; verdict: 'pass' | 'fail' }[];
  correction: {
    formula: string;
    sigma_px: number;
    sigma_km: number;
    kind: string;
    assumption: string;
    before_after: { metric: string; before: number; after: number; target: number | string }[];
  };
  conditioning: Record<string, string | number | boolean>;
  coverage: { valid_terrain_km2: number; boundary_km2: number; coverage_pct: number };
}

export interface Runoff {
  status: DataStatus;
  title: string;
  source: string;
  data_date: string;
  soil: {
    source: string;
    sand_pct: { p10: number; p50: number; p90: number };
    clay_pct: { p10: number; p50: number; p90: number };
    silt_pct_derived: number;
    texture: string;
    hsg: string;
    hsg_coverage_pct: number;
    hsg_meaning: string;
    note: string;
  };
  land_cover: {
    source: string;
    reference_area_km2: number;
    classes: { code: number; name: string; pct: number; area_km2: number; manning_n: number; cn_c: number }[];
    area_weighted_manning_n: number;
    note: string;
  };
  curve_number: {
    method: string;
    mean_district: number;
    mean_urban: number;
    distribution: { cn: number; pct_area: number }[];
  };
  runoff: {
    formula: string;
    note: string;
    district: { rain_mm: number; runoff_mm: number; runoff_pct: number }[];
    urban: { rain_mm: number; runoff_mm: number; runoff_pct: number; volume_Mm3: number }[];
    urban_wet_soil: { rain_mm: number; runoff_mm: number; runoff_pct: number; volume_Mm3: number }[];
    soil_group_sensitivity_30mm: { hsg: string; cn_builtup: number; runoff_mm: number; runoff_pct: number }[];
    caveats: string[];
  };
}

export interface HistoricalFloods {
  status: DataStatus;
  title: string;
  source: string;
  note: string;
  events: {
    id: string;
    name: string;
    date: string;
    type: string;
    peak_discharge_cusecs: number;
    gauge: string;
    figures: { label: string; value: string; source: string; url?: string }[];
    affected_localities: string[];
    localities_source?: { label: string; url: string };
    cause: string;
    extent_mapped_here: boolean;
    extent_note: string;
  }[];
  missing: string[];
}

export interface RainfallSeries {
  status: DataStatus;
  warning?: string;
  title: string;
  station: string;
  source: string;
  date: string;
  units: string;
  hours: string[];
  rainfall_mm: number[];
}

export interface DischargeSeries {
  status: DataStatus;
  warning?: string;
  title: string;
  source: string;
  units: string;
  thresholds_note: string;
  thresholds: { label: string; min_cusecs: number; colour: string; verified: boolean; source?: string }[];
  days: string[];
  discharge_cusecs: number[];
}

export interface ImpactTable {
  status: DataStatus;
  warning?: string;
  title: string;
  source: string;
  note: string;
  categories: { key: string; label: string; unit: string; value: number | null }[];
  by_depth_class: { depth_class: string; population: number | null; buildings: number | null; roads_km: number | null }[];
}

export interface Helplines {
  status: DataStatus;
  warning?: string;
  title: string;
  note: string;
  entries: { service: string; number: string; verified: boolean }[];
}

export interface ScenarioDef {
  id: string;
  name: string;
  rain_mm: number;
  duration_h: number;
  soil: 'normal' | 'wet';
  depth_layer: string | null;
  model_status?: string;
  /** true for scenarios a visitor created in their own browser */
  user?: boolean;
}

export interface ScenariosFile {
  status: DataStatus;
  title: string;
  source: string;
  data_date: string;
  method_note: string;
  areas: Record<'urban' | 'district', { label: string; area_km2: number; source: string }>;
  presets: ScenarioDef[];
  how_to_add_depth: string;
}
