import { WeaponId } from '@browser-tdm/shared';
import {
  saveTouchConfig,
  shouldShowTouchControls,
  TouchConfig,
  TouchLayoutMode
} from './TouchSettings';

export interface TouchFrameState {
  forward: number;
  right: number;
  sprint: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  fire: boolean;
  toggleScope: boolean;
  toggleCrouch: boolean;
  toggleProne: boolean;
  jump: boolean;
  reload: boolean;
  switchWeapon: WeaponId | null;
  throwFrag: boolean;
  throwSmoke: boolean;
}

/**
 * Multi-touch Android/mobile HUD & input controller supporting both:
 * - 2-Finger (Thumbs) layout
 * - 4-Finger (Claw) layout
 */
export class TouchControls {
  private readonly rootEl: HTMLElement | null;
  private readonly joystickZone: HTMLElement | null;
  private readonly joystickBase: HTMLElement | null;
  private readonly joystickKnob: HTMLElement | null;

  private config: TouchConfig;
  private isPlaying = false;
  private isModalOpen = false;
  private dismissedRotatePrompt = false;
  private activeLayoutCallback?: (cfg: TouchConfig) => void;
  private scoreboardToggleCallback?: () => void;

  // Multi-touch pointer tracking by Touch.identifier
  private joystickTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyForward = 0;
  private joyRight = 0;
  private joySprint = false;

  private lookTouchId: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;
  private lookDeltaX = 0;
  private lookDeltaY = 0;

  private readonly fireTouchPositions = new Map<number, { x: number; y: number }>();
  private toggleScopeQueued = false;
  private toggleCrouchQueued = false;
  private toggleProneQueued = false;
  private jumpQueued = false;
  private reloadQueued = false;
  private switchWeaponQueued: WeaponId | null = null;
  private throwFragQueued = false;
  private throwSmokeQueued = false;

  constructor(
    private readonly canvas: HTMLElement,
    initialConfig: TouchConfig,
    callbacks?: {
      onConfigChange?: (cfg: TouchConfig) => void;
      onToggleScoreboard?: () => void;
    }
  ) {
    this.config = { ...initialConfig };
    this.activeLayoutCallback = callbacks?.onConfigChange;
    this.scoreboardToggleCallback = callbacks?.onToggleScoreboard;

    this.rootEl = document.getElementById('touch-hud');
    this.renderMarkup();

    this.joystickZone = document.getElementById('touch-joystick-zone');
    this.joystickBase = document.getElementById('touch-joystick-base');
    this.joystickKnob = document.getElementById('touch-joystick-knob');

    this.bindEvents();
    this.syncVisibility();
  }

  public isActive(): boolean {
    return shouldShowTouchControls(this.config);
  }

  public getConfig(): TouchConfig {
    return this.config;
  }

  public setConfig(next: TouchConfig): void {
    this.config = { ...next };
    this.applyVisualConfig();
    this.syncVisibility();
  }

  public setPlaying(playing: boolean): void {
    this.isPlaying = playing;
    this.syncVisibility();
  }

  public setModalOpen(open: boolean): void {
    this.isModalOpen = open;
    if (open) this.resetActiveTouches();
    this.syncVisibility();
  }

  public updateCombatStatus(status: {
    activeWeapon: WeaponId;
    isCrouching: boolean;
    isProne: boolean;
    isScoped: boolean;
  }): void {
    if (!this.rootEl) return;
    this.rootEl.querySelector('#tbtn-ump9')?.classList.toggle('active', status.activeWeapon === 'ump9');
    this.rootEl.querySelector('#tbtn-awm')?.classList.toggle('active', status.activeWeapon === 'awm');
    this.rootEl.querySelector('#tbtn-crouch')?.classList.toggle('active', status.isCrouching);
    this.rootEl.querySelector('#tbtn-prone')?.classList.toggle('active', status.isProne);
    this.rootEl.querySelector('#tbtn-scope')?.classList.toggle('active', status.isScoped);
  }

