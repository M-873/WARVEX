import * as THREE from 'three';
import { Terrain, WATER_LEVEL } from './Terrain';

/**
 * Over-the-shoulder third-person camera with pitch clamping, terrain/bridge collision,
 * and dynamic shoulder height adjustment for crouch/prone/swimming.
 */
export class ThirdPersonCamera {
  public yaw = 0;
  public pitch = 0.14;

  private readonly sensitivity = 0.0022;
  private readonly distance = 4.1;
  private readonly shoulderOffset = 0.65;
  private currentTargetHeight = 1.5;
  private readonly lookTarget = new THREE.Vector3();
  private readonly desiredPos = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly raycaster = new THREE.Raycaster();

  public update(
    camera: THREE.PerspectiveCamera,
    playerPos: THREE.Vector3,
    lookDeltaX: number,
    lookDeltaY: number,
    terrain: Terrain,
    isCrouching = false,
    isProne = false
  ): void {
    this.yaw -= lookDeltaX * this.sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch + lookDeltaY * this.sensitivity, -0.55, 1.15);

    const desiredHeight = isProne ? 0.65 : isCrouching ? 1.05 : 1.5;
    this.currentTargetHeight = THREE.MathUtils.lerp(this.currentTargetHeight, desiredHeight, 0.2);

    this.lookTarget.set(
      playerPos.x + Math.cos(this.yaw) * this.shoulderOffset,
      playerPos.y + this.currentTargetHeight,
      playerPos.z - Math.sin(this.yaw) * this.shoulderOffset
    );

    const horizDist = Math.cos(this.pitch) * this.distance;
    const vertDist = Math.sin(this.pitch) * this.distance;

    this.desiredPos.set(
      this.lookTarget.x + Math.sin(this.yaw) * horizDist,
      this.lookTarget.y + vertDist,
      this.lookTarget.z + Math.cos(this.yaw) * horizDist
    );

    // Prevent camera from clipping below terrain, water surface, or bridge deck
    const terrainAtCam = terrain.getHeightAt(this.desiredPos.x, this.desiredPos.z);
    const supportAtCam = terrain.isOnBridgeDeck(playerPos.x, playerPos.z, playerPos.y)
      ? terrain.getSupportHeightAt(this.desiredPos.x, this.desiredPos.z, playerPos.y)
      : terrainAtCam;
    const minCamY = Math.max(supportAtCam, WATER_LEVEL - 0.15) + 0.42;
    if (this.desiredPos.y < minCamY) {
      this.desiredPos.y = minCamY;
    }

    // Raycast from player shoulder to camera to avoid clipping through bridge girders/piers
    this.rayDir.subVectors(this.desiredPos, this.lookTarget);
    const dist = this.rayDir.length();
    if (dist > 0.01) {
      this.rayDir.divideScalar(dist);
      this.raycaster.set(this.lookTarget, this.rayDir);
      this.raycaster.far = dist;
      const hits = this.raycaster.intersectObjects([terrain.mesh, terrain.bridgeGroup], true);
      if (hits.length > 0 && hits[0].distance < dist - 0.25) {
        this.desiredPos.copy(this.lookTarget).addScaledVector(this.rayDir, Math.max(0.75, hits[0].distance - 0.25));
      }
    }

    camera.position.copy(this.desiredPos);
    camera.lookAt(this.lookTarget);
  }
}
