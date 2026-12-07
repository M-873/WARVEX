import * as THREE from 'three';
import {
  BRIDGE_HALF_LENGTH,
  BRIDGE_HALF_WIDTH,
  getBridgeDeckY,
  getRiverCenterZ,
  getRiverDistance as sharedGetRiverDistance,
  getRiverHalfWidth,
  getRoadCenterX,
  getTerrainHeightAt,
  MAP_SIZE,
  WATER_LEVEL
} from '@browser-tdm/shared';
import {
  createPBRTextureSet,
  createWaterNormalsTexture,
  hash2D,
  tileableFbm
} from './PBRTextures';
import { RealisticWater } from './RealisticWater';

export {
  BRIDGE_HALF_LENGTH,
  BRIDGE_HALF_WIDTH,
  getBridgeDeckY,
  getRiverCenterZ,
  getRiverHalfWidth,
  getRoadCenterX,
  WATER_LEVEL
};

export interface StaticBoxCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface WalkableSurface {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  getY: (x: number, z: number) => number;
}

/**
 * High-resolution 400m x 400m PUBG-inspired island terrain featuring:
 * - Meandering central river channel & sandy/rocky banks
 * - Graded highway embankments seamlessly meeting the central steel bridge
 * - Erangel rolling meadows, riverside compounds, and Miramar rocky hills
 */
export class Terrain {
  public readonly mesh: THREE.Mesh;
  public readonly waterMesh: RealisticWater;
  public readonly colliders: StaticBoxCollider[] = [];
  public readonly walkableSurfaces: WalkableSurface[] = [];
  public readonly propGroup = new THREE.Group();
  public readonly bridgeGroup = new THREE.Group();

  private readonly heightTexture: THREE.DataTexture;
  private readonly detailTextures: THREE.Texture[] = [];

  constructor(
    sunDirection = new THREE.Vector3(0.55, 0.42, 0.72).normalize(),
    sunColor = new THREE.Color(0xffe9c4),
    skyHorizonColor = new THREE.Color(0xbcd3e3),
    skyZenithColor = new THREE.Color(0x3a6fa8),
    reflectionCallbacks?: { onBeforeReflection?: () => void; onAfterReflection?: () => void }
  ) {
    const segments = 180;
    const geometry = new THREE.PlaneGeometry(MAP_SIZE, MAP_SIZE, segments, segments);
    geometry.rotateX(-Math.PI / 2);

    const positions = geometry.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      positions.setY(i, this.getHeightAt(x, z));
    }
    geometry.computeVertexNormals();

    // Register main bridge roadway & raised sidewalks as walkable surfaces
    this.walkableSurfaces.push(
      {
        minX: -4.45,
        maxX: 4.45,
        minZ: -BRIDGE_HALF_LENGTH - 0.4,
        maxZ: BRIDGE_HALF_LENGTH + 0.4,
        getY: (_x, z) => getBridgeDeckY(z)
      },
      {
        minX: -5.55,
        maxX: -4.45,
        minZ: -BRIDGE_HALF_LENGTH - 0.4,
        maxZ: BRIDGE_HALF_LENGTH + 0.4,
        getY: (_x, z) => getBridgeDeckY(z) + 0.22
      },
      {
        minX: 4.45,
        maxX: 5.55,
        minZ: -BRIDGE_HALF_LENGTH - 0.4,
        maxZ: BRIDGE_HALF_LENGTH + 0.4,
        getY: (_x, z) => getBridgeDeckY(z) + 0.22
      }
    );

    const splatMap = this.createSplatTexture(512);
    this.heightTexture = this.createHeightTexture(256);

    const pbrSize = 256;
    const detailPBR = createPBRTextureSet(
      pbrSize,
      96,
      96,
      (x, y) => {
        const u = x / pbrSize;
        const v = y / pbrSize;
        const n = tileableFbm(u * 2, v * 2, 1.4);
        const fine = hash2D(x, y);
        const blade = Math.sin(u * Math.PI * 16 + n * 4.0) * 0.14;
        const shade = 205 + (n - 0.5) * 44 + (fine - 0.5) * 28 + blade * 20;
        return {
          r: shade,
          g: shade,
          b: shade,
          h: n * 0.5 + fine * 0.35 + blade * 0.4,
          rough: 0.8 + (1 - n) * 0.16
        };
      },
      2.6
    );
    this.detailTextures.push(detailPBR.map, detailPBR.normalMap, detailPBR.roughnessMap);

