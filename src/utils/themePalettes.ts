import { BackgroundPreset, ThemeMode, ThemePalette } from '../types/models';

export interface PaletteNeighborColors {
  /** Deep jewel tone for Nebula Blooms */
  jewel: string;
  /** Warm sunlit accent for Silk Horizon Dunes */
  warm: string;
  /** Cool crystalline accent for Prism Light Curtains */
  cool: string;
  /** Specular glint tone for Celestial Orbit & Bokeh Dust */
  spark: string;
}

export interface PaletteDefinition {
  id: ThemePalette;
  indexLabel: string;
  name: string;
  tagline: string;
  /** 6-stop color ramp ordered darkest -> silk lightest */
  stops: readonly [string, string, string, string, string, string];
  /** Dark mode main anchor color (stop 2) */
  darkMain: string;
  /** Light mode main anchor color (stop 5) */
  lightMain: string;
  /** Primary UI accent stop (stop 4) */
  accentHex: string;
  /** Palette-adjacent contrasting colors so the 4 dynamic backgrounds never look identical */
  neighbors: PaletteNeighborColors;
}

export const THEME_PALETTE_DEFINITIONS: ReadonlyArray<PaletteDefinition> = [
  {
    id: 'smoky_lavender',
    indexLabel: '01',
    name: 'Smoky Lavender',
    tagline: 'Elegant · Creative · Modern',
    stops: ['#17151C', '#292531', '#45404F', '#716879', '#AAA2B3', '#E2DDE7'],
    darkMain: '#292531',
    lightMain: '#AAA2B3',
    accentHex: '#716879',
    neighbors: {
      jewel: '#7E5CA8',
      warm: '#C88FA6',
      cool: '#586BA4',
      spark: '#ECE3F5',
    },
  },
  {
    id: 'warm_mocha',
    indexLabel: '02',
    name: 'Warm Mocha',
    tagline: 'Warm · Luxury · Timeless',
    stops: ['#211B1A', '#382A28', '#60433D', '#916B60', '#C1A094', '#E8D8CE'],
    darkMain: '#382A28',
    lightMain: '#C1A094',
    accentHex: '#916B60',
    neighbors: {
      jewel: '#8C4B3B',
      warm: '#D1905A',
      cool: '#9B747E',
      spark: '#F6E6D7',
    },
  },
  {
    id: 'forest_olive',
    indexLabel: '03',
    name: 'Forest & Olive',
    tagline: 'Natural · Organic · Refined',
    stops: ['#17251F', '#344B3A', '#65745A', '#A6A078', '#D6C99A', '#F1EBDD'],
    darkMain: '#344B3A',
    lightMain: '#D6C99A',
    accentHex: '#A6A078',
    neighbors: {
      jewel: '#276B53',
      warm: '#C9BA6E',
      cool: '#3B8780',
      spark: '#E8F0DB',
    },
  },
  {
    id: 'midnight_slate',
    indexLabel: '04',
    name: 'Midnight Slate',
    tagline: 'Professional · Technical · Premium',
    stops: ['#111522', '#1E263B', '#303D59', '#536684', '#98A9C4', '#DCE3EF'],
    darkMain: '#1E263B',
    lightMain: '#98A9C4',
    accentHex: '#536684',
    neighbors: {
      jewel: '#2C4F8C',
      warm: '#7B7AC2',
      cool: '#4896BD',
      spark: '#E3EEFA',
    },
  },
  {
    id: 'burgundy_rose',
    indexLabel: '05',
    name: 'Burgundy Rose',
    tagline: 'Bold · Romantic · Fashion-Forward',
    stops: ['#1D1015', '#421B29', '#702B40', '#A64C61', '#D28B96', '#F1DDE0'],
    darkMain: '#421B29',
    lightMain: '#D28B96',
    accentHex: '#A64C61',
    neighbors: {
      jewel: '#942144',
      warm: '#DE787F',
      cool: '#6B3466',
      spark: '#FBE4E7',
    },
  },
];

export const DEFAULT_THEME_PALETTE: ThemePalette = 'smoky_lavender';
export const DEFAULT_BACKGROUND_PRESET: BackgroundPreset = 'nebula_blooms';

export interface BackgroundDesignDefinition {
  id: BackgroundPreset;
  label: string;
  desc: string;
}

