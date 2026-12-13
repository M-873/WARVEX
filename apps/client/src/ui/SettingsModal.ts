import {
  DEFAULT_TOUCH_CONFIG,
  saveTouchConfig,
  TouchConfig,
  TouchEnableMode,
  TouchLayoutMode
} from '../controls/TouchSettings';
import {
  detectRecommendedPreset,
  GRAPHICS_PRESETS,
  GraphicsConfig,
  GraphicsPreset,
  saveGraphicsConfig
} from '../settings/GraphicsSettings';

export class SettingsModal {
  private readonly modalEl: HTMLElement | null;
  private readonly toggleBtn: HTMLElement | null;
  private isOpen = false;

  constructor(
    private config: GraphicsConfig,
    private readonly onChange: (next: GraphicsConfig) => void,
    private touchConfig: TouchConfig = { ...DEFAULT_TOUCH_CONFIG },
    private readonly onTouchChange?: (next: TouchConfig) => void,
    private readonly onOpenChange?: (open: boolean) => void
  ) {
    this.modalEl = document.getElementById('settings-modal');
    this.toggleBtn = document.getElementById('btn-settings');

    this.toggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === 'KeyO' && !e.repeat) {
        this.toggle();
      }
    });

    this.render();
  }

  public setTouchConfig(next: TouchConfig): void {
    this.touchConfig = { ...next };
    this.render();
  }

  public toggle(): void {
    this.isOpen = !this.isOpen;
    if (this.modalEl) {
      this.modalEl.style.display = this.isOpen ? 'flex' : 'none';
    }
    if (this.isOpen && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.onOpenChange?.(this.isOpen);
  }

  private applyPreset(preset: GraphicsPreset): void {
    this.config = { ...GRAPHICS_PRESETS[preset] };
    saveGraphicsConfig(this.config);
    this.onChange(this.config);
    this.render();
  }

  private updateField<K extends keyof GraphicsConfig>(key: K, value: GraphicsConfig[K]): void {
    this.config = { ...this.config, preset: 'CUSTOM', [key]: value };
    saveGraphicsConfig(this.config);
    this.onChange(this.config);
    this.render();
  }

  private updateTouchField<K extends keyof TouchConfig>(key: K, value: TouchConfig[K]): void {
    this.touchConfig = { ...this.touchConfig, [key]: value };
    saveTouchConfig(this.touchConfig);
    this.onTouchChange?.(this.touchConfig);
    this.render();
  }

  private render(): void {
    if (!this.modalEl) return;

    const presets: GraphicsPreset[] = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'];
    this.modalEl.innerHTML = `
      <div class="settings-card" id="settings-card">
        <div class="settings-header">
          <span>SETTINGS — GRAPHICS (${this.config.preset})</span>
          <button id="btn-close-settings" class="btn-small">✕</button>
        </div>

        <div class="preset-row">
          ${presets
            .map(
              (p) =>
                `<button class="btn-preset ${this.config.preset === p ? 'active' : ''}" data-preset="${p}">${p}</button>`
            )
            .join('')}
          <button class="btn-preset" id="btn-auto-detect">AUTO</button>
        </div>

        <div class="settings-grid">
          <label>Shadow Quality
            <select id="sel-shadow">
              <option value="off" ${this.config.shadowQuality === 'off' ? 'selected' : ''}>Off</option>
              <option value="low" ${this.config.shadowQuality === 'low' ? 'selected' : ''}>Low</option>
              <option value="medium" ${this.config.shadowQuality === 'medium' ? 'selected' : ''}>Medium</option>
              <option value="high" ${this.config.shadowQuality === 'high' ? 'selected' : ''}>High</option>
            </select>
          </label>

          <label>View Distance
            <select id="sel-view">
              <option value="220" ${this.config.viewDistance <= 240 ? 'selected' : ''}>Near (220m)</option>
              <option value="340" ${this.config.viewDistance > 240 && this.config.viewDistance <= 380 ? 'selected' : ''}>Medium (340m)</option>
              <option value="520" ${this.config.viewDistance === 520 ? 'selected' : ''}>Far (520m)</option>
              <option value="700" ${this.config.viewDistance === 700 ? 'selected' : ''}>Ultra (700m)</option>
            </select>
          </label>

          <label>Vegetation Density
            <select id="sel-veg">
              <option value="0.2" ${this.config.vegetationDensity <= 0.3 ? 'selected' : ''}>Low (20%)</option>
              <option value="0.5" ${this.config.vegetationDensity > 0.3 && this.config.vegetationDensity <= 0.6 ? 'selected' : ''}>Medium (50%)</option>
              <option value="0.85" ${this.config.vegetationDensity === 0.85 ? 'selected' : ''}>High (85%)</option>
              <option value="1" ${this.config.vegetationDensity === 1 ? 'selected' : ''}>Ultra (100%)</option>
            </select>
          </label>

          <label>Render Scale
            <select id="sel-scale">
              <option value="0.6" ${this.config.renderScale <= 0.65 ? 'selected' : ''}>60% (Fast)</option>
              <option value="0.8" ${this.config.renderScale > 0.65 && this.config.renderScale <= 0.85 ? 'selected' : ''}>80%</option>
              <option value="1" ${this.config.renderScale === 1 ? 'selected' : ''}>100%</option>
            </select>
          </label>

          <label>FPS Limit
            <select id="sel-fps">
              <option value="30" ${this.config.fpsLimit === 30 ? 'selected' : ''}>30 FPS</option>
              <option value="40" ${this.config.fpsLimit === 40 ? 'selected' : ''}>40 FPS</option>
              <option value="60" ${this.config.fpsLimit === 60 ? 'selected' : ''}>60 FPS</option>
              <option value="0" ${this.config.fpsLimit === 0 ? 'selected' : ''}>Unlimited</option>
            </select>
          </label>

          <label>Water Reflection &amp; Bloom
            <select id="sel-effects">
              <option value="low" ${this.config.effectsQuality === 'low' ? 'selected' : ''}>Low (Fast)</option>
              <option value="high" ${this.config.effectsQuality === 'high' ? 'selected' : ''}>High (Realistic)</option>
            </select>
          </label>
        </div>

        <div class="settings-divider">MOBILE TOUCH CONTROLS</div>

        <div class="settings-grid">
          <label>Touch HUD
            <select id="sel-touch-enable">
              <option value="auto" ${this.touchConfig.enableMode === 'auto' ? 'selected' : ''}>Auto (Mobile)</option>
              <option value="on" ${this.touchConfig.enableMode === 'on' ? 'selected' : ''}>Always On</option>
              <option value="off" ${this.touchConfig.enableMode === 'off' ? 'selected' : ''}>Off (PC Only)</option>
            </select>
          </label>

          <label>Control Layout
            <select id="sel-touch-layout">
              <option value="2finger" ${this.touchConfig.layout === '2finger' ? 'selected' : ''}>2-Finger (Thumbs)</option>
              <option value="4finger" ${this.touchConfig.layout === '4finger' ? 'selected' : ''}>4-Finger (Claw)</option>
            </select>
          </label>

          <label>Touch Sensitivity
            <select id="sel-touch-sens">
              <option value="0.7" ${this.touchConfig.sensitivity === 0.7 ? 'selected' : ''}>Low (0.7x)</option>
              <option value="1.15" ${this.touchConfig.sensitivity === 1.15 ? 'selected' : ''}>Medium (1.15x)</option>
              <option value="1.6" ${this.touchConfig.sensitivity === 1.6 ? 'selected' : ''}>High (1.6x)</option>
              <option value="2.2" ${this.touchConfig.sensitivity === 2.2 ? 'selected' : ''}>Ultra (2.2x)</option>
            </select>
          </label>

          <label>Button Size
            <select id="sel-touch-scale">
              <option value="0.85" ${this.touchConfig.buttonScale === 0.85 ? 'selected' : ''}>Compact (85%)</option>
              <option value="1" ${this.touchConfig.buttonScale === 1 ? 'selected' : ''}>Default (100%)</option>
              <option value="1.2" ${this.touchConfig.buttonScale === 1.2 ? 'selected' : ''}>Large (120%)</option>
            </select>
          </label>
        </div>
      </div>
    `;

    this.modalEl.querySelector('#settings-card')?.addEventListener('click', (e) => e.stopPropagation());
    this.modalEl.querySelector('#btn-close-settings')?.addEventListener('click', () => this.toggle());
    this.modalEl.querySelector('#btn-auto-detect')?.addEventListener('click', () => {
      this.applyPreset(detectRecommendedPreset());
    });

    this.modalEl.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset as GraphicsPreset;
        this.applyPreset(p);
      });
    });

    this.modalEl.querySelector<HTMLSelectElement>('#sel-shadow')?.addEventListener('change', (e) => {
      this.updateField('shadowQuality', (e.target as HTMLSelectElement).value as GraphicsConfig['shadowQuality']);
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-view')?.addEventListener('change', (e) => {
      this.updateField('viewDistance', Number((e.target as HTMLSelectElement).value));
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-veg')?.addEventListener('change', (e) => {
      this.updateField('vegetationDensity', Number((e.target as HTMLSelectElement).value));
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-scale')?.addEventListener('change', (e) => {
      this.updateField('renderScale', Number((e.target as HTMLSelectElement).value));
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-fps')?.addEventListener('change', (e) => {
      this.updateField('fpsLimit', Number((e.target as HTMLSelectElement).value));
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-effects')?.addEventListener('change', (e) => {
      this.updateField('effectsQuality', (e.target as HTMLSelectElement).value as GraphicsConfig['effectsQuality']);
    });

    this.modalEl.querySelector<HTMLSelectElement>('#sel-touch-enable')?.addEventListener('change', (e) => {
      this.updateTouchField('enableMode', (e.target as HTMLSelectElement).value as TouchEnableMode);
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-touch-layout')?.addEventListener('change', (e) => {
      this.updateTouchField('layout', (e.target as HTMLSelectElement).value as TouchLayoutMode);
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-touch-sens')?.addEventListener('change', (e) => {
      this.updateTouchField('sensitivity', Number((e.target as HTMLSelectElement).value));
    });
    this.modalEl.querySelector<HTMLSelectElement>('#sel-touch-scale')?.addEventListener('change', (e) => {
      this.updateTouchField('buttonScale', Number((e.target as HTMLSelectElement).value));
    });
  }
}
