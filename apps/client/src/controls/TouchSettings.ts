export type TouchLayoutMode = '2finger' | '4finger';
export type TouchEnableMode = 'auto' | 'on' | 'off';

export interface TouchConfig {
  enableMode: TouchEnableMode;
  layout: TouchLayoutMode;
  sensitivity: number; // 0.5 .. 2.5
  buttonScale: number; // 0.75 .. 1.35
}

const TOUCH_STORAGE_KEY = 'zonefall_touch_v1';

export const DEFAULT_TOUCH_CONFIG: TouchConfig = {
  enableMode: 'auto',
  layout: '2finger',
  sensitivity: 1.15,
  buttonScale: 1.0
};

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

export function shouldShowTouchControls(cfg: TouchConfig): boolean {
  if (cfg.enableMode === 'on') return true;
  if (cfg.enableMode === 'off') return false;
  return isTouchDevice();
}

export function loadTouchConfig(): TouchConfig {
  try {
    const raw = localStorage.getItem(TOUCH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TouchConfig>;
      if (parsed && (parsed.layout === '2finger' || parsed.layout === '4finger')) {
        return { ...DEFAULT_TOUCH_CONFIG, ...parsed };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_TOUCH_CONFIG };
}

export function saveTouchConfig(cfg: TouchConfig): void {
  try {
    localStorage.setItem(TOUCH_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}