export const BACKGROUND_DESIGNS: ReadonlyArray<BackgroundDesignDefinition> = [
  {
    id: 'nebula_blooms',
    label: 'Liquid Nebula Blooms',
    desc: 'Deep jewel organic drifting clouds',
  },
  {
    id: 'silk_dunes',
    label: 'Silk Horizon Dunes',
    desc: 'Warm sunlit sculpted horizon waves',
  },
  {
    id: 'prism_curtains',
    label: 'Prism Light Curtains',
    desc: 'Cool crystalline angular light beams',
  },
  {
    id: 'celestial_orbit',
    label: 'Celestial Orbit & Bokeh',
    desc: 'Minimalist orbit rings & specular dust',
  },
];

export function getPaletteDefinition(id?: ThemePalette | string | null): PaletteDefinition {
  const found = THEME_PALETTE_DEFINITIONS.find((p) => p.id === id);
  return found ?? THEME_PALETTE_DEFINITIONS[0];
}

export function sanitizeThemeMode(
  raw: unknown,
  fallback: ThemeMode = 'dark'
): ThemeMode {
  if (raw === 'light') return 'light';
  if (raw === 'dark' || raw === 'grey') return 'dark';
  return fallback === 'light' ? 'light' : 'dark';
}

export function sanitizeThemePalette(
  raw: unknown,
  fallback: ThemePalette = DEFAULT_THEME_PALETTE
): ThemePalette {
  if (
    raw === 'smoky_lavender' ||
    raw === 'warm_mocha' ||
    raw === 'forest_olive' ||
    raw === 'midnight_slate' ||
    raw === 'burgundy_rose'
  ) {
    return raw;
  }
  return fallback;
}

const LEGACY_BG_MAP: Record<string, BackgroundPreset> = {
  aura_drift: 'nebula_blooms',
  mesh: 'nebula_blooms',
  horizon_tide: 'silk_dunes',
  aurora_waves: 'silk_dunes',
  aurora: 'silk_dunes',
  sunset: 'silk_dunes',
  prism_caustics: 'prism_curtains',
  ember: 'prism_curtains',
  ocean: 'prism_curtains',
  orbital_halos: 'celestial_orbit',
  orchid: 'celestial_orbit',
};

export function sanitizeBackgroundPreset(
  raw: unknown,
  fallback: BackgroundPreset = DEFAULT_BACKGROUND_PRESET
): BackgroundPreset {
  if (
    raw === 'nebula_blooms' ||
    raw === 'silk_dunes' ||
    raw === 'prism_curtains' ||
    raw === 'celestial_orbit'
  ) {
    return raw;
  }
  if (typeof raw === 'string' && raw in LEGACY_BG_MAP) {
    return LEGACY_BG_MAP[raw];
  }
  return fallback;
}

/**
 * Generates distinct, palette-harmonized preview swatches for each of the 4 dynamic background designs
 * using that design's signature neighboring color character (Jewel vs Warm vs Cool vs Specular).
 */
export function buildBackgroundDesignPreview(
  designId: BackgroundPreset,
  palette: PaletteDefinition,
  mode: ThemeMode
): string {
  const [s1, s2, s3, s4, s5, s6] = palette.stops;
  const { jewel, warm, cool, spark } = palette.neighbors;
  const base = mode === 'light' ? s5 : s2;
  const deep = mode === 'light' ? s3 : s1;

  switch (designId) {
    case 'silk_dunes':
      return mode === 'light'
        ? `linear-gradient(180deg, ${s6} 0%, ${warm} 52%, ${s5} 100%)`
        : `linear-gradient(180deg, ${base} 0%, ${warm} 58%, ${s3} 100%)`;
    case 'prism_curtains':
      return mode === 'light'
        ? `linear-gradient(130deg, ${s6} 0%, ${cool} 55%, ${s4} 100%)`
        : `linear-gradient(130deg, ${deep} 0%, ${cool} 55%, ${s4} 100%)`;
    case 'celestial_orbit':
      return mode === 'light'
        ? `radial-gradient(circle at 50% 50%, ${spark} 0%, transparent 24%, ${s5} 48%, ${s3} 100%)`
        : `radial-gradient(circle at 50% 50%, ${spark} 0%, transparent 20%, ${deep} 46%, ${s2} 100%)`;
    case 'nebula_blooms':
    default:
      return mode === 'light'
        ? `radial-gradient(ellipse at 25% 28%, ${jewel} 0%, transparent 62%), radial-gradient(ellipse at 76% 74%, ${s6} 0%, ${base} 90%)`
        : `radial-gradient(ellipse at 25% 28%, ${jewel} 0%, transparent 62%), radial-gradient(ellipse at 76% 74%, ${s4} 0%, ${deep} 90%)`;
  }
}
