import { WeaponId } from '@browser-tdm/shared';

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

  private requestPointerLock = (): void => {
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
    const forward = (this.keys.has('KeyW') ? 1 : 0) - (this.keys.has('KeyS') ? 1 : 0);
    const right = (this.keys.has('KeyD') ? 1 : 0) - (this.keys.has('KeyA') ? 1 : 0);
    const sprint = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    const state: InputState = {
      forward,
      right,
      sprint,
      crouch: this.crouchToggled,
      prone: this.proneToggled,
      jump: this.jumpQueued,
      lookDeltaX: this.lookDeltaX,
      lookDeltaY: this.lookDeltaY,
      fire: this.isFiring,
      toggleScope: this.toggleScopeQueued,
      reload: this.reloadQueued,
      switchWeapon: this.switchWeaponQueued,
      throwFrag: this.throwFragQueued,
      throwSmoke: this.throwSmokeQueued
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
