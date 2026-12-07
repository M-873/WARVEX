import * as THREE from 'three';
import {
  GRAVITY,
  MAP_HALF_SIZE,
  PLAYER_CROUCH_HEIGHT,
  PLAYER_CROUCH_SPEED,
  PLAYER_HEIGHT,
  PLAYER_JUMP_VELOCITY,
  PLAYER_PRONE_HEIGHT,
  PLAYER_PRONE_SPEED,
  PLAYER_RADIUS,
  PLAYER_SPRINT_SPEED,
  PLAYER_WALK_SPEED,
  PlayerStance,
  TeamId,
  WeaponId
} from '@browser-tdm/shared';
import { InputState } from '../controls/InputManager';
import { SoldierRig } from './SoldierRig';
import { Terrain, WATER_LEVEL } from './Terrain';

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

export interface CharacterCombatState {
  activeWeapon: WeaponId;
  isScoped: boolean;
  isReloading: boolean;
  isFiring: boolean;
  cameraPitch: number;
}

/**
 * Local player controller driving physics, terrain/bridge collision, water swimming,
 * and delegating articulated human gait + 2-bone rifle IK to `SoldierRig`.
 */
export class CharacterController {
  public readonly mesh: THREE.Group;
  public readonly position = new THREE.Vector3(-2.2, 5, 44.5);
  public readonly velocity = new THREE.Vector3();
  public isGrounded = false;
  public isCrouching = false;
  public isProne = false;
  public isSwimming = false;
  public alive = true;
  public team: TeamId = 'alpha';
  public currentYaw = Math.PI;

  private rig: SoldierRig;
  private combatHoldTimer = 0;
  private readonly moveDir = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();

  constructor(terrain: Terrain) {
    this.mesh = new THREE.Group();
    this.rig = new SoldierRig(this.team);
    this.mesh.add(this.rig.root);

    const spawnX = -2.2;
    const spawnZ = 44.5;
    const startY = terrain.getSupportHeightAt(spawnX, spawnZ, 20);
    this.position.set(spawnX, startY, spawnZ);
    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.currentYaw;
    this.mesh.updateMatrixWorld(true);
  }

  public get rightHandPivot(): THREE.Group {
    return this.rig.rightHandPivot;
  }
  public get leftHandPivot(): THREE.Group {
    return this.rig.leftHandPivot;
  }
  public get rightKneePivot(): THREE.Group {
    return this.rig.rightKneePivot;
  }
  public get leftKneePivot(): THREE.Group {
    return this.rig.leftKneePivot;
  }
  public get weaponAnchor(): THREE.Group {
    return this.rig.weaponAnchor;
  }

  public setTeam(team: TeamId): void {
    if (this.team === team) return;
    this.team = team;
    this.mesh.remove(this.rig.root);
    this.rig = new SoldierRig(team);
    this.mesh.add(this.rig.root);
  }

  public spawnAt(x: number, y: number, z: number, yaw: number): void {
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.currentYaw = yaw;
    this.alive = true;
    this.isCrouching = false;
    this.isProne = false;
    this.isSwimming = false;
    this.isGrounded = true;
    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = yaw;
    this.mesh.updateMatrixWorld(true);
  }

  public setActiveWeapon(weapon: WeaponId): void {
    this.rig.setActiveWeapon(weapon);
  }

  public triggerRecoil(strength = 1.0): void {
    this.rig.triggerRecoil(strength);
    this.combatHoldTimer = 1.45;
  }

