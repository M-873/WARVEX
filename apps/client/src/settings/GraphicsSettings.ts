export type GraphicsPreset = 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA';

export interface GraphicsConfig {
  preset: GraphicsPreset | 'CUSTOM';
  textureQuality: 'low' | 'medium' | 'high' | 'ultra';
  shadowQuality: 'off' | 'low' | 'medium' | 'high';
  antiAliasing: boolean;
  viewDistance: number; // camera far plane / fog reach in meters
  vegetationDensity: number; // 0.2 .. 1.0
  effectsQuality: 'low' | 'high';
  ambientOcclusion: boolean;
  renderScale: number; // 0.5 .. 1.0
  fpsLimit: number; // 0 = unlimited, 30, 40, 60
}

const STORAGE_KEY = 'zonefall_graphics_v2';

export const GRAPHICS_PRESETS: Record<GraphicsPreset, GraphicsConfig> = {
  LOW: {
    preset: 'LOW',
    textureQuality: 'low',
    shadowQuality: 'off',
    antiAliasing: false,
    viewDistance: 220,
    vegetationDensity: 0.2,
    effectsQuality: 'low',
    ambientOcclusion: false,
    renderScale: 0.6,
    fpsLimit: 60
  },
  MEDIUM: {
    preset: 'MEDIUM',
    textureQuality: 'medium',
    shadowQuality: 'low',
    antiAliasing: false,
    viewDistance: 340,
    vegetationDensity: 0.5,
    effectsQuality: 'low',
    ambientOcclusion: false,
    renderScale: 0.8,
    fpsLimit: 60
  },
  HIGH: {
    preset: 'HIGH',
    textureQuality: 'high',
    shadowQuality: 'medium',
    antiAliasing: true,
    viewDistance: 520,
    vegetationDensity: 0.85,
    effectsQuality: 'high',
    ambientOcclusion: true,
    renderScale: 1.0,
    fpsLimit: 60
  },
  ULTRA: {
    preset: 'ULTRA',
    textureQuality: 'ultra',
    shadowQuality: 'high',
    antiAliasing: true,
    viewDistance: 700,
    vegetationDensity: 1.0,
    effectsQuality: 'high',
    ambientOcclusion: true,
    renderScale: 1.0,
    fpsLimit: 60
  }
};

/**
 * Detects hardware capabilities (GPU, memory, cores, mobile) to choose an optimal preset.
 */
export function detectRecommendedPreset(): GraphicsPreset {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const memory = nav.deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency ?? 4;
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  let gpuScore = 2;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)).toLowerCase() : '';
      if (/rtx|radeon rx|apple m[1-4]|adreno 7|mali-g78|mali-g71/.test(renderer)) {
        gpuScore = 3;
      } else if (/intel|uhd|iris|hd graphics|vega|adreno [456]|mali-g[56]|swiftshader|llvmpipe/.test(renderer)) {
        gpuScore = 1;
      }
    }
  } catch {
    gpuScore = 1;
  }

  if (isMobile) return gpuScore >= 3 && memory >= 6 ? 'MEDIUM' : 'LOW';
  if (gpuScore === 1 || memory <= 4 || cores <= 4) return 'LOW';
  if (gpuScore === 3 && memory >= 8 && cores >= 6) return 'ULTRA';
  if (gpuScore >= 2 && memory >= 6) return 'HIGH';
  return 'MEDIUM';
}

export function loadGraphicsConfig(): GraphicsConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<GraphicsConfig>;
      if (parsed && typeof parsed.viewDistance === 'number') {
        return { ...GRAPHICS_PRESETS.MEDIUM, ...parsed };
      }
    }
  } catch {
    // ignore storage errors
  }
  const recommended = detectRecommendedPreset();
  return { ...GRAPHICS_PRESETS[recommended] };
}

export function saveGraphicsConfig(config: GraphicsConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}