  public consumeState(): TouchFrameState {
    const state: TouchFrameState = {
      forward: this.joyForward,
      right: this.joyRight,
      sprint: this.joySprint,
      lookDeltaX: this.lookDeltaX,
      lookDeltaY: this.lookDeltaY,
      fire: this.fireTouchPositions.size > 0,
      toggleScope: this.toggleScopeQueued,
      toggleCrouch: this.toggleCrouchQueued,
      toggleProne: this.toggleProneQueued,
      jump: this.jumpQueued,
      reload: this.reloadQueued,
      switchWeapon: this.switchWeaponQueued,
      throwFrag: this.throwFragQueued,
      throwSmoke: this.throwSmokeQueued
    };

    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.toggleScopeQueued = false;
    this.toggleCrouchQueued = false;
    this.toggleProneQueued = false;
    this.jumpQueued = false;
    this.reloadQueued = false;
    this.switchWeaponQueued = null;
    this.throwFragQueued = false;
    this.throwSmokeQueued = false;

    return state;
  }

  private renderMarkup(): void {
    if (!this.rootEl) return;
    this.rootEl.innerHTML = `
      <div id="touch-top-bar">
        <button id="tbtn-layout" class="tbtn-pill" type="button"></button>
        <button id="tbtn-sb" class="tbtn-pill" type="button">SCORE</button>
        <button id="tbtn-full" class="tbtn-pill" type="button">⛶ FULL</button>
      </div>

      <div id="touch-joystick-zone">
        <div id="touch-joystick-base">
          <div id="touch-joystick-knob"></div>
        </div>
        <div id="touch-sprint-tag">SPRINT</div>
      </div>

      <button id="tbtn-fire-left" class="tbtn tbtn-fire" type="button">FIRE</button>
      <button id="tbtn-fire-main" class="tbtn tbtn-fire" type="button">FIRE</button>

      <button id="tbtn-scope" class="tbtn tbtn-action" type="button">SCOPE</button>
      <button id="tbtn-jump" class="tbtn tbtn-action" type="button">JUMP</button>
      <button id="tbtn-crouch" class="tbtn tbtn-action" type="button">CROUCH</button>
      <button id="tbtn-prone" class="tbtn tbtn-action" type="button">PRONE</button>
      <button id="tbtn-reload" class="tbtn tbtn-action" type="button">RELOAD</button>

      <div id="touch-utility-bar">
        <button id="tbtn-ump9" class="tbtn-util active" type="button">1 · UMP9</button>
        <button id="tbtn-awm" class="tbtn-util" type="button">2 · AWM</button>
        <button id="tbtn-frag" class="tbtn-util tbtn-grenade" type="button">FRAG</button>
        <button id="tbtn-smoke" class="tbtn-util tbtn-grenade" type="button">SMOKE</button>
      </div>
    `;
    this.applyVisualConfig();
  }

  private applyVisualConfig(): void {
    if (!this.rootEl) return;
    this.rootEl.dataset.layout = this.config.layout;
    this.rootEl.style.setProperty('--touch-scale', String(this.config.buttonScale));
    const layoutBtn = this.rootEl.querySelector('#tbtn-layout');
    if (layoutBtn) {
      layoutBtn.textContent = this.config.layout === '4finger' ? '4-FINGER CLAW' : '2-FINGER THUMB';
    }
  }

  private syncVisibility(): void {
    const show = this.isActive() && this.isPlaying && !this.isModalOpen;
    if (this.rootEl) {
      this.rootEl.style.display = show ? 'block' : 'none';
    }
    document.body.classList.toggle('touch-mode', this.isActive());

    const rotateEl = document.getElementById('rotate-overlay');
    if (rotateEl) {
      const isPortrait = window.innerHeight > window.innerWidth;
      rotateEl.style.display = show && isPortrait && !this.dismissedRotatePrompt ? 'flex' : 'none';
    }
  }

