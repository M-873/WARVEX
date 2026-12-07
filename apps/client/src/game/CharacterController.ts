import * as THREE from 'three';
import {
  GRAVITY,
  MAP_HALF_SIZE,
  PLAYER_CROUCH_HEIGHT,
  PLAYER_CROUCH_SPEED,
  PLAYER_HEIGHT,
  PLAYER_JUMP_VELOCITY,
  PLAYER_RADIUS,
  PLAYER_SPRINT_SPEED,
  PLAYER_WALK_SPEED
} from '@browser-tdm/shared';
import { InputState } from '../controls/InputManager';
import { Terrain } from './Terrain';

function lerpAngle(current: number, target: number, t: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * t;
}

/**
 * Realistic articulated third-person human character with smooth turn interpolation,
 * natural idle breathing, sprint lean, jump pose, and terrain/AABB collision.
 */
export class CharacterController {
  public readonly mesh: THREE.Group;
  public readonly position = new THREE.Vector3(0, 5, 0);
  public readonly velocity = new THREE.Vector3();
  public isGrounded = false;
  public isCrouching = false;

  private readonly pelvis = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly ump9Group = new THREE.Group();
  private readonly awmGroup = new THREE.Group();

  private walkPhase = 0;
  private idlePhase = 0;
  private currentYaw = 0;
  private readonly moveDir = new THREE.Vector3();
  private readonly forwardVec = new THREE.Vector3();
  private readonly rightVec = new THREE.Vector3();

  constructor(terrain: Terrain) {
    this.mesh = new THREE.Group();
    this.buildRealisticHuman();

    const startY = terrain.getHeightAt(0, 0);
    this.position.set(0, startY, 0);
    this.mesh.position.copy(this.position);
  }

