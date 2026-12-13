import { WeaponId } from '@browser-tdm/shared';
import { TouchControls } from './TouchControls';

export interface InputState {
  forward: number;
  right: number;
  sprint: boolean;
  crouch: boolean;
  prone: boolean;
  jump: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
  fire: boolean;
  toggleScope: boolean;
  reload: boolean;
  switchWeapon: WeaponId | null;
  throwFrag: boolean;
  throwSmoke: boolean;
}

/**
 * Handles keyboard, mouse pointer-lock, and combat input.
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private crouchToggled = false;
  private proneToggled = false;
  private jumpQueued = false;
  private isPointerLocked = false;
  private isFiring = false;
  private toggleScopeQueued = false;
  private reloadQueued = false;
  private switchWeaponQueued: WeaponId | null = null;
  private throwFragQueued = false;
  private throwSmokeQueued = false;
  private touchControls: TouchControls | null = null;

  constructor(private readonly domElement: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('contextmenu', this.onContextMenu);
    this.domElement.addEventListener('click', this.requestPointerLock);
  }

  public attachTouchControls(touch: TouchControls): void {
    this.touchControls = touch;
  }

  private requestPointerLock = (): void => {
    if (this.touchControls?.isActive()) return;
    if (!this.isPointerLocked && document.pointerLockElement !== this.domElement) {
      this.domElement.requestPointerLock?.();
    }
  };

  private onPointerLockChange = (): void => {
    this.isPointerLocked = document.pointerLockElement === this.domElement;
    if (!this.isPointerLocked) {
      this.isFiring = false;
    }
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.isPointerLocked) e.preventDefault();
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!this.isPointerLocked) return;
    if (e.button === 0) this.isFiring = true;
    if (e.button === 2) this.toggleScopeQueued = true;
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) this.isFiring = false;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) {
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'KeyC' && !e.repeat) {
      this.crouchToggled = !this.crouchToggled;
      if (this.crouchToggled) this.proneToggled = false;
    }
    if (e.code === 'KeyZ' && !e.repeat) {
      this.proneToggled = !this.proneToggled;
      if (this.proneToggled) this.crouchToggled = false;
    }
    if (e.code === 'Space' && !e.repeat) {
      this.proneToggled = false;
      this.jumpQueued = true;
    }
    if (e.code === 'KeyR' && !e.repeat) this.reloadQueued = true;
    if (e.code === 'Digit1' && !e.repeat) this.switchWeaponQueued = 'ump9';
    if (e.code === 'Digit2' && !e.repeat) this.switchWeaponQueued = 'awm';
    if (e.code === 'KeyG' && !e.repeat) this.throwFragQueued = true;
    if (e.code === 'KeyT' && !e.repeat) this.throwSmokeQueued = true;
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (!this.isPointerLocked) return;
    this.lookDeltaX += e.movementX;
    this.lookDeltaY += e.movementY;
  };

  public consumeState(): InputState {
    const kbForward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const kbRight = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const kbSprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const touch = this.touchControls?.consumeState();
    if (touch) {
      if (touch.toggleCrouch) {
        this.crouchToggled = !this.crouchToggled;
        if (this.crouchToggled) this.proneToggled = false;
      }
      if (touch.toggleProne) {
        this.proneToggled = !this.proneToggled;
        if (this.proneToggled) this.crouchToggled = false;
      }
      if (touch.jump) {
        this.proneToggled = false;
      }
    }

    const forward = touch && Math.abs(touch.forward) > 0.01 ? touch.forward : kbForward;
    const right = touch && Math.abs(touch.right) > 0.01 ? touch.right : kbRight;
    const sprint = kbSprint || Boolean(touch?.sprint);

    const state: InputState = {
      forward,
      right,
      sprint,
      crouch: this.crouchToggled,
      prone: this.proneToggled,
      jump: this.jumpQueued || Boolean(touch?.jump),
      lookDeltaX: this.lookDeltaX + (touch?.lookDeltaX ?? 0),
      lookDeltaY: this.lookDeltaY + (touch?.lookDeltaY ?? 0),
      fire: this.isFiring || Boolean(touch?.fire),
      toggleScope: this.toggleScopeQueued || Boolean(touch?.toggleScope),
      reload: this.reloadQueued || Boolean(touch?.reload),
      switchWeapon: this.switchWeaponQueued ?? touch?.switchWeapon ?? null,
      throwFrag: this.throwFragQueued || Boolean(touch?.throwFrag),
      throwSmoke: this.throwSmokeQueued || Boolean(touch?.throwSmoke)
    };

    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.jumpQueued = false;
    this.toggleScopeQueued = false;
    this.reloadQueued = false;
    this.switchWeaponQueued = null;
    this.throwFragQueued = false;
    this.throwSmokeQueued = false;

    return state;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('contextmenu', this.onContextMenu);
    this.domElement.removeEventListener('click', this.requestPointerLock);
  }
}