  public async enterLandscapeFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Ignore if browser rejects fullscreen
    }
    try {
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      await orientation?.lock?.('landscape');
    } catch {
      // Orientation lock requires fullscreen/PWA on some browsers
    }
    this.syncVisibility();
  }

  private onOrientationOrResize = (): void => {
    if (window.innerWidth > window.innerHeight) {
      this.dismissedRotatePrompt = false;
    }
    this.syncVisibility();
  };

  private bindEvents(): void {
    // Movement Joystick
    this.joystickZone?.addEventListener('touchstart', this.onJoystickStart, { passive: false });
    window.addEventListener('touchmove', this.onTouchMove, { passive: false });
    window.addEventListener('touchend', this.onTouchEnd);
    window.addEventListener('touchcancel', this.onTouchEnd);
    window.addEventListener('resize', this.onOrientationOrResize);
    window.addEventListener('orientationchange', this.onOrientationOrResize);

    document.getElementById('btn-enter-landscape')?.addEventListener('click', () => {
      void this.enterLandscapeFullscreen();
    });
    document.getElementById('btn-dismiss-rotate')?.addEventListener('click', () => {
      this.dismissedRotatePrompt = true;
      this.syncVisibility();
    });

    // Camera Swipe Look on Canvas
    this.canvas.addEventListener('touchstart', this.onCanvasTouchStart, { passive: false });

    // Fire buttons (support hold + drag-to-aim)
    for (const id of ['#tbtn-fire-main', '#tbtn-fire-left']) {
      const el = this.rootEl?.querySelector(id);
      el?.addEventListener(
        'touchstart',
        (e) => {
          const te = e as TouchEvent;
          te.preventDefault();
          te.stopPropagation();
          el.classList.add('pressed');
          for (const t of Array.from(te.changedTouches)) {
            this.fireTouchPositions.set(t.identifier, { x: t.clientX, y: t.clientY });
          }
        },
        { passive: false }
      );
    }

    // Tap action buttons
    const bindTap = (selector: string, handler: () => void) => {
      const el = this.rootEl?.querySelector(selector);
      el?.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.classList.add('pressed');
          handler();
        },
        { passive: false }
      );
      el?.addEventListener('touchend', () => el.classList.remove('pressed'));
      el?.addEventListener('touchcancel', () => el.classList.remove('pressed'));
      // Also support mouse click on tablet/hybrid or desktop preview
      el?.addEventListener('click', (e) => {
        if ((e as PointerEvent).pointerType === 'touch') return;
        e.stopPropagation();
      });
    };

    bindTap('#tbtn-scope', () => {
      this.toggleScopeQueued = true;
    });
    bindTap('#tbtn-jump', () => {
      this.jumpQueued = true;
    });
    bindTap('#tbtn-crouch', () => {
      this.toggleCrouchQueued = true;
    });
    bindTap('#tbtn-prone', () => {
      this.toggleProneQueued = true;
    });
    bindTap('#tbtn-reload', () => {
      this.reloadQueued = true;
    });
    bindTap('#tbtn-ump9', () => {
      this.switchWeaponQueued = 'ump9';
    });
    bindTap('#tbtn-awm', () => {
      this.switchWeaponQueued = 'awm';
    });
    bindTap('#tbtn-frag', () => {
      this.throwFragQueued = true;
    });
    bindTap('#tbtn-smoke', () => {
      this.throwSmokeQueued = true;
    });
    bindTap('#tbtn-sb', () => {
      this.scoreboardToggleCallback?.();
    });
    bindTap('#tbtn-full', () => {
      void this.enterLandscapeFullscreen();
    });
    bindTap('#tbtn-layout', () => {
      const nextLayout: TouchLayoutMode =
        this.config.layout === '2finger' ? '4finger' : '2finger';
      this.config = { ...this.config, layout: nextLayout };
      saveTouchConfig(this.config);
      this.applyVisualConfig();
      this.activeLayoutCallback?.(this.config);
    });
  }

  private onJoystickStart = (e: TouchEvent): void => {
    if (!this.isPlaying || this.isModalOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (this.joystickTouchId !== null) return;
    const touch = e.changedTouches[0];
    if (!touch || !this.joystickZone) return;

    this.joystickTouchId = touch.identifier;
    const rect = this.joystickZone.getBoundingClientRect();
    // Anchor base where thumb landed, clamped safely inside zone
    const pad = 42;
    this.joyOriginX = Math.max(rect.left + pad, Math.min(rect.right - pad, touch.clientX));
    this.joyOriginY = Math.max(rect.top + pad, Math.min(rect.bottom - pad, touch.clientY));

    if (this.joystickBase) {
      this.joystickBase.style.left = `${this.joyOriginX - rect.left}px`;
      this.joystickBase.style.top = `${this.joyOriginY - rect.top}px`;
      this.joystickBase.classList.add('active');
    }
    this.updateJoystickVector(touch.clientX, touch.clientY);
  };

  private onCanvasTouchStart = (e: TouchEvent): void => {
    if (!this.isActive() || !this.isPlaying || this.isModalOpen) return;
    e.preventDefault();
    if (this.lookTouchId !== null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    this.lookTouchId = touch.identifier;
    this.lastLookX = touch.clientX;
    this.lastLookY = touch.clientY;
  };

  private onTouchMove = (e: TouchEvent): void => {
    if (!this.isPlaying || this.isModalOpen) return;
    const sens = this.config.sensitivity * 1.45;

    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === this.joystickTouchId) {
        e.preventDefault();
        this.updateJoystickVector(touch.clientX, touch.clientY);
      } else if (touch.identifier === this.lookTouchId) {
        e.preventDefault();
        this.lookDeltaX += (touch.clientX - this.lastLookX) * sens;
        this.lookDeltaY += (touch.clientY - this.lastLookY) * sens;
        this.lastLookX = touch.clientX;
        this.lastLookY = touch.clientY;
      } else if (this.fireTouchPositions.has(touch.identifier)) {
        e.preventDefault();
        const prev = this.fireTouchPositions.get(touch.identifier)!;
        this.lookDeltaX += (touch.clientX - prev.x) * sens * 0.85;
        this.lookDeltaY += (touch.clientY - prev.y) * sens * 0.85;
        prev.x = touch.clientX;
        prev.y = touch.clientY;
      }
    }
  };

  private onTouchEnd = (e: TouchEvent): void => {
    for (const touch of Array.from(e.changedTouches)) {
      if (touch.identifier === this.joystickTouchId) {
        this.joystickTouchId = null;
        this.joyForward = 0;
        this.joyRight = 0;
        this.joySprint = false;
        this.joystickBase?.classList.remove('active');
        this.joystickZone?.classList.remove('sprinting');
        if (this.joystickKnob) {
          this.joystickKnob.style.transform = 'translate(-50%, -50%)';
        }
      }
      if (touch.identifier === this.lookTouchId) {
        this.lookTouchId = null;
      }
      if (this.fireTouchPositions.has(touch.identifier)) {
        this.fireTouchPositions.delete(touch.identifier);
        if (this.fireTouchPositions.size === 0) {
          this.rootEl?.querySelector('#tbtn-fire-main')?.classList.remove('pressed');
          this.rootEl?.querySelector('#tbtn-fire-left')?.classList.remove('pressed');
        }
      }
    }
  };

  private updateJoystickVector(clientX: number, clientY: number): void {
    const maxRadius = 52;
    let dx = clientX - this.joyOriginX;
    let dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);

    if (dist > maxRadius) {
      dx = (dx / dist) * maxRadius;
      dy = (dy / dist) * maxRadius;
    }

    if (this.joystickKnob) {
      this.joystickKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    }

    const normX = dx / maxRadius;
    const normY = -dy / maxRadius; // up = positive forward
    const mag = Math.hypot(normX, normY);
    const deadzone = 0.14;

    if (mag < deadzone) {
      this.joyRight = 0;
      this.joyForward = 0;
      this.joySprint = false;
    } else {
      this.joyRight = normX;
      this.joyForward = normY;
      this.joySprint = normY > 0.78 && mag > 0.8;
    }

    this.joystickZone?.classList.toggle('sprinting', this.joySprint);
  }

  private resetActiveTouches(): void {
    this.joystickTouchId = null;
    this.lookTouchId = null;
    this.fireTouchPositions.clear();
    this.joyForward = 0;
    this.joyRight = 0;
    this.joySprint = false;
    this.joystickBase?.classList.remove('active');
    this.joystickZone?.classList.remove('sprinting');
    this.rootEl?.querySelectorAll('.pressed').forEach((el) => el.classList.remove('pressed'));
  }

  public dispose(): void {
    window.removeEventListener('touchmove', this.onTouchMove);
    window.removeEventListener('touchend', this.onTouchEnd);
    window.removeEventListener('touchcancel', this.onTouchEnd);
    window.removeEventListener('resize', this.onOrientationOrResize);
    window.removeEventListener('orientationchange', this.onOrientationOrResize);
    this.canvas.removeEventListener('touchstart', this.onCanvasTouchStart);
    this.joystickZone?.removeEventListener('touchstart', this.onJoystickStart);
  }
}