  private buildRealisticHuman(): void {
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9a98b, roughness: 0.68 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0x3b4d3b, roughness: 0.8 });
    const vestMat = new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.72 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x4a4338, roughness: 0.84 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x1b1917, roughness: 0.88 });
    const helmetMat = new THREE.MeshStandardMaterial({ color: 0x2f353b, roughness: 0.5, metalness: 0.18 });
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.42, metalness: 0.6 });

    this.pelvis.position.y = 0.88;
    this.mesh.add(this.pelvis);

    const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.15, 0.16, 12), pantsMat);
    pelvisMesh.castShadow = true;
    this.pelvis.add(pelvisMesh);

    // Rounded human legs
    const buildLeg = (pivot: THREE.Group, xOffset: number) => {
      pivot.position.set(xOffset, 0, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.28, 6, 10), pantsMat);
      thigh.position.y = -0.22;
      thigh.castShadow = true;

      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.28, 6, 10), pantsMat);
      shin.position.y = -0.56;
      shin.castShadow = true;

      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.12, 0.23), bootMat);
      boot.position.set(0, -0.81, 0.04);
      boot.castShadow = true;

      pivot.add(thigh, shin, boot);
      this.pelvis.add(pivot);
    };

    buildLeg(this.leftLegPivot, -0.105);
    buildLeg(this.rightLegPivot, 0.105);

    // Torso & upper body
    this.torsoGroup.position.y = 0.08;
    this.pelvis.add(this.torsoGroup);

    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.28, 8, 12), shirtMat);
    chest.scale.set(1.12, 1, 0.72);
    chest.position.y = 0.26;
    chest.castShadow = true;

    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.39, 0.38, 0.25), vestMat);
    vest.position.y = 0.28;
    vest.castShadow = true;

    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.38, 0.16), vestMat);
    backpack.position.set(0, 0.29, -0.18);
    backpack.castShadow = true;

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.1, 10), skinMat);
    neck.position.y = 0.54;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 16, 16), skinMat);
    head.scale.set(0.92, 1.05, 0.96);
    head.position.y = 0.68;
    head.castShadow = true;

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.155, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      helmetMat
    );
    helmet.position.y = 0.7;
    helmet.castShadow = true;

    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.055, 0.1), gunMat);
    visor.position.set(0, 0.7, 0.1);

    this.torsoGroup.add(chest, vest, backpack, neck, head, helmet, visor);

    // Rounded human arms
    const buildArm = (pivot: THREE.Group, xOffset: number, withRifle: boolean) => {
      pivot.position.set(xOffset, 0.44, 0);
      const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.2, 6, 10), shirtMat);
      upperArm.position.y = -0.14;
      upperArm.castShadow = true;

      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.046, 0.18, 6, 10), skinMat);
      forearm.position.y = -0.36;
      forearm.castShadow = true;

      pivot.add(upperArm, forearm);

      if (withRifle) {
        // UMP9 SMG
        const umpBody = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.095, 0.52), gunMat);
        const umpMag = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.14, 0.05), gunMat);
        umpMag.position.set(0, -0.09, 0.06);
        const redDot = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.04, 0.06), gunMat);
        redDot.position.set(0, 0.06, -0.02);
        this.ump9Group.add(umpBody, umpMag, redDot);
        this.ump9Group.position.set(-0.04, -0.4, 0.24);

        // AWM Sniper Rifle
        const awmStock = new THREE.Mesh(
          new THREE.BoxGeometry(0.05, 0.09, 0.55),
          new THREE.MeshStandardMaterial({ color: 0x3f6212, roughness: 0.75 })
        );
        const awmBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.018, 0.52, 8), gunMat);
        awmBarrel.rotation.x = Math.PI / 2;
        awmBarrel.position.set(0, 0.02, 0.45);
        const scope6x = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.24, 10), gunMat);
        scope6x.rotation.x = Math.PI / 2;
        scope6x.position.set(0, 0.065, 0.02);
        this.awmGroup.add(awmStock, awmBarrel, scope6x);
        this.awmGroup.position.set(-0.04, -0.4, 0.3);
        this.awmGroup.visible = false;

        pivot.add(this.ump9Group, this.awmGroup);
      }

      this.torsoGroup.add(pivot);
    };

    buildArm(this.leftArmPivot, -0.25, false);
    buildArm(this.rightArmPivot, 0.25, true);
  }

  public setActiveWeapon(weapon: 'ump9' | 'awm'): void {
    this.ump9Group.visible = weapon === 'ump9';
    this.awmGroup.visible = weapon === 'awm';
  }

  public update(dt: number, input: InputState, cameraYaw: number, terrain: Terrain): void {
    this.isCrouching = input.crouch;

    const targetScaleY = this.isCrouching ? PLAYER_CROUCH_HEIGHT / PLAYER_HEIGHT : 1;
    this.mesh.scale.y = THREE.MathUtils.lerp(this.mesh.scale.y, targetScaleY, Math.min(1, dt * 14));

    this.forwardVec.set(-Math.sin(cameraYaw), 0, -Math.cos(cameraYaw));
    this.rightVec.set(Math.cos(cameraYaw), 0, -Math.sin(cameraYaw));

    this.moveDir
      .set(0, 0, 0)
      .addScaledVector(this.forwardVec, input.forward)
      .addScaledVector(this.rightVec, input.right);

    const isMoving = this.moveDir.lengthSq() > 0;
    if (isMoving) {
      this.moveDir.normalize();
      const targetYaw = Math.atan2(this.moveDir.x, this.moveDir.z);
      this.currentYaw = lerpAngle(this.currentYaw, targetYaw, Math.min(1, dt * 12));
      this.mesh.rotation.y = this.currentYaw;
    }

    const isSprinting = isMoving && input.sprint && input.forward > 0 && !this.isCrouching;
    const speed = this.isCrouching
      ? PLAYER_CROUCH_SPEED
      : isSprinting
        ? PLAYER_SPRINT_SPEED
        : PLAYER_WALK_SPEED;

    this.velocity.x = this.moveDir.x * speed;
    this.velocity.z = this.moveDir.z * speed;

    if (input.jump && this.isGrounded && !this.isCrouching) {
      this.velocity.y = PLAYER_JUMP_VELOCITY;
      this.isGrounded = false;
    }

    // Natural human motion
    this.idlePhase += dt * 2.2;
    if (!this.isGrounded) {
      // Jump/airborne pose
      this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0.35, dt * 10);
      this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, -0.25, dt * 10);
      this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, 0.08, dt * 10);
    } else if (isMoving) {
      this.walkPhase += dt * speed * 1.85;
      const swing = Math.sin(this.walkPhase) * (isSprinting ? 0.68 : 0.48);
      this.leftLegPivot.rotation.x = swing;
      this.rightLegPivot.rotation.x = -swing;
      this.leftArmPivot.rotation.x = -swing * 0.65;
      this.rightArmPivot.rotation.x = -0.35 + swing * 0.2;
      this.torsoGroup.rotation.x = THREE.MathUtils.lerp(
        this.torsoGroup.rotation.x,
        isSprinting ? 0.16 : 0.06,
        dt * 10
      );
      this.pelvis.position.y = 0.88 + Math.abs(Math.cos(this.walkPhase)) * 0.035;
    } else {
      // Idle breathing
      this.leftLegPivot.rotation.x = THREE.MathUtils.lerp(this.leftLegPivot.rotation.x, 0, dt * 10);
      this.rightLegPivot.rotation.x = THREE.MathUtils.lerp(this.rightLegPivot.rotation.x, 0, dt * 10);
      this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, 0, dt * 10);
      this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, -0.32, dt * 10);
      this.torsoGroup.rotation.x = THREE.MathUtils.lerp(
        this.torsoGroup.rotation.x,
        Math.sin(this.idlePhase) * 0.02,
        dt * 8
      );
      this.pelvis.position.y = 0.88 + Math.sin(this.idlePhase) * 0.01;
    }

    this.velocity.y -= GRAVITY * dt;

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    this.resolveStaticBoxCollisions(terrain);

    const bound = MAP_HALF_SIZE - 4;
    this.position.x = THREE.MathUtils.clamp(this.position.x, -bound, bound);
    this.position.z = THREE.MathUtils.clamp(this.position.z, -bound, bound);

    this.position.y += this.velocity.y * dt;

    const groundY = terrain.getHeightAt(this.position.x, this.position.z);
    if (this.position.y <= groundY) {
      this.position.y = groundY;
      this.velocity.y = 0;
      this.isGrounded = true;
    } else {
      this.isGrounded = false;
    }

    this.mesh.position.copy(this.position);
  }

  private resolveStaticBoxCollisions(terrain: Terrain): void {
    const height = this.isCrouching ? PLAYER_CROUCH_HEIGHT : PLAYER_HEIGHT;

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
