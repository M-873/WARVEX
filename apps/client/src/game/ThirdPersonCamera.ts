import * as THREE from 'three';
import { Terrain } from './Terrain';

/**
 * Over-the-shoulder third-person camera with pitch clamping and terrain collision.
 */
export class ThirdPersonCamera {
  public yaw = 0;
  public pitch = 0.25;

  private readonly sensitivity = 0.0022;
  private readonly distance = 4.2;
  private readonly shoulderOffset = 0.65;
  private readonly targetHeight = 1.45;
  private readonly lookTarget = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();

  public update(
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    lookDeltaX: number,
    lookDeltaY: number,
    terrain: Terrain
  ): void {
    this.yaw -= lookDeltaX * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch + lookDeltaY * this.sensitivity, -0.55, 1.15);

    this.lookTarget.set(
      playerPos.x + Math.cos(this.yaw) * this.shoulderOffset,
      playerPos.y + this.targetHeight,
      playerPos.z - Math.sin(this.yaw) * this.shoulderOffset
    );

    const horizDist = Math.cos(this.pitch) * this.distance;
    const vertDist = Math.sin(this.pitch) * this.distance;

    this.desiredPos.set(
      this.lookTarget.x + Math.sin(this.yaw) * horizDist,
      this.lookTarget.y + vertDist,
      this.lookTarget.z + Math.cos(this.yaw) * horizDist
    );

    const groundAtCam = terrain.getHeightAt(this.desiredPos.x, this.desiredPos.z) + 0.45;
    if (this.desiredPos.y < groundAtCam) {
      this.desiredPos.y = groundAtCam;
    }

    camera.position.copy(this.desiredPos);
    camera.lookAt(this.lookTarget);
  }
}