    const material = new THREE.MeshStandardMaterial({
      map: detailPBR.map,
      normalMap: detailPBR.normalMap,
      roughnessMap: detailPBR.roughnessMap,
      roughness: 0.92,
      metalness: 0.02
    });

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uSplatMap = { value: splatMap };
      shader.uniforms.uMapSize = { value: MAP_SIZE };
      shader.uniforms.uWaterLevel = { value: WATER_LEVEL };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 terrainWp = modelMatrix * vec4(transformed, 1.0);
          vTerrainWorldPos = terrainWp.xyz;
          vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uSplatMap;
          uniform float uMapSize;
          uniform float uWaterLevel;
          varying vec3 vTerrainWorldPos;
          varying vec3 vTerrainWorldNormal;

          float tHash(vec2 p) {
            return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
          }

          float tNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            vec2 u = f * f * (3.0 - 2.0 * f);
            return mix(
              mix(tHash(i + vec2(0.0, 0.0)), tHash(i + vec2(1.0, 0.0)), u.x),
              mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), u.x),
              u.y
            );
          }`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 splatUv = clamp(vTerrainWorldPos.xz / uMapSize + 0.5, vec2(0.0), vec2(1.0));
          vec4 splat = texture2D(uSplatMap, splatUv);

          float roadMask = splat.r;
          float lineMask = splat.g;
          float sandMask = splat.b;
          float macroVar = splat.a;

          float nMed = tNoise(vTerrainWorldPos.xz * 0.22);
          float nFine = tNoise(vTerrainWorldPos.xz * 1.45);
          float nStrata = tNoise(vec2(vTerrainWorldPos.x * 0.35, vTerrainWorldPos.y * 1.8 + vTerrainWorldPos.z * 0.35));

          // 1. Rich PUBG Erangel meadow grass + dry ochre patches
          vec3 lushGrass = vec3(0.11, 0.21, 0.075);
          vec3 dryGrass = vec3(0.24, 0.23, 0.11);
          vec3 dirtPatch = vec3(0.19, 0.15, 0.095);
          vec3 grassCol = mix(lushGrass, dryGrass, smoothstep(0.25, 0.78, macroVar * 0.7 + nMed * 0.3));
          grassCol = mix(grassCol, dirtPatch, smoothstep(0.68, 0.9, nFine) * 0.28);

          // High altitude Miramar dry scrub
          float highBlend = smoothstep(8.5, 16.5, vTerrainWorldPos.y);
          vec3 aridCol = vec3(0.35, 0.27, 0.17) * (0.85 + nMed * 0.3);
          vec3 terrainAlbedo = mix(grassCol, aridCol, highBlend);

          // 2. Riverbank & coastal sand / pebble gravel
          vec3 drySand = vec3(0.45, 0.38, 0.25) * (0.86 + nFine * 0.28);
          vec3 pebbleBed = vec3(0.25, 0.22, 0.18) * (0.8 + nFine * 0.35);
          vec3 shoreCol = mix(pebbleBed, drySand, smoothstep(-0.8, 0.85, vTerrainWorldPos.y));
          terrainAlbedo = mix(terrainAlbedo, shoreCol, sandMask);

          // 3. Steep cliff / rocky riverbank faces
          float cliffMask = smoothstep(0.84, 0.58, vTerrainWorldNormal.y);
          vec3 cliffCol = mix(vec3(0.19, 0.17, 0.14), vec3(0.32, 0.27, 0.21), nStrata);
          terrainAlbedo = mix(terrainAlbedo, cliffCol, cliffMask * 0.88);

          // 4. Weathered asphalt road + gravel shoulder + yellow/white lane lines
          vec3 gravelShoulder = vec3(0.22, 0.19, 0.15) * (0.85 + nFine * 0.3);
          vec3 asphaltCol = vec3(0.085, 0.088, 0.095) * (0.82 + nFine * 0.28 + nMed * 0.12);
          float asphaltCore = smoothstep(0.35, 0.65, roadMask);
          float shoulderBand = smoothstep(0.06, 0.36, roadMask) * (1.0 - asphaltCore);
          terrainAlbedo = mix(terrainAlbedo, gravelShoulder, shoulderBand * 0.9);
          terrainAlbedo = mix(terrainAlbedo, asphaltCol, asphaltCore);

          // Faded highway lane markings (G > 0.72 = yellow center, 0.3..0.7 = white edge)
          float lineNoise = smoothstep(0.18, 0.45, nFine);
          if (lineMask > 0.72) {
            terrainAlbedo = mix(terrainAlbedo, vec3(0.55, 0.41, 0.11), 0.75 * lineNoise);
          } else if (lineMask > 0.28) {
            terrainAlbedo = mix(terrainAlbedo, vec3(0.48, 0.48, 0.46), 0.68 * lineNoise);
          }

          // 5. Wet shoreline darkening near water level
          float wetness = 1.0 - smoothstep(uWaterLevel - 0.15, uWaterLevel + 0.62, vTerrainWorldPos.y);
          terrainAlbedo *= mix(1.0, 0.52, wetness);

          diffuseColor.rgb *= terrainAlbedo * 1.45;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          vec2 rSplatUv = clamp(vTerrainWorldPos.xz / uMapSize + 0.5, vec2(0.0), vec2(1.0));
          float rRoad = texture2D(uSplatMap, rSplatUv).r;
          float rWet = 1.0 - smoothstep(uWaterLevel - 0.15, uWaterLevel + 0.62, vTerrainWorldPos.y);
          roughnessFactor = mix(roughnessFactor, 0.74, smoothstep(0.4, 0.7, rRoad));
          roughnessFactor = mix(roughnessFactor, 0.18, rWet);`
        );
    };

    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.receiveShadow = true;

    const waterNormals = createWaterNormalsTexture(256);
    this.detailTextures.push(waterNormals);
    const waterGeo = new THREE.PlaneGeometry(MAP_SIZE * 2.2, MAP_SIZE * 2.2, 1, 1);
    this.waterMesh = new RealisticWater(waterGeo, {
      mapSize: MAP_SIZE,
      waterLevel: WATER_LEVEL,
      terrainHeightMap: this.heightTexture,
      waterNormals,
      sunDirection,
      sunColor,
      skyHorizonColor,
      skyZenithColor,
      onBeforeReflectionPass: reflectionCallbacks?.onBeforeReflection,
      onAfterReflectionPass: reflectionCallbacks?.onAfterReflection
    });
    this.waterMesh.rotation.x = -Math.PI / 2;
    this.waterMesh.position.y = WATER_LEVEL;
  }

  public setTextureAnisotropy(aniso: number): void {
    for (const tex of this.detailTextures) {
      tex.anisotropy = aniso;
      tex.needsUpdate = true;
    }
  }

  public update(elapsedTime: number): void {
    this.waterMesh.update(elapsedTime);
  }

  /**
   * Perpendicular distance from (x, z) to the meandering river centerline.
   */
  public getRiverDistance(x: number, z: number): number {
    return sharedGetRiverDistance(x, z);
  }

  /**
   * Returns 0..1 indicating proximity to the highway or secondary dirt roads.
   */
  public getRoadFactor(x: number, z: number): number {
    const height = this.getHeightAt(x, z);
    // Keep submerged riverbed and under-bridge channel clear of road markings
    if (height < 0.75 || (Math.abs(z) < 35.2 && Math.abs(x) < 11)) {
      return 0;
    }

    const roadX = getRoadCenterX(z);
    const distMain = Math.abs(x - roadX);
    const mainRoad = 1 - THREE.MathUtils.smoothstep(distMain, 4.1, 6.4);

    // North & South riverbank scenic trails branching from the highway
    const rcZ = getRiverCenterZ(x);
    const northTrail = 1 - THREE.MathUtils.smoothstep(Math.abs(z - (rcZ - 38)), 1.9, 3.8);
    const southTrail = 1 - THREE.MathUtils.smoothstep(Math.abs(z - (rcZ + 38)), 1.9, 3.8);
    const trailFade = THREE.MathUtils.smoothstep(Math.abs(x), 8, 22) * (1 - THREE.MathUtils.smoothstep(Math.abs(x), 145, 175));

    return Math.max(mainRoad, Math.max(northTrail, southTrail) * 0.55 * trailFade);
  }

  /**
   * Analytical terrain elevation query at (x, z).
   */
  public getHeightAt(x: number, z: number): number {
    return getTerrainHeightAt(x, z);
  }

  /**
   * Returns highest walkable surface (terrain, bridge deck, sidewalks, docks, floors)
   * reachable at (x, z) from current feet elevation `feetY`.
   */
  public getSupportHeightAt(x: number, z: number, feetY: number, maxStepUp = 0.95): number {
    let bestY = this.getHeightAt(x, z);

    for (const s of this.walkableSurfaces) {
      if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
      const sy = s.getY(x, z);
      if (sy <= feetY + maxStepUp && sy > bestY) {
        bestY = sy;
      }
    }

    return bestY;
  }

  /**
   * Returns true if (x, z, feetY) is elevated on the main bridge deck rather than underneath it.
   */
  public isOnBridgeDeck(x: number, z: number, feetY: number): boolean {
    if (Math.abs(x) > BRIDGE_HALF_WIDTH + 0.25 || Math.abs(z) > BRIDGE_HALF_LENGTH + 0.4) {
      return false;
    }
    return feetY >= getBridgeDeckY(z) - 0.85;
  }

  private createSplatTexture(size: number): THREE.DataTexture {
    const data = new Uint8Array(size * size * 4);
    for (let py = 0; py < size; py++) {
      const z = (py / (size - 1) - 0.5) * MAP_SIZE;
      for (let px = 0; px < size; px++) {
        const x = (px / (size - 1) - 0.5) * MAP_SIZE;
        const h = this.getHeightAt(x, z);
        const roadCenter = getRoadCenterX(z);
        const distMain = Math.abs(x - roadCenter);

        const inUnderBridge = Math.abs(z) < 35.2 && Math.abs(x) < 11.5;
        let roadVal = 0;
        let lineVal = 0;

        if (h >= 0.75 && !inUnderBridge) {
          const asphalt = 1 - THREE.MathUtils.smoothstep(distMain, 3.8, 5.9);
          roadVal = Math.max(asphalt, this.getRoadFactor(x, z) * 0.72);

          // Yellow double center lines (dashed/solid) and white edge lines on main highway
          if (distMain < 4.1 && Math.abs(z) < 178) {
            if (Math.abs(distMain - 0.16) < 0.08) {
              lineVal = 255; // yellow center stripe
            } else if (Math.abs(distMain - 3.65) < 0.1) {
              lineVal = 128; // white shoulder stripe
            }
          }
        }

        // Shoreline / riverbed / coastal sand mask
        const sand = 1 - THREE.MathUtils.smoothstep(h, 0.45, 2.05);

        // Macro grass color variation
        const macro = tileableFbm((x + 200) / 400 * 3.5, (z + 200) / 400 * 3.5, 4.2);

        const idx = (py * size + px) * 4;
        data[idx] = Math.round(THREE.MathUtils.clamp(roadVal, 0, 1) * 255);
        data[idx + 1] = lineVal;
        data[idx + 2] = Math.round(THREE.MathUtils.clamp(sand, 0, 1) * 255);
        data[idx + 3] = Math.round(THREE.MathUtils.clamp(macro, 0, 1) * 255);
      }
    }

    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }

  private createHeightTexture(size: number): THREE.DataTexture {
    const data = new Uint8Array(size * size);
    for (let py = 0; py < size; py++) {
      const z = (py / (size - 1) - 0.5) * MAP_SIZE;
      for (let px = 0; px < size; px++) {
        const x = (px / (size - 1) - 0.5) * MAP_SIZE;
        const h = this.getHeightAt(x, z);
        const norm = THREE.MathUtils.clamp((h - -3.5) / 10.0, 0, 1);
        data[py * size + px] = Math.round(norm * 255);
      }
    }

    const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  }
}
