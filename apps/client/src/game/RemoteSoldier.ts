import * as THREE from 'three';
import { NetPlayerState, TeamId, WeaponId } from '@browser-tdm/shared';
import { SoldierRig } from './SoldierRig';

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

/**
 * Interpolated 3D soldier avatar for every remote player and AI bot in the match,
 * sharing the exact articulated human skeleton, 2-bone arm IK, and weapon muzzle.
 */
export class RemoteSoldier {
  public readonly id: string;
  public readonly name: string;
  public readonly team: TeamId;
  public readonly isBot: boolean;
  public readonly group = new THREE.Group();
  public readonly rig: SoldierRig;

  public alive = true;
  public hp = 100;

  private readonly targetPos = new THREE.Vector3();
  private targetYaw = 0;
  private targetPitch = 0;
  private currentYaw = 0;
  private latestState: NetPlayerState;
  private fireAnimTimer = 0;
  private nameplate: THREE.Sprite | null = null;
  private lodTick = Math.floor(Math.random() * 3);
  private lodAccDt = 0;

  constructor(initial: NetPlayerState, showFriendlyTag: boolean) {
    this.id = initial.id;
    this.name = initial.name;
    this.team = initial.team;
    this.isBot = initial.isBot;
    this.latestState = initial;

    this.rig = new SoldierRig(initial.team, initial.id);
    this.group.add(this.rig.root);

    this.targetPos.set(initial.x, initial.y, initial.z);
    this.group.position.copy(this.targetPos);
    this.targetYaw = initial.yaw;
    this.currentYaw = initial.yaw;
    this.group.rotation.y = initial.yaw;

    if (showFriendlyTag) {
      this.nameplate = this.createFriendlyTag(initial.name, initial.team);
      this.nameplate.position.set(0, 2.18, 0);
      this.group.add(this.nameplate);
    }
  }

  public get hitboxes(): THREE.Mesh[] {
    return this.alive ? this.rig.hitboxMeshes : [];
  }

  public applySnapshot(state: NetPlayerState): void {
    const wasDead = !this.latestState.alive && state.alive;
    this.latestState = state;
    this.alive = state.alive;
    this.hp = state.hp;
    this.targetPos.set(state.x, state.y, state.z);
    this.targetYaw = state.yaw;
    this.targetPitch = state.pitch;

    if (wasDead) {
      this.group.position.copy(this.targetPos);
      this.currentYaw = state.yaw;
      this.group.rotation.y = state.yaw;
    }
  }

  public triggerRemoteFire(weapon: WeaponId): void {
    this.rig.setActiveWeapon(weapon);
    this.rig.triggerRecoil(weapon === 'awm' ? 1.3 : 0.6);
    this.fireAnimTimer = 0.25;
  }

  public getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.group.updateMatrixWorld(true);
    return this.rig.getMuzzleWorldPosition(out);
  }

  public update(dt: number, viewerPos?: THREE.Vector3): void {
    this.fireAnimTimer = Math.max(0, this.fireAnimTimer - dt);

    const interpT = Math.min(1, dt * 14);
    this.group.position.lerp(this.targetPos, interpT);
    this.currentYaw = lerpAngle(this.currentYaw, this.targetYaw, interpT);
    this.group.rotation.y = this.currentYaw;

    const dist = viewerPos ? this.group.position.distanceTo(viewerPos) : 0;
    this.rig.faceDetailGroup.visible = dist < 38;

    // Throttle expensive 2-bone IK & gait math on distant bots/soldiers
    this.lodTick++;
    this.lodAccDt += dt;
    const stepStride = dist > 80 ? 3 : dist > 42 ? 2 : 1;
    if (this.lodTick % stepStride === 0) {
      const animDt = this.lodAccDt;
      this.lodAccDt = 0;
      const speed = Math.hypot(this.latestState.vx, this.latestState.vz);
      this.rig.animatePose({
        dt: animDt,
        vx: this.latestState.vx,
        vz: this.latestState.vz,
        yaw: this.currentYaw,
        aimPitch: this.targetPitch,
        stance: this.latestState.stance,
        isGrounded: true,
        isSwimming: this.latestState.isSwimming,
        isSprinting: speed > 6.5 && !this.latestState.isScoped,
        isScoped: this.latestState.isScoped,
        isReloading: this.latestState.isReloading,
        isFiring: this.fireAnimTimer > 0,
        activeWeapon: this.latestState.weapon,
        alive: this.latestState.alive
      });
    }

    if (this.nameplate) {
      this.nameplate.visible = this.alive && dist < 110;
    }
  }

  public dispose(): void {
    if (this.nameplate) {
      this.nameplate.material.map?.dispose();
      this.nameplate.material.dispose();
    }
  }

  private createFriendlyTag(label: string, team: TeamId): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 56;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = team === 'alpha' ? 'rgba(2, 132, 199, 0.78)' : 'rgba(220, 38, 38, 0.78)';
    ctx.roundRect(16, 10, 224, 34, 8);
    ctx.fill();
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 28);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.5, 0.34, 1);
    return sprite;
  }
}