  public getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return this.rig.getMuzzleWorldPosition(out);
  }

  public getEjectionPortWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return this.rig.getEjectionPortWorldPosition(out);
  }

  public getStance(): PlayerStance {
    return this.isProne ? 'prone' : this.isCrouching ? 'crouch' : 'stand';
  }

  public update(
    dt: number,
    input: InputState,
    cameraYaw: number,
    terrain: Terrain,
    combat: CharacterCombatState
  ): void {
    if (!this.alive) {
      this.rig.animatePose({
        dt,
        vx: 0,
        vz: 0,
        yaw: this.currentYaw,
        aimPitch: 0,
        stance: 'stand',
        isGrounded: true,
        isSwimming: false,
        isSprinting: false,
        isScoped: false,
        isReloading: false,
        isFiring: false,
        activeWeapon: combat.activeWeapon,
        alive: false
      });
      return;
    }

    const supportBefore = terrain.getSupportHeightAt(this.position.x, this.position.z, this.position.y);
    const inDeepWater = supportBefore < WATER_LEVEL - 1.15 && this.position.y <= WATER_LEVEL - 0.9;
    this.isSwimming = inDeepWater;

    this.isCrouching = input.crouch && !this.isSwimming;
    this.isProne = input.prone && !this.isSwimming;

    if (input.fire || combat.isScoped) {
      this.combatHoldTimer = Math.max(this.combatHoldTimer, combat.isScoped ? 0.35 : 1.35);
    } else {
      this.combatHoldTimer = Math.max(0, this.combatHoldTimer - dt);
    }

    this.forwardVec.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    this.rightVec.set(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));

    this.moveDir
      .set(0, 0, 0)
      .addScaledVector(this.forwardVec, input.forward)
      .addScaledVector(this.rightVec, input.right);

    const isMoving = this.moveDir.lengthSq() > 0;
    if (isMoving) this.moveDir.normalize();

    const isSprinting =
      isMoving &&
      input.sprint &&
      input.forward > 0 &&
      !this.isCrouching &&
      !this.isProne &&
      !this.isSwimming &&
      !combat.isScoped &&
      !input.fire;

    const inCombatStance = !isSprinting && !this.isSwimming && (this.combatHoldTimer > 0 || combat.isScoped);
    const aimYaw = cameraYaw + Math.PI;

    if (inCombatStance) {
      const turnRate = input.fire ? 24 : 15;
      this.currentYaw = lerpAngle(this.currentYaw, aimYaw, Math.min(1, dt * turnRate));
      this.mesh.rotation.y = this.currentYaw;
    } else if (isMoving) {
      const targetYaw = Math.atan2(this.moveDir.x, this.moveDir.z);
      this.currentYaw = lerpAngle(this.currentYaw, targetYaw, Math.min(1, dt * 12));
      this.mesh.rotation.y = this.currentYaw;
    }

    const wadingDrag = !this.isSwimming && this.position.y < WATER_LEVEL - 0.1 ? 0.78 : 1.0;
    const baseSpeed = this.isSwimming
      ? PLAYER_WALK_SPEED * 0.68
      : this.isProne
        ? PLAYER_PRONE_SPEED
        : this.isCrouching
          ? PLAYER_CROUCH_SPEED
          : isSprinting
            ? PLAYER_SPRINT_SPEED
            : PLAYER_WALK_SPEED * (combat.isScoped ? 0.62 : 1.0);
    const speed = baseSpeed * wadingDrag;

    this.velocity.x = this.moveDir.x * speed;
    this.velocity.z = this.moveDir.z * speed;

    if (input.jump && this.isGrounded && !this.isCrouching && !this.isProne && !this.isSwimming) {
      this.velocity.y = PLAYER_JUMP_VELOCITY;
      this.isGrounded = false;
    }

    const prevY = this.position.y;
    this.velocity.y -= GRAVITY * dt;

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.resolveStaticBoxCollisions(terrain);

    const bound = MAP_HALF_SIZE - 4;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -bound, bound);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -bound, bound);

    this.position.y += this.velocity.y * dt;

    const groundY = terrain.getSupportHeightAt(this.position.x, this.position.z, prevY);
    const swimSurfaceY = WATER_LEVEL - 1.12;

    if (groundY < WATER_LEVEL - 1.15 && this.position.y <= swimSurfaceY) {
      this.position.y = swimSurfaceY;
      this.velocity.y = 0;
      this.isGrounded = true;
    } else if (this.position.y <= groundY) {
      this.position.y = groundY;
      this.velocity.y = 0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
    }

    this.rig.animatePose({
      dt,
      vx: this.velocity.x,
      vz: this.velocity.z,
      yaw: this.currentYaw,
      aimPitch: combat.cameraPitch,
      stance: this.getStance(),
      isGrounded: this.isGrounded,
      isSwimming: this.isSwimming,
      isSprinting,
      isScoped: combat.isScoped,
      isReloading: combat.isReloading,
      isFiring: combat.isFiring,
      activeWeapon: combat.activeWeapon,
      alive: true
    });

    this.mesh.position.copy(this.position);
    this.mesh.updateMatrixWorld(true);
  }

  private resolveStaticBoxCollisions(terrain: Terrain): void {
    const height = this.isProne
      ? PLAYER_PRONE_HEIGHT
      : this.isCrouching
        ? PLAYER_CROUCH_HEIGHT
        : PLAYER_HEIGHT;

    for (const box of terrain.colliders) {
      if (this.position.y + height <= box.minY || this.position.y >= box.maxY) {
        continue;
      }

      const closestX = THREE.MathUtils.clamp(this.position.x, box.minX, box.maxX);
      const closestZ = THREE.MathUtils.clamp(this.position.z, box.minZ, box.maxZ);
      const dx = this.position.x - closestX;
      const dz = this.position.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < PLAYER_RADIUS * PLAYER_RADIUS && distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const push = PLAYER_RADIUS - dist;
        this.position.x += (dx / dist) * push;
        this.position.z += (dz / dist) * push;
      }
    }
  }
}
