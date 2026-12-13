import * as THREE from 'three';
import { Terrain, WATER_LEVEL } from './Terrain';

/**
 * First-Person Perspective (FPP) camera with pitch clamping,
 * water surface safety, and smooth crouch/prone eye-height transitions.
 */
export class ThirdPersonCamera {
  public yaw = 0;
  public pitch = 0.0;

  private readonly sensitivity = 0.0022;
  private currentTargetHeight = 1.62;
  private readonly lookTarget = new THREE.Vector3();

  public update(
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    lookDeltaX: number,
    lookDeltaY: number,
    _terrain: Terrain,
    isCrouching = false,
    isProne = false
  ): void {
    this.yaw -= lookDeltaX * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch + lookDeltaY * this.sensitivity, -1.35, 1.35);

    const desiredHeight = isProne ? 0.42 : isCrouching ? 1.05 : 1.62;
    this.currentTargetHeight = THREE.MathUtils.lerp(this.currentTargetHeight, desiredHeight, 0.22);

    const eyeY = Math.max(playerPos.y + this.currentTargetHeight, WATER_LEVEL + 0.18);
    camera.position.set(playerPos.x, eyeY, playerPos.z);

    const cosPitch = Math.cos(this.pitch);
    this.lookTarget.set(
      playerPos.x - Math.sin(this.yaw) * cosPitch,
      eyeY - Math.sin(this.pitch),
      playerPos.z - Math.cos(this.yaw) * cosPitch
    );

    camera.lookAt(this.lookTarget);
  }
}
