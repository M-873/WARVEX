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
    private readonly onChange: (next: GraphicsConfig) => void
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

  public toggle(): void {
    this.isOpen = !this.isOpen;
    if (this.modalEl) {
      this.modalEl.style.display = this.isOpen ? 'flex' : 'none';
    }
    if (this.isOpen && document.pointerLockElement) {
      document.exitPointerLock?.();
    }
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

  private render(): void {
    if (!this.modalEl) return;

    const presets: GraphicsPreset[] = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'];
    this.modalEl.innerHTML = `
      <div class="settings-card" id="settings-card">
        <div class="settings-header">
          <span>GRAPHICS SETTINGS (${this.config.preset})</span>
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

          <label>Water Reflection & Bloom
            <select id="sel-effects">
              <option value="low" ${this.config.effectsQuality === 'low' ? 'selected' : ''}>Low (Fast)</option>
              <option value="high" ${this.config.effectsQuality === 'high' ? 'selected' : ''}>High (Realistic)</option>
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
  }
}
