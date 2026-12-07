import * as THREE from 'three';
import { MAP_HALF_SIZE, MAP_SIZE } from '@browser-tdm/shared';
import { createPBRTextureSet } from './PBRTextures';

export interface StaticBoxCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

/**
 * High-resolution 400m x 400m island terrain combining:
 * - Sanhok: tropical coastline & lush green lowlands
 * - Erangel: rolling fields & forest basins
 * - Miramar: arid rocky hilltops on two opposite sides
 */
export class Terrain {
  public readonly mesh: THREE.Mesh;
  public readonly waterMesh: THREE.Mesh;
  public readonly colliders: StaticBoxCollider[] = [];
  public readonly propGroup = new THREE.Group();

  constructor() {
    const segments = 240;
    const geometry = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segments, segments);
    geometry.rotateX(-Math.PI / 2);

    const positions = geometry.attributes.position;
    const colors = new Float32Array(positions.count * 3);
    const color = new THREE.Color();

    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      const y = this.getHeightAt(x, z);
      positions.setY(i, y);

      const roadFactor = this.getRoadFactor(x, z);

      if (y < 0.85) {
        // Sanhok coastal sand
        color.setRGB(0.68, 0.59, 0.41);
      } else if (roadFactor > 0.42) {
        // Asphalt / compacted road
        color.setRGB(0.24, 0.25, 0.27);
      } else if (roadFactor > 0.22) {
        // Dirt shoulder
        color.setRGB(0.38, 0.31, 0.22);
      } else if (y < 8.5) {
        // Rich Erangel + Sanhok grass
        const t = (y - 0.85) / 7.65;
        color.setRGB(0.14 + t * 0.12, 0.34 - t * 0.06, 0.11 + t * 0.04);
      } else if (y < 14.5) {
        // Transition to Miramar dry scrub
        const t = (y - 8.5) / 6.0;
        color.setRGB(0.26 + t * 0.2, 0.28 + t * 0.05, 0.15 + t * 0.06);
      } else {
        // Miramar sandstone & rocky hilltops
        const t = Math.min(1, (y - 14.5) / 10);
        color.setRGB(0.46 + t * 0.12, 0.37 + t * 0.09, 0.25 + t * 0.07);
      }

      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }

    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();

    const pbr = createPBRTextureSet(
      256,
      90,
      90,
      (x, y) => {
        const n =
          Math.sin(x * 0.18) * Math.cos(y * 0.18) * 0.35 +
          Math.sin(x * 0.55 + y * 0.42) * 0.25 +
          (((x * 73856093) ^ (y * 19349663)) & 255) / 255 * 0.4;
        const shade = Math.round(205 + n * 48);
        return { r: shade, g: shade, b: shade, h: n, rough: 0.82 + n * 0.14 };
      },
      2.6
    );
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: pbr.map,
      normalMap: pbr.normalMap,
      roughnessMap: pbr.roughnessMap,
      roughness: 0.92,
      metalness: 0.02
    });

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;

    const waterGeo = new THREE.PlaneGeometry(MAP_SIZE * 2.5, MAP_SIZE * 2.5);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x0e7490,
      roughness: 0.2,
      metalness: 0.18
    });
    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.position.y = -0.35;
  }

  /**
   * Returns 0..1 indicating how close (x, z) is to the main cross-island roads.
   */
  public getRoadFactor(x: number, z: number): number {
    // Diagonal road connecting Hill A (-115, -95) to Hill B (115, 95) through center
    const distDiag = Math.abs(x * 0.64 - z * 0.77);
    const diagRoad = 1 - THREE.MathUtils.smoothstep(distDiag, 2.5, 5.2);

    // Cross road through central village
    const distCross = Math.abs(x * 0.77 + z * 0.64);
    const crossRoad = 1 - THREE.MathUtils.smoothstep(distCross, 2.2, 4.8);

    return Math.max(diagRoad, crossRoad);
  }

  /**
   * Analytical height function for fast terrain & collision queries.
   */
  public getHeightAt(x: number, z: number): number {
    // Two opposite Miramar-style hills
    const hillA = 23 * Math.exp(-((x + 115) ** 2 + (z + 95) ** 2) / (2 * 46 ** 2));
    const hillB = 23 * Math.exp(-((x - 115) ** 2 + (z - 95) ** 2) / (2 * 46 ** 2));

    // Secondary ridges
    const ridgeA = 7 * Math.exp(-((x + 70) ** 2 + (z - 110) ** 2) / (2 * 32 ** 2));
    const ridgeB = 7 * Math.exp(-((x - 70) ** 2 + (z + 110) ** 2) / (2 * 32 ** 2));

    // Rolling Erangel-style undulation
    const undulation =
      Math.sin(x * 0.032) * Math.cos(z * 0.032) * 1.7 +
      Math.sin(x * 0.075 + 1.1) * Math.sin(z * 0.068) * 0.65;

    // Flatten central combat area
    const distFromCenter = Math.hypot(x, z);
    const centerFlatten = THREE.MathUtils.smoothstep(distFromCenter, 22, 60);

    // Island coastline falloff
    const maxAxis = Math.max(Math.abs(x), Math.abs(z));
    const edgeFalloff =
      maxAxis > MAP_HALF_SIZE - 26
        ? THREE.MathUtils.smoothstep(maxAxis, MAP_HALF_SIZE - 26, MAP_HALF_SIZE) * 6.8
        : 0;

    return 2.0 + hillA + hillB + ridgeA + ridgeB + undulation * centerFlatten - edgeFalloff;
  }

  private createDetailTexture(): THREE.CanvasTexture {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#efefef';
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 22000; i++) {
        const x = Math.random() * size;
        const y = Math.random() * size;
        const r = Math.random() < 0.18 ? 3 : 2;
        const shade = 195 + Math.floor(Math.random() * 60);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x, y, r, r);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(90, 90);
    tex.anisotropy = 8;
    return tex;
  }
}
