import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAP_HALF_SIZE } from '@browser-tdm/shared';
import {
  createAsphaltPBR,
  createPlasterBrickPBR,
  createPBRTextureSet,
  createRockPBR,
  createRustedSteelPBR,
  createWeatheredConcretePBR,
  createWoodPlankPBR,
  hash2D,
  tileableFbm
} from './PBRTextures';
import {
  BRIDGE_HALF_LENGTH,
  getBridgeDeckY,
  getRiverCenterZ,
  getRiverHalfWidth,
  getRoadCenterX,
  Terrain,
  WATER_LEVEL
} from './Terrain';

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export interface MapBuildResult {
  grassMesh: THREE.InstancedMesh;
  reedMesh: THREE.InstancedMesh;
  treeCanopies: THREE.InstancedMesh[];
  maxGrassCount: number;
  maxReedCount: number;
  update: (elapsedTime: number, cameraPos?: THREE.Vector3) => void;
  setQuality: (opts: { grassMaxDist: number; castTreeCrownShadows: boolean; grassReceiveShadow: boolean }) => void;
  setFoliageVisible: (visible: boolean) => void;
}

/**
 * Populates the 400m x 400m island with realistic PUBG-style assets:
 * - Centerpiece Erangel-style Steel Warren Truss Bridge over the meandering river
 * - Abandoned military vehicles, Jersey barriers, sandbags, & watchtower
 * - Secondary wooden footbridge & riverside boat dock
 * - Alpha-tested wind-swaying grass, river reeds, layered pines, broadleaf trees & palms
 * - Enterable brick/plaster village houses, corrugated containers, & distant horizon peaks
 *
 * Optimizes static draw calls by merging geometries per material via mergeGeometries.
 */
export class MapBuilder {
  public static build(terrain: Terrain): MapBuildResult {
    const rand = seededRandom(42069);
    const windUniforms: Array<{ value: number }> = [];
    const cameraUniform = { value: new THREE.Vector3() };
    const grassDistUniform = { value: 95 };

    this.buildMainBridge(terrain);
    this.buildRiverCrossingsAndDock(terrain);
    const treeCanopies = this.buildInstancedTrees(terrain, rand, windUniforms);
    const { grassMesh, reedMesh, maxGrassCount, maxReedCount } = this.buildInstancedGrassAndReeds(
      terrain,
      rand,
      windUniforms,
      cameraUniform,
      grassDistUniform
    );
    this.buildVillageBuildings(terrain);
    this.buildWatchtower(terrain, -12.5, -45.5);
    this.buildShippingContainers(terrain);
    this.buildBridgeCheckpointsAndRocks(terrain, rand);
    this.buildDistantHorizon(terrain);

    // Batch static meshes per material to drastically reduce WebGL draw calls on low-end GPUs
    this.mergeStaticGroup(terrain.bridgeGroup);
    this.mergeStaticGroup(terrain.propGroup, new Set<THREE.Object3D>([terrain.bridgeGroup]));

    return {
      grassMesh,
      reedMesh,
      treeCanopies,
      maxGrassCount,
      maxReedCount,
      update: (elapsedTime: number, cameraPos?: THREE.Vector3) => {
        for (const u of windUniforms) {
          u.value = elapsedTime;
        }
        if (cameraPos) {
          cameraUniform.value.copy(cameraPos);
        }
      },
      setQuality: ({ grassMaxDist, castTreeCrownShadows, grassReceiveShadow }) => {
        grassDistUniform.value = grassMaxDist;
        grassMesh.receiveShadow = grassReceiveShadow;
        reedMesh.receiveShadow = grassReceiveShadow;
        for (const canopy of treeCanopies) {
          canopy.castShadow = castTreeCrownShadows;
        }
      },
      setFoliageVisible: (visible: boolean) => {
        grassMesh.visible = visible;
        reedMesh.visible = visible;
      }
    };
  }

  private static mergeStaticGroup(
    targetGroup: THREE.Group,
    skipRoots: Set<THREE.Object3D> = new Set()
  ): void {
    targetGroup.updateMatrixWorld(true);
    const invGroupMatrix = targetGroup.matrixWorld.clone().invert();
    const toRemove: THREE.Object3D[] = [];
    const batches = new Map<
      string,
      { mat: THREE.Material; castShadow: boolean; receiveShadow: boolean; geos: THREE.BufferGeometry[] }
    >();

    const visit = (obj: THREE.Object3D) => {
      if (skipRoots.has(obj)) return;
      if (obj instanceof THREE.InstancedMesh) return;

      if (obj instanceof THREE.Mesh && !Array.isArray(obj.material)) {
        const mat = obj.material;
        const geo = obj.geometry;
        if (geo && geo.attributes.position && geo.attributes.normal && geo.attributes.uv) {
          const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
          const localMat = invGroupMatrix.clone().multiply(obj.matrixWorld);
          nonIdx.applyMatrix4(localMat);
          // Strip extra attributes like tangent/color if inconsistent across primitives
          for (const attr of Object.keys(nonIdx.attributes)) {
            if (attr !== 'position' && attr !== 'normal' && attr !== 'uv') {
              nonIdx.deleteAttribute(attr);
            }
          }

          const key = `${mat.uuid}|${obj.castShadow ? 1 : 0}|${obj.receiveShadow ? 1 : 0}`;
          let batch = batches.get(key);
          if (!batch) {
            batch = { mat, castShadow: obj.castShadow, receiveShadow: obj.receiveShadow, geos: [] };
            batches.set(key, batch);
          }
          batch.geos.push(nonIdx);
          toRemove.push(obj);
          return;
        }
      }

      for (const child of obj.children) {
        visit(child);
      }
    };

    for (const child of [...targetGroup.children]) {
      visit(child);
    }

    for (const mesh of toRemove) {
      mesh.parent?.remove(mesh);
      if (mesh instanceof THREE.Mesh) {
        mesh.geometry.dispose();
      }
    }

    // Remove empty sub-groups left behind
    for (const child of [...targetGroup.children]) {
      if (!skipRoots.has(child) && child instanceof THREE.Group && child.children.length === 0) {
        targetGroup.remove(child);
      }
    }

    for (const batch of batches.values()) {
      if (batch.geos.length === 0) continue;
      const merged = mergeGeometries(batch.geos, false);
      for (const g of batch.geos) g.dispose();
      if (!merged) continue;
      const mergedMesh = new THREE.Mesh(merged, batch.mat);
      mergedMesh.castShadow = batch.castShadow;
      mergedMesh.receiveShadow = batch.receiveShadow;
      targetGroup.add(mergedMesh);
    }
  }

  private static applyWindSway(
    material: THREE.MeshStandardMaterial,
    windUniforms: Array<{ value: number }>,
    swayAmount: number,
    heightFactor = 1.0,
    cameraUniform?: { value: THREE.Vector3 },
    maxDistUniform?: { value: number }
  ): void {
    const timeUniform = { value: 0 };
    windUniforms.push(timeUniform);

    material.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = timeUniform;
      if (cameraUniform && maxDistUniform) {
        shader.uniforms.uCameraPos = cameraUniform;
        shader.uniforms.uMaxDist = maxDistUniform;
      }

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uWindTime;
          ${cameraUniform ? 'uniform vec3 uCameraPos;\nuniform float uMaxDist;' : ''}`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float wFactor = max(0.0, transformed.y) * ${heightFactor.toFixed(3)};
          vec3 instPos = vec3(0.0);
          #ifdef USE_INSTANCING
            instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #endif
          ${
            cameraUniform
              ? 'if (distance(instPos, uCameraPos) > uMaxDist) { transformed *= 0.0; }'
              : ''
          }
          float gust = sin(uWindTime * 1.85 + instPos.x * 0.27 + instPos.z * 0.21)
                     + 0.45 * cos(uWindTime * 3.1 + instPos.x * 0.65);
          transformed.x += gust * wFactor * ${swayAmount.toFixed(4)};
          transformed.z += cos(uWindTime * 1.45 + instPos.z * 0.31) * wFactor * ${(swayAmount * 0.65).toFixed(4)};`
        );
    };
  }

  private static addCollider(
    terrain: Terrain,
    cx: number,
    minY: number,
    cz: number,
    w: number,
    h: number,
    d: number
  ): void {
    terrain.colliders.push({
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minY,
      maxY: minY + h,
      minZ: cz - d / 2,
      maxZ: cz + d / 2
    });
  }

  /**
   * Builds the centerpiece 73m PUBG Erangel-style Steel Warren Truss Bridge
   * spanning Z = -36.5 to +36.5 across the central river channel.
   */
  private static buildMainBridge(terrain: Terrain): void {
    const steelPBR = createRustedSteelPBR([64, 86, 102], 2, 4);
    const steelMat = new THREE.MeshStandardMaterial({
      map: steelPBR.map,
      normalMap: steelPBR.normalMap,
      roughnessMap: steelPBR.roughnessMap,
      metalness: 0.62,
      roughness: 0.72
    });

    const darkSteelPBR = createRustedSteelPBR([44, 52, 60], 1, 2);
    const darkSteelMat = new THREE.MeshStandardMaterial({
      map: darkSteelPBR.map,
      normalMap: darkSteelPBR.normalMap,
      roughnessMap: darkSteelPBR.roughnessMap,
      metalness: 0.68,
      roughness: 0.65
    });

    const concretePBR = createWeatheredConcretePBR(3, 6, 0.96);
    const concreteMat = new THREE.MeshStandardMaterial({
      map: concretePBR.map,
      normalMap: concretePBR.normalMap,
      roughnessMap: concretePBR.roughnessMap,
      roughness: 0.88,
      metalness: 0.04
    });

    const wetConcretePBR = createWeatheredConcretePBR(2, 2, 0.58);
    const wetConcreteMat = new THREE.MeshStandardMaterial({
      map: wetConcretePBR.map,
      normalMap: wetConcretePBR.normalMap,
      roughnessMap: wetConcretePBR.roughnessMap,
      roughness: 0.36,
      metalness: 0.06
    });

    const asphaltPBR = createAsphaltPBR(2, 14);
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltPBR.map,
      normalMap: asphaltPBR.normalMap,
      roughnessMap: asphaltPBR.roughnessMap,
      roughness: 0.82,
      metalness: 0.03
    });

    const yellowLineMat = new THREE.MeshStandardMaterial({ color: 0xc29327, roughness: 0.85 });
    const whiteLineMat = new THREE.MeshStandardMaterial({ color: 0xbcbab2, roughness: 0.85 });

    const group = terrain.bridgeGroup;

    // 1. Cambered Bridge Roadway Deck, Sidewalks & Steel Girder Sub-frame
    const deckSegs = 24;
    const totalLen = BRIDGE_HALF_LENGTH * 2;
    const segLen = totalLen / deckSegs;

    for (let i = 0; i < deckSegs; i++) {
      const z0 = -BRIDGE_HALF_LENGTH + i * segLen;
      const z1 = z0 + segLen;
      const zMid = (z0 + z1) * 0.5;
      const y0 = getBridgeDeckY(z0);
      const y1 = getBridgeDeckY(z1);
      const yMid = (y0 + y1) * 0.5;
      const tilt = Math.atan2(y1 - y0, segLen);

      // Structural concrete/asphalt deck slab
      const deckSlab = new THREE.Mesh(new THREE.BoxGeometry(8.9, 0.42, segLen + 0.06), roadMat);
      deckSlab.position.set(0, yMid - 0.21, zMid);
      deckSlab.rotation.x = -tilt;
      deckSlab.castShadow = true;
      deckSlab.receiveShadow = true;
      group.add(deckSlab);

      // Yellow double center lines
      for (const lx of [-0.14, 0.14]) {
        const line = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.015, segLen + 0.02), yellowLineMat);
        line.position.set(lx, yMid + 0.008, zMid);
        line.rotation.x = -tilt;
        line.receiveShadow = true;
        group.add(line);
      }

      // White edge lines
      for (const sx of [-4.05, 4.05]) {
        const edgeLine = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.015, segLen + 0.02), whiteLineMat);
        edgeLine.position.set(sx, yMid + 0.008, zMid);
        edgeLine.rotation.x = -tilt;
        edgeLine.receiveShadow = true;
        group.add(edgeLine);
      }

      // Raised concrete pedestrian sidewalks on left and right
      for (const side of [-1, 1]) {
        const sw = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.64, segLen + 0.06), concreteMat);
        sw.position.set(side * 5.02, yMid - 0.1, zMid);
        sw.rotation.x = -tilt;
        sw.castShadow = true;
        sw.receiveShadow = true;
        group.add(sw);
      }

      // Longitudinal under-deck steel I-beams
      for (const bx of [-4.8, -2.4, 0, 2.4, 4.8]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.55, segLen + 0.04), darkSteelMat);
        beam.position.set(bx, yMid - 0.68, zMid);
        beam.rotation.x = -tilt;
        beam.castShadow = true;
        group.add(beam);
      }
    }

    // 2. Massive Concrete Bank Abutments (Z = +/-35.2) + Wing Walls
    for (const zSign of [-1, 1]) {
      const az = zSign * 35.3;
      const abutment = new THREE.Mesh(new THREE.BoxGeometry(11.8, 7.6, 2.8), concreteMat);
      abutment.position.set(0, 1.55, az);
      abutment.castShadow = true;
      abutment.receiveShadow = true;
      group.add(abutment);
      this.addCollider(terrain, 0, -2.5, az, 11.8, 7.6, 2.8);

      // Angled concrete wing walls anchoring into riverbanks
      for (const xSign of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(0.9, 5.8, 4.6), concreteMat);
        wing.position.set(xSign * 6.5, 1.8, az + zSign * 1.4);
        wing.rotation.y = xSign * zSign * 0.38;
        wing.castShadow = true;
        wing.receiveShadow = true;
        group.add(wing);
      }
    }

    // 3. Heavy Octagonal Concrete River Piers (Z = +/-15) with waterline moss collars
    for (const pz of [-15, 15]) {
      const deckY = getBridgeDeckY(pz);
      for (const px of [-4.6, 4.6]) {
        const pierH = deckY - 0.8 + 3.4;
        const pier = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.15, pierH, 8), concreteMat);
        pier.position.set(px, -3.4 + pierH / 2, pz);
        pier.castShadow = true;
        pier.receiveShadow = true;
        group.add(pier);

        // Dark wet concrete collar at waterline
        const collar = new THREE.Mesh(new THREE.CylinderGeometry(1.18, 1.24, 1.2, 8), wetConcreteMat);
        collar.position.set(px, WATER_LEVEL + 0.12, pz);
        collar.receiveShadow = true;
        group.add(collar);

        this.addCollider(terrain, px, -3.5, pz, 2.1, pierH, 2.1);
      }

      // Pier cross-cap beam supporting the deck girders
      const cap = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.85, 1.75), concreteMat);
      cap.position.set(0, deckY - 1.15, pz);
      cap.castShadow = true;
      cap.receiveShadow = true;
      group.add(cap);
    }

    // 4. Iconic PUBG Steel Warren Truss Superstructure (12 bays along Z = -36 .. +36)
    const numBays = 12;
    const bayLen = 6.0;
    const startZ = -36.0;
    const trussH = 5.95;

    const addBeamBetween = (
      p1: THREE.Vector3,
      p2: THREE.Vector3,
      thicknessX: number,
      thicknessY: number,
      mat: THREE.Material
    ) => {
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(thicknessX, thicknessY, len), mat);
      mesh.position.copy(p1).addScaledVector(dir, 0.5);
      mesh.lookAt(p2);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    };

    for (let i = 0; i <= numBays; i++) {
      const z = startZ + i * bayLen;
      const deckY = getBridgeDeckY(z) + 0.22;
      // Taper portal height gracefully on end portals like real steel truss bridges
      const localH = i === 0 || i === numBays ? trussH - 0.45 : trussH;

      for (const side of [-1, 1]) {
        const tx = side * 5.36;
        // Vertical steel H-column
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.36, localH, 0.36), steelMat);
        col.position.set(tx, deckY + localH / 2, z);
        col.castShadow = true;
        col.receiveShadow = true;
        group.add(col);
        this.addCollider(terrain, tx, deckY, z, 0.42, localH, 0.42);

        // Steel gusset plates at bottom & top joints
        const gusset = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.65, 0.65), darkSteelMat);
        gusset.position.set(tx, deckY + 0.35, z);
        group.add(gusset);
      }

      // Overhead portal cross-girder + knee braces
      const topY = deckY + localH;
      const portalBeam = new THREE.Mesh(new THREE.BoxGeometry(11.1, 0.38, 0.38), steelMat);
      portalBeam.position.set(0, topY, z);
      portalBeam.castShadow = true;
      group.add(portalBeam);

      for (const side of [-1, 1]) {
        addBeamBetween(
          new THREE.Vector3(side * 5.36, topY - 1.15, z),
          new THREE.Vector3(side * 3.9, topY, z),
          0.16,
          0.16,
          darkSteelMat
        );
      }

      if (i < numBays) {
        const zNext = z + bayLen;
        const deckYNext = getBridgeDeckY(zNext) + 0.22;
        const nextH = i + 1 === numBays ? trussH - 0.45 : trussH;
        const topYNext = deckYNext + nextH;

        for (const side of [-1, 1]) {
          const tx = side * 5.36;
          // Top chord connecting bays
          addBeamBetween(
            new THREE.Vector3(tx, topY, z),
            new THREE.Vector3(tx, topYNext, zNext),
            0.34,
            0.34,
            steelMat
          );

          // Alternating Warren diagonal cross-bracing
          if (i % 2 === 0) {
            addBeamBetween(
              new THREE.Vector3(tx, deckY + 0.15, z),
              new THREE.Vector3(tx, topYNext - 0.1, zNext),
              0.24,
              0.24,
              steelMat
            );
          } else {
            addBeamBetween(
              new THREE.Vector3(tx, topY - 0.1, z),
              new THREE.Vector3(tx, deckYNext + 0.15, zNext),
              0.24,
              0.24,
              steelMat
            );
          }

          // Side pedestrian guardrails (waist height ~1.02m)
          const railMidZ = (z + zNext) * 0.5;
          const railY = (deckY + deckYNext) * 0.5;
          for (const ry of [0.46, 0.92]) {
            const rail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, bayLen), darkSteelMat);
            rail.position.set(tx, railY + ry, railMidZ);
            rail.castShadow = true;
            group.add(rail);
          }
          // Continuous waist-height barrier collider so players can still vault/jump over into water
          this.addCollider(terrain, tx, railY, railMidZ, 0.25, 1.0, bayLen);
        }

        // Overhead diagonal X-bracing between portals
        addBeamBetween(
          new THREE.Vector3(-5.25, topY, z),
          new THREE.Vector3(5.25, topYNext, zNext),
          0.16,
          0.16,
          darkSteelMat
        );
        addBeamBetween(
          new THREE.Vector3(5.25, topY, z),
          new THREE.Vector3(-5.25, topYNext, zNext),
          0.16,
          0.16,
          darkSteelMat
        );
      }
    }

    // 5. Bridge Streetlight Poles (every 18m along sidewalks)
    const lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0xffd28a,
      emissiveIntensity: 0.35,
      roughness: 0.3
    });
    for (const lz of [-27, -9, 9, 27]) {
      const side = lz < 0 ? -1 : 1;
      const dy = getBridgeDeckY(lz) + 0.22;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 4.4, 8), darkSteelMat);
      pole.position.set(side * 4.85, dy + 2.2, lz);
      pole.castShadow = true;
      group.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.08), darkSteelMat);
      arm.position.set(side * 4.35, dy + 4.35, lz);
      group.add(arm);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.1, 0.22), lampBulbMat);
      head.position.set(side * 3.88, dy + 4.28, lz);
      group.add(head);
    }

    // 6. Bridge Tactical Cover: Abandoned Vehicles, Concrete Barriers, Sandbags & Crates
    this.buildWreckedVehicle(terrain, -2.1, getBridgeDeckY(-10.5), -10.5, 0.28, 'uaz');
    this.buildWreckedVehicle(terrain, 2.05, getBridgeDeckY(12.0), 12.0, -2.82, 'pickup');

    const bridgeBarriers: Array<[number, number, number]> = [
      [1.8, -24.5, 0.18],
      [-2.3, -21.0, -0.25],
      [2.4, -2.5, 0.32],
      [-1.9, 3.8, -0.15],
      [-2.1, 22.5, 0.22],
      [1.6, 26.5, -0.2]
    ];
    for (const [bx, bz, rotY] of bridgeBarriers) {
      this.buildJerseyBarrier(terrain, bx, getBridgeDeckY(bz), bz, rotY, concreteMat);
    }

    // Sandbag bunker stacks on the bridge sidewalks/lanes
    this.buildSandbagCluster(terrain, -3.5, getBridgeDeckY(-16.5), -16.5, 0.15);
    this.buildSandbagCluster(terrain, 3.4, getBridgeDeckY(18.5), 18.5, -0.2);

    terrain.propGroup.add(group);
  }

  /**
   * Builds a detailed PUBG-style abandoned vehicle (UAZ Jeep or Rusted Pickup) with collider.
   */
  private static buildWreckedVehicle(
    terrain: Terrain,
    x: number,
    y: number,
    z: number,
    rotY: number,
    style: 'uaz' | 'pickup'
  ): void {
    const bodyPBR =
      style === 'uaz'
        ? createRustedSteelPBR([64, 76, 52], 2, 2)
        : createRustedSteelPBR([128, 52, 42], 2, 2);
    const bodyMat = new THREE.MeshStandardMaterial({
      map: bodyPBR.map,
      normalMap: bodyPBR.normalMap,
      roughnessMap: bodyPBR.roughnessMap,
      metalness: 0.45,
      roughness: 0.68
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x1e2022, metalness: 0.55, roughness: 0.72 });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.92 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.7, roughness: 0.45 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x1f2937,
      roughness: 0.18,
      metalness: 0.25,
      transparent: true,
      opacity: 0.7
    });

    const car = new THREE.Group();
    car.position.set(x, y, z);
    car.rotation.y = rotY;

    // Chassis & lower body
    const lower = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.72, 4.15), bodyMat);
    lower.position.y = 0.68;
    lower.castShadow = true;
    lower.receiveShadow = true;
    car.add(lower);

    // Cabin / roof
    const cabLen = style === 'uaz' ? 2.45 : 1.55;
    const cabZ = style === 'uaz' ? -0.45 : 0.15;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.72, cabLen), bodyMat);
    cabin.position.set(0, 1.38, cabZ);
    cabin.castShadow = true;
    cabin.receiveShadow = true;
    car.add(cabin);

    // Windshield frame
    const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.52, 0.08), glassMat);
    windshield.position.set(0, 1.32, cabZ + cabLen / 2 - 0.02);
    windshield.rotation.x = -0.25;
    car.add(windshield);

    // Front & rear bumpers
    for (const bz of [-2.12, 2.12]) {
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.18, 0.16), trimMat);
      bumper.position.set(0, 0.45, bz);
      bumper.castShadow = true;
      car.add(bumper);
    }

    // 4 wheels with rims (and spare tire on UAZ back)
    const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.26, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.28, 10);
    rimGeo.rotateZ(Math.PI / 2);

    for (const wx of [-0.94, 0.94]) {
      for (const wz of [-1.32, 1.32]) {
        const tire = new THREE.Mesh(wheelGeo, tireMat);
        tire.position.set(wx, 0.38, wz);
        tire.castShadow = true;
        const rim = new THREE.Mesh(rimGeo, rimMat);
        rim.position.copy(tire.position);
        car.add(tire, rim);
      }
    }

    if (style === 'uaz') {
      const spare = new THREE.Mesh(wheelGeo, tireMat);
      spare.rotation.y = Math.PI / 2;
      spare.position.set(0, 0.88, -2.16);
      spare.castShadow = true;
      car.add(spare);
    }

    terrain.propGroup.add(car);

    // Conservative rotated AABB approximation for smooth player collision
    const absCos = Math.abs(Math.cos(rotY));
    const absSin = Math.abs(Math.sin(rotY));
    const bw = 1.96 * absCos + 4.2 * absSin;
    const bd = 1.96 * absSin + 4.2 * absCos;
    this.addCollider(terrain, x, y, z, bw, 1.78, bd);
  }

  private static buildJerseyBarrier(
    terrain: Terrain,
    x: number,
    y: number,
    z: number,
    rotY: number,
    mat: THREE.Material
  ): void {
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotY;

    const base = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.32, 0.68), mat);
    base.position.y = 0.16;
    base.castShadow = true;
    base.receiveShadow = true;

    const top = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 0.34), mat);
    top.position.y = 0.68;
    top.castShadow = true;
    top.receiveShadow = true;

    group.add(base, top);
    terrain.propGroup.add(group);

    const absCos = Math.abs(Math.cos(rotY));
    const absSin = Math.abs(Math.sin(rotY));
    const bw = 2.6 * absCos + 0.68 * absSin;
    const bd = 2.6 * absSin + 0.68 * absCos;
    this.addCollider(terrain, x, y, z, bw, 1.04, bd);
  }

  private static buildSandbagCluster(
    terrain: Terrain,
    x: number,
    y: number,
    z: number,
    rotY: number
  ): void {
    const bagMat = new THREE.MeshStandardMaterial({ color: 0x9b896b, roughness: 0.94 });
    const group = new THREE.Group();
    group.position.set(x, y, z);
    group.rotation.y = rotY;

    const bagGeo = new THREE.CapsuleGeometry(0.14, 0.42, 4, 8);
    bagGeo.rotateZ(Math.PI / 2);

    for (let row = 0; row < 3; row++) {
      for (let col = -1; col <= 1; col++) {
        const bag = new THREE.Mesh(bagGeo, bagMat);
        bag.position.set(col * 0.64 + (row % 2) * 0.16, 0.14 + row * 0.24, 0);
        bag.castShadow = true;
        bag.receiveShadow = true;
        group.add(bag);
      }
    }

    terrain.propGroup.add(group);
    this.addCollider(terrain, x, y, z, 2.0, 0.85, 0.7);
  }

  /**
   * Builds a western wooden boat dock & rowboat and an eastern timber-steel footbridge
   * so players have authentic riverside landmarks and flanking river crossings.
   */
  private static buildRiverCrossingsAndDock(terrain: Terrain): void {
    const woodPBR = createWoodPlankPBR(2, 4);
    const woodMat = new THREE.MeshStandardMaterial({
      map: woodPBR.map,
      normalMap: woodPBR.normalMap,
      roughnessMap: woodPBR.roughnessMap,
      roughness: 0.86
    });
    const steelPBR = createRustedSteelPBR([72, 68, 62], 1, 2);
    const steelMat = new THREE.MeshStandardMaterial({
      map: steelPBR.map,
      normalMap: steelPBR.normalMap,
      roughnessMap: steelPBR.roughnessMap,
      metalness: 0.55,
      roughness: 0.75
    });

    // 1. West Riverbank Boat Dock (x = -76)
    const dockX = -76;
    const dockEndZ = getRiverCenterZ(dockX) + 12.5;
    const dockStartZ = getRiverCenterZ(dockX) + 25.5;
    const dockLen = dockStartZ - dockEndZ;
    const dockMidZ = (dockStartZ + dockEndZ) * 0.5;
    const dockY = 0.75;

    const dockDeck = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.22, dockLen), woodMat);
    dockDeck.position.set(dockX, dockY - 0.11, dockMidZ);
    dockDeck.castShadow = true;
    dockDeck.receiveShadow = true;
    terrain.propGroup.add(dockDeck);

    terrain.walkableSurfaces.push({
      minX: dockX - 1.6,
      maxX: dockX + 1.6,
      minZ: dockEndZ,
      maxZ: dockStartZ,
      getY: () => dockY
    });

    for (let pz = dockEndZ + 0.6; pz <= dockStartZ - 0.6; pz += 3.0) {
      for (const px of [dockX - 1.35, dockX + 1.35]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 3.2, 8), woodMat);
        post.position.set(px, -0.35, pz);
        post.castShadow = true;
        terrain.propGroup.add(post);
      }
    }

    // Wooden rowboat moored beside the dock
    const boat = new THREE.Group();
    boat.position.set(dockX + 3.2, WATER_LEVEL + 0.1, dockEndZ + 2.2);
    boat.rotation.y = 0.35;
    const hull = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.45, 4.2), woodMat);
    hull.castShadow = true;
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.08, 0.45), woodMat);
    bench.position.y = 0.22;
    boat.add(hull, bench);
    terrain.propGroup.add(boat);

    // 2. East Rustic Timber-and-Steel Footbridge (x = 92)
    const fbX = 92;
    const fbCenterZ = getRiverCenterZ(fbX);
    const fbHalfLen = 25;
    const fbDeckY = 1.95;

    const fbDeck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.28, fbHalfLen * 2), woodMat);
    fbDeck.position.set(fbX, fbDeckY - 0.14, fbCenterZ);
    fbDeck.castShadow = true;
    fbDeck.receiveShadow = true;
    terrain.propGroup.add(fbDeck);

    terrain.walkableSurfaces.push({
      minX: fbX - 1.7,
      maxX: fbX + 1.7,
      minZ: fbCenterZ - fbHalfLen,
      maxZ: fbCenterZ + fbHalfLen,
      getY: () => fbDeckY
    });

    for (let pz = fbCenterZ - fbHalfLen + 1; pz <= fbCenterZ + fbHalfLen - 1; pz += 4.8) {
      for (const px of [fbX - 1.55, fbX + 1.55]) {
        const piling = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 5.2, 8), steelMat);
        piling.position.set(px, 0.2, pz);
        piling.castShadow = true;
        terrain.propGroup.add(piling);
      }
    }
    for (const px of [fbX - 1.55, fbX + 1.55]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, fbHalfLen * 2), steelMat);
      rail.position.set(px, fbDeckY + 0.92, fbCenterZ);
      rail.castShadow = true;
      terrain.propGroup.add(rail);
    }
  }

  /**
   * Alpha-tested grass blade tufts and riverbank reed clumps with wind sway.
   */
  private static buildInstancedGrassAndReeds(
    terrain: Terrain,
    rand: () => number,
    windUniforms: Array<{ value: number }>,
    cameraUniform: { value: THREE.Vector3 },
    grassDistUniform: { value: number }
  ): {
    grassMesh: THREE.InstancedMesh;
    reedMesh: THREE.InstancedMesh;
    maxGrassCount: number;
    maxReedCount: number;
  } {
    // 1. Crisp Alpha-Cutout Grass Blade Clump Texture
    const grassTex = this.createGrassBladeTexture(256, false);
    const grassGeo = this.createCrossedClumpGeometry(0.95, 0.72, 3);
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex,
      alphaTest: 0.38,
      side: THREE.DoubleSide,
      roughness: 0.85,
      metalness: 0.0
    });
    this.applyWindSway(grassMat, windUniforms, 0.14, 1.15, cameraUniform, grassDistUniform);

    const grassCount = 6000;
    const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
    grassMesh.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    let placedGrass = 0;

    for (let i = 0; i < grassCount * 3 && placedGrass < grassCount; i++) {
      // Concentrate more grass closer to riverbanks & playable middle valley
      const bias = rand() < 0.6 ? 0.56 : 1.0;
      const x = (rand() * 2 - 1) * (MAP_HALF_SIZE - 20) * bias;
      const z = (rand() * 2 - 1) * (MAP_HALF_SIZE - 20) * bias;

      if (terrain.getRoadFactor(x, z) > 0.22) continue;
      if (Math.abs(x) < 12 && Math.abs(z) < 55) continue;

      const y = terrain.getHeightAt(x, z);
      if (y < 0.85 || y > 12.0) continue;

      dummy.position.set(x, y - 0.04, z);
      dummy.rotation.set((rand() - 0.5) * 0.16, rand() * Math.PI * 2, (rand() - 0.5) * 0.16);
      const s = 0.72 + rand() * 0.75;
      dummy.scale.set(s, s * (0.75 + rand() * 0.55), s);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placedGrass, dummy.matrix);

      // Subtle dry/lush variation matching Erangel fields
      const dry = Math.max(0, (y - 6.0) / 6.0) * 0.45 + rand() * 0.3;
      tint.setRGB(0.72 + dry * 0.35, 0.88 - dry * 0.14, 0.55 - dry * 0.12);
      grassMesh.setColorAt(placedGrass, tint);
      placedGrass++;
    }
    grassMesh.count = placedGrass;
    grassMesh.instanceMatrix.needsUpdate = true;
    if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
    terrain.propGroup.add(grassMesh);

    // 2. Tall Riverbank Reeds & Cattails along the water edges
    const reedTex = this.createGrassBladeTexture(256, true);
    const reedGeo = this.createCrossedClumpGeometry(1.15, 1.55, 3);
    const reedMat = new THREE.MeshStandardMaterial({
      map: reedTex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.82
    });
    this.applyWindSway(reedMat, windUniforms, 0.2, 0.78, cameraUniform, grassDistUniform);

    const reedCount = 900;
    const reedMesh = new THREE.InstancedMesh(reedGeo, reedMat, reedCount);
    let placedReeds = 0;

    for (let i = 0; i < reedCount * 5 && placedReeds < reedCount; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF_SIZE - 18);
      if (Math.abs(x) < 12) continue; // keep right beside bridge piers clean
      const side = rand() < 0.5 ? -1 : 1;
      const z = getRiverCenterZ(x) + side * (getRiverHalfWidth(x) - 1.5 + (rand() - 0.5) * 4.5);
      const y = terrain.getHeightAt(x, z);
      if (y < -0.22 || y > 1.25) continue;

      dummy.position.set(x, y - 0.06, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const s = 0.8 + rand() * 0.7;
      dummy.scale.set(s, s * (0.85 + rand() * 0.5), s);
      dummy.updateMatrix();
      reedMesh.setMatrixAt(placedReeds, dummy.matrix);

      tint.setRGB(0.75 + rand() * 0.2, 0.85 + rand() * 0.15, 0.55);
      reedMesh.setColorAt(placedReeds, tint);
      placedReeds++;
    }
    reedMesh.count = placedReeds;
    reedMesh.instanceMatrix.needsUpdate = true;
    if (reedMesh.instanceColor) reedMesh.instanceColor.needsUpdate = true;
    terrain.propGroup.add(reedMesh);

    return { grassMesh, reedMesh, maxGrassCount: placedGrass, maxReedCount: placedReeds };
  }

  private static createCrossedClumpGeometry(width: number, height: number, planes: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    for (let p = 0; p < planes; p++) {
      const angle = (p * Math.PI) / planes;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const hw = width * 0.5;
      const baseIdx = p * 4;

      positions.push(
        -hw * ca, 0, -hw * sa,
        hw * ca, 0, hw * sa,
        hw * ca, height, hw * sa,
        -hw * ca, height, -hw * sa
      );
      for (let k = 0; k < 4; k++) normals.push(0, 1, 0);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
      indices.push(baseIdx, baseIdx + 1, baseIdx + 2, baseIdx, baseIdx + 2, baseIdx + 3);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private static createGrassBladeTexture(size: number, tallReeds: boolean): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    const bladeCount = tallReeds ? 18 : 34;
    for (let i = 0; i < bladeCount; i++) {
      const t = i / bladeCount;
      const baseX = size * (0.14 + t * 0.72 + (hash2D(i, 7) - 0.5) * 0.08);
      const tipX = baseX + (hash2D(i, 19) - 0.5) * size * 0.34;
      const tipY = size * (tallReeds ? 0.05 + hash2D(i, 31) * 0.25 : 0.12 + hash2D(i, 31) * 0.38);
      const ctrlX = (baseX + tipX) * 0.5 + (hash2D(i, 43) - 0.5) * size * 0.12;
      const ctrlY = (size + tipY) * 0.5;
      const w = tallReeds ? 4.5 : 6.0;

      const grad = ctx.createLinearGradient(baseX, size, tipX, tipY);
      if (tallReeds) {
        grad.addColorStop(0, '#2a3e1a');
        grad.addColorStop(0.65, '#4d6b2b');
        grad.addColorStop(1, '#85823b');
      } else {
        grad.addColorStop(0, '#1e3514');
        grad.addColorStop(0.55, '#3b6423');
        grad.addColorStop(1, '#75913b');
      }

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(baseX - w, size);
      ctx.quadraticCurveTo(ctrlX - w * 0.3, ctrlY, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX + w * 0.3, ctrlY, baseX + w, size);
      ctx.closePath();
      ctx.fill();

      if (tallReeds && i % 4 === 0) {
        ctx.fillStyle = '#4c3222';
        ctx.beginPath();
        ctx.ellipse(tipX, tipY + 18, 4.5, 16, (tipX - baseX) * 0.004, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private static createPineBoughTexture(size = 256): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    // Central woody branch stem
    ctx.strokeStyle = '#3b281c';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size);
    ctx.lineTo(size * 0.5, size * 0.14);
    ctx.stroke();

    // Dense radiating conifer needle sprays
    for (let y = size * 0.94; y > size * 0.1; y -= 5) {
      const progress = 1 - y / size;
      const spread = (1 - progress * 0.72) * size * 0.44;
      for (const side of [-1, 1]) {
        for (let k = 0; k < 4; k++) {
          const bx = size * 0.5 + side * spread * (0.25 + k * 0.25);
          const by = y - k * 7 - hash2D(Math.round(y), k + (side > 0 ? 10 : 0)) * 10;
          ctx.strokeStyle = k % 2 === 0 ? '#1d4421' : '#2a5829';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(size * 0.5, y);
          ctx.lineTo(bx, by);
          ctx.stroke();

          // Fine needle tufts
          for (let n = 0; n < 5; n++) {
            const nx = THREE.MathUtils.lerp(size * 0.5, bx, n / 5);
            const ny = THREE.MathUtils.lerp(y, by, n / 5);
            ctx.strokeStyle = n > 2 ? '#346a31' : '#18361b';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(nx, ny);
            ctx.lineTo(nx + side * 12, ny - 10);
            ctx.stroke();
          }
        }
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private static createBroadleafCanopyTexture(size = 256): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);

    const cx = size * 0.5;
    const cy = size * 0.5;
    for (let i = 0; i < 160; i++) {
      const a = hash2D(i, 3) * Math.PI * 2;
      const r = Math.sqrt(hash2D(i, 9)) * size * 0.36;
      const lx = cx + Math.cos(a) * r;
      const ly = cy + Math.sin(a) * r;
      const rx = 10 + hash2D(i, 15) * 14;
      const ry = 7 + hash2D(i, 21) * 9;
      const shade = hash2D(i, 27);
      ctx.fillStyle = shade < 0.33 ? '#244a1e' : shade < 0.7 ? '#346126' : '#4a7a2e';
      ctx.beginPath();
      ctx.ellipse(lx, ly, rx, ry, a, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private static createPineCrownGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    let vOffset = 0;
    const tiers = [
      { y: 2.8, r: 2.35, h: 2.1, cards: 6 },
      { y: 4.1, r: 1.9, h: 1.9, cards: 6 },
      { y: 5.3, r: 1.45, h: 1.7, cards: 5 },
      { y: 6.4, r: 0.95, h: 1.4, cards: 4 }
    ];

    for (const tier of tiers) {
      for (let c = 0; c < tier.cards; c++) {
        const angle = (c / tier.cards) * Math.PI * 2 + tier.y * 0.7;
        const ca = Math.cos(angle);
        const sa = Math.sin(angle);
        const w = tier.r * 0.72;

        // Angled conical bough card radiating outward and sloping down
        const p0 = [0 - sa * w, tier.y + tier.h * 0.5, 0 + ca * w];
        const p1 = [0 + sa * w, tier.y + tier.h * 0.5, 0 - ca * w];
        const p2 = [ca * tier.r + sa * w * 0.55, tier.y - 0.35, sa * tier.r - ca * w * 0.55];
        const p3 = [ca * tier.r - sa * w * 0.55, tier.y - 0.35, sa * tier.r + ca * w * 0.55];

        positions.push(...p3, ...p2, ...p1, ...p0);
        for (let k = 0; k < 4; k++) normals.push(ca * 0.4, 0.88, sa * 0.4);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
        vOffset += 4;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private static createBroadleafCrownGeometry(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    let vOffset = 0;

    const clusters = [
      { x: 0, y: 4.5, z: 0, s: 2.3 },
      { x: 1.0, y: 3.9, z: 0.7, s: 1.85 },
      { x: -1.0, y: 4.0, z: -0.6, s: 1.85 },
      { x: 0.4, y: 4.1, z: -1.0, s: 1.75 }
    ];

    for (const cl of clusters) {
      for (let p = 0; p < 3; p++) {
        const a = (p * Math.PI) / 3 + cl.x;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const r = cl.s;
        positions.push(
          cl.x - r * ca, cl.y - r * 0.7, cl.z - r * sa,
          cl.x + r * ca, cl.y - r * 0.7, cl.z + r * sa,
          cl.x + r * ca, cl.y + r * 0.7, cl.z + r * sa,
          cl.x - r * ca, cl.y + r * 0.7, cl.z - r * sa
        );
        for (let k = 0; k < 4; k++) normals.push(0, 1, 0);
        uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
        indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
        vOffset += 4;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    return geo;
  }

  private static buildInstancedTrees(
    terrain: Terrain,
    rand: () => number,
    windUniforms: Array<{ value: number }>
  ): THREE.InstancedMesh[] {
    const canopies: THREE.InstancedMesh[] = [];
    const maxTrees = 300;
    const pinePositions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
    const broadleafPositions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
    const palmPositions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];

    for (let i = 0; i < maxTrees * 3 && pinePositions.length + broadleafPositions.length + palmPositions.length < maxTrees; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF_SIZE - 18);
      const z = (rand() * 2 - 1) * (MAP_HALF_SIZE - 18);

      if (terrain.getRoadFactor(x, z) > 0.2) continue;
      // Keep main bridge corridor and compound footprints clear
      if (Math.abs(x) < 15 && Math.abs(z) < 58) continue;

      const y = terrain.getHeightAt(x, z);
      if (y < 0.9 || y > 16.5) continue;

      const dRiver = terrain.getRiverDistance(x, z);
      const scale = 0.85 + rand() * 0.6;
      const rot = rand() * Math.PI * 2;

      if (y < 2.2 && dRiver > 35) {
        palmPositions.push({ x, y, z, scale, rot });
      } else if (dRiver < 36) {
        broadleafPositions.push({ x, y, z, scale, rot });
      } else {
        pinePositions.push({ x, y, z, scale, rot });
      }
    }

    const barkPBR = createPBRTextureSet(
      128,
      2,
      4,
      (x, y) => {
        const u = x / 128;
        const v = y / 128;
        const streak = tileableFbm(u * 6, v * 1.5, 4.1);
        const h = streak * 0.7 + hash2D(x, y) * 0.25;
        return { r: 62 + h * 34, g: 44 + h * 26, b: 32 + h * 20, h, rough: 0.92 };
      },
      2.6
    );
    const barkMat = new THREE.MeshStandardMaterial({
      map: barkPBR.map,
      normalMap: barkPBR.normalMap,
      roughnessMap: barkPBR.roughnessMap,
      roughness: 0.94
    });

    // 1. Alpha-tested Erangel Pine Trees
    if (pinePositions.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.11, 0.34, 6.2, 9);
      trunkGeo.translate(0, 3.1, 0);
      const crownGeo = this.createPineCrownGeometry();
      const pineTex = this.createPineBoughTexture(256);
      const pineLeafMat = new THREE.MeshStandardMaterial({
        map: pineTex,
        alphaTest: 0.36,
        side: THREE.DoubleSide,
        roughness: 0.86
      });
      this.applyWindSway(pineLeafMat, windUniforms, 0.055, 0.25);

      const trunks = new THREE.InstancedMesh(trunkGeo, barkMat, pinePositions.length);
      const crowns = new THREE.InstancedMesh(crownGeo, pineLeafMat, pinePositions.length);
      trunks.castShadow = true;
      trunks.receiveShadow = true;
      crowns.castShadow = true;
      crowns.receiveShadow = true;

      const dummy = new THREE.Object3D();
      pinePositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y - 0.1, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);
        crowns.setMatrixAt(idx, dummy.matrix);

        this.addCollider(terrain, p.x, p.y, p.z, 0.56 * p.scale, 4.0 * p.scale, 0.56 * p.scale);
      });

      terrain.propGroup.add(trunks, crowns);
      canopies.push(crowns);
    }

    // 2. Lush Riverside Broadleaf Trees
    if (broadleafPositions.length > 0) {
      const trunkGeo = new THREE.CylinderGeometry(0.14, 0.32, 3.8, 9);
      trunkGeo.translate(0, 1.9, 0);
      const crownGeo = this.createBroadleafCrownGeometry();
      const leafTex = this.createBroadleafCanopyTexture(256);
      const leafMat = new THREE.MeshStandardMaterial({
        map: leafTex,
        alphaTest: 0.38,
        side: THREE.DoubleSide,
        roughness: 0.84
      });
      this.applyWindSway(leafMat, windUniforms, 0.065, 0.22);

      const trunks = new THREE.InstancedMesh(trunkGeo, barkMat, broadleafPositions.length);
      const crowns = new THREE.InstancedMesh(crownGeo, leafMat, broadleafPositions.length);
      trunks.castShadow = true;
      crowns.castShadow = true;

      const dummy = new THREE.Object3D();
      broadleafPositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y - 0.1, p.z);
        dummy.rotation.set((rand() - 0.5) * 0.08, p.rot, (rand() - 0.5) * 0.08);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);
        crowns.setMatrixAt(idx, dummy.matrix);

        this.addCollider(terrain, p.x, p.y, p.z, 0.54 * p.scale, 3.6 * p.scale, 0.54 * p.scale);
      });

      terrain.propGroup.add(trunks, crowns);
      canopies.push(crowns);
    }

    // 3. Coastal Palms
    if (palmPositions.length > 0) {
      const palmTrunkGeo = new THREE.CylinderGeometry(0.13, 0.25, 5.2, 8);
      palmTrunkGeo.translate(0, 2.6, 0);
      const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x6f543d, roughness: 0.92 });

      const frondGeo = new THREE.PlaneGeometry(0.85, 2.7, 2, 6);
      frondGeo.rotateX(-Math.PI / 2);
      frondGeo.translate(0, 0, 1.35);
      const fPos = frondGeo.attributes.position;
      for (let i = 0; i < fPos.count; i++) {
        const z = fPos.getZ(i);
        const x = fPos.getX(i);
        const t = z / 2.7;
        fPos.setX(i, x * (1 - t * 0.72));
        fPos.setY(i, -t * t * 0.9);
      }
      frondGeo.computeVertexNormals();
      const frondMat = new THREE.MeshStandardMaterial({
        color: 0x2e6f2e,
        roughness: 0.78,
        side: THREE.DoubleSide
      });

      const trunks = new THREE.InstancedMesh(palmTrunkGeo, palmTrunkMat, palmPositions.length);
      const fronds = new THREE.InstancedMesh(frondGeo, frondMat, palmPositions.length * 6);
      trunks.castShadow = true;
      fronds.castShadow = true;

      const dummy = new THREE.Object3D();
      const frondDummy = new THREE.Object3D();
      palmPositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y - 0.1, p.z);
        dummy.rotation.set(0.06, p.rot, 0.04);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);

        for (let f = 0; f < 6; f++) {
          frondDummy.position.set(p.x, p.y + 5.0 * p.scale, p.z);
          frondDummy.rotation.set(0.28, p.rot + (f * Math.PI) / 3, 0);
          frondDummy.scale.setScalar(p.scale);
          frondDummy.updateMatrix();
          fronds.setMatrixAt(idx * 6 + f, frondDummy.matrix);
        }
      });

      terrain.propGroup.add(trunks, fronds);
      canopies.push(fronds);
    }
    return canopies;
  }

  /**
   * Builds enterable PUBG-style plaster & exposed-brick village buildings
   * on both North and South riverbanks.
   */
  private static buildVillageBuildings(terrain: Terrain): void {
    const wallPBR = createPlasterBrickPBR(2, 2);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallPBR.map,
      normalMap: wallPBR.normalMap,
      roughnessMap: wallPBR.roughnessMap,
      roughness: 0.88
    });

    const concretePBR = createWeatheredConcretePBR(2, 2, 0.85);
    const floorMat = new THREE.MeshStandardMaterial({
      map: concretePBR.map,
      normalMap: concretePBR.normalMap,
      roughnessMap: concretePBR.roughnessMap,
      roughness: 0.9
    });

    const roofPBR = createRustedSteelPBR([112, 48, 36], 3, 3);
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofPBR.map,
      normalMap: roofPBR.normalMap,
      roughnessMap: roofPBR.roughnessMap,
      roughness: 0.78,
      metalness: 0.18
    });

    const trimMat = new THREE.MeshStandardMaterial({ color: 0x3f2e22, roughness: 0.88 });

    const buildings: Array<{ x: number; z: number; w: number; d: number; h: number }> = [
      { x: -30, z: 54, w: 9.5, d: 7.5, h: 3.6 },
      { x: 32, z: 50, w: 9.0, d: 7.2, h: 3.6 },
      { x: -32, z: -52, w: 9.5, d: 7.5, h: 3.6 },
      { x: 34, z: -56, w: 8.8, d: 8.0, h: 3.8 }
    ];

    const addWall = (cx: number, y: number, cz: number, w: number, h: number, d: number, mat: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(cx, y + h / 2, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      terrain.propGroup.add(mesh);
      this.addCollider(terrain, cx, y, cz, w, h, d);
    };

    for (const b of buildings) {
      const y = terrain.getHeightAt(b.x, b.z);
      const t = 0.36;
      const doorW = 2.1;
      const sideSegW = (b.w - doorW) / 2;

      // Concrete foundation slab registered as walkable floor
      const floor = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.5, 0.5, b.d + 0.5), floorMat);
      floor.position.set(b.x, y + 0.05, b.z);
      floor.receiveShadow = true;
      terrain.propGroup.add(floor);

      terrain.walkableSurfaces.push({
        minX: b.x - b.w / 2,
        maxX: b.x + b.w / 2,
        minZ: b.z - b.d / 2,
        maxZ: b.z + b.d / 2,
        getY: () => y + 0.3
      });

      const floorY = y + 0.3;

      // Front & back walls with doorways + timber door frame lintel
      for (const zSign of [-1, 1]) {
        const wz = b.z + zSign * (b.d / 2 - t / 2);
        addWall(b.x - b.w / 2 + sideSegW / 2, floorY, wz, sideSegW, b.h, t, wallMat);
        addWall(b.x + b.w / 2 - sideSegW / 2, floorY, wz, sideSegW, b.h, t, wallMat);

        const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorW, b.h - 2.35, t), wallMat);
        lintel.position.set(b.x, floorY + 2.35 + (b.h - 2.35) / 2, wz);
        lintel.castShadow = true;
        terrain.propGroup.add(lintel);

        const frameTop = new THREE.Mesh(new THREE.BoxGeometry(doorW + 0.14, 0.1, t + 0.08), trimMat);
        frameTop.position.set(b.x, floorY + 2.35, wz);
        terrain.propGroup.add(frameTop);
      }

      // Left & right walls with framed tactical windows
      for (const xSign of [-1, 1]) {
        const wx = b.x + xSign * (b.w / 2 - t / 2);
        addWall(wx, floorY, b.z, t, 1.15, b.d, wallMat);

        const header = new THREE.Mesh(new THREE.BoxGeometry(t, b.h - 2.45, b.d), wallMat);
        header.position.set(wx, floorY + 2.45 + (b.h - 2.45) / 2, b.z);
        header.castShadow = true;
        terrain.propGroup.add(header);

        const sill = new THREE.Mesh(new THREE.BoxGeometry(t + 0.14, 0.08, b.d - 3.0), trimMat);
        sill.position.set(wx, floorY + 1.18, b.z);
        terrain.propGroup.add(sill);

        addWall(wx, floorY, b.z - b.d / 2 + 0.85, t, b.h, 1.7, wallMat);
        addWall(wx, floorY, b.z + b.d / 2 - 0.85, t, b.h, 1.7, wallMat);
      }

      // Interior cover wall
      addWall(b.x, floorY, b.z, b.w * 0.4, 1.4, 0.32, floorMat);

      // Realistic two-slope pitched gable overhang roof
      const pitch = 0.42;
      const slopeW = (b.w * 0.58) / Math.cos(pitch);
      for (const side of [-1, 1]) {
        const roofPanel = new THREE.Mesh(new THREE.BoxGeometry(slopeW, 0.16, b.d + 0.9), roofMat);
        roofPanel.position.set(
          b.x + side * (b.w * 0.27),
          floorY + b.h + Math.sin(pitch) * (slopeW * 0.25) + 0.2,
          b.z
        );
        roofPanel.rotation.z = -side * pitch;
        roofPanel.castShadow = true;
        roofPanel.receiveShadow = true;
        terrain.propGroup.add(roofPanel);
      }
    }
  }

  /**
   * Builds a military guard watchtower overlooking the north bridge approach.
   */
  private static buildWatchtower(terrain: Terrain, x: number, z: number): void {
    const steelPBR = createRustedSteelPBR([56, 68, 56], 2, 2);
    const steelMat = new THREE.MeshStandardMaterial({
      map: steelPBR.map,
      normalMap: steelPBR.normalMap,
      roughnessMap: steelPBR.roughnessMap,
      metalness: 0.55,
      roughness: 0.7
    });
    const woodPBR = createWoodPlankPBR(2, 2);
    const woodMat = new THREE.MeshStandardMaterial({
      map: woodPBR.map,
      normalMap: woodPBR.normalMap,
      roughnessMap: woodPBR.roughnessMap,
      roughness: 0.86
    });

    const y = terrain.getHeightAt(x, z);
    const towerH = 6.2;

    for (const sx of [-1.6, 1.6]) {
      for (const sz of [-1.6, 1.6]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.24, towerH + 2.4, 0.24), steelMat);
        leg.position.set(x + sx, y + (towerH + 2.4) / 2, z + sz);
        leg.castShadow = true;
        terrain.propGroup.add(leg);
        this.addCollider(terrain, x + sx, y, z + sz, 0.3, towerH, 0.3);
      }
    }

    const platform = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.26, 3.8), woodMat);
    platform.position.set(x, y + towerH, z);
    platform.castShadow = true;
    platform.receiveShadow = true;
    terrain.propGroup.add(platform);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.16, 4.2), steelMat);
    roof.position.set(x, y + towerH + 2.45, z);
    roof.castShadow = true;
    terrain.propGroup.add(roof);

    for (const side of [-1.75, 1.75]) {
      const wallX = new THREE.Mesh(new THREE.BoxGeometry(3.5, 1.05, 0.16), woodMat);
      wallX.position.set(x, y + towerH + 0.65, z + side);
      wallX.castShadow = true;
      const wallZ = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.05, 3.5), woodMat);
      wallZ.position.set(x + side, y + towerH + 0.65, z);
      wallZ.castShadow = true;
      terrain.propGroup.add(wallX, wallZ);
    }
  }

  private static buildShippingContainers(terrain: Terrain): void {
    const createContainerMat = (rgb: [number, number, number]) => {
      const pbr = createPBRTextureSet(
        256,
        2,
        1,
        (px, py) => {
          const u = px / 256;
          const v = py / 256;
          const rib = Math.sin(u * Math.PI * 24) * 0.5 + 0.5;
          const grime = tileableFbm(u * 2, v * 2, 3.8);
          const rust = grime > 0.72 ? (grime - 0.72) * 3.0 : 0;
          const border = u < 0.04 || u > 0.96 || v < 0.06 || v > 0.94;
          const shade = border ? 0.65 : 0.78 + rib * 0.26;
          return {
            r: rgb[0] * shade * (1 - rust) + 122 * rust,
            g: rgb[1] * shade * (1 - rust) + 58 * rust,
            b: rgb[2] * shade * (1 - rust) + 34 * rust,
            h: rib * 0.7 + grime * 0.2,
            rough: 0.52 + rust * 0.4 + grime * 0.12
          };
        },
        3.2
      );
      return new THREE.MeshStandardMaterial({
        map: pbr.map,
        normalMap: pbr.normalMap,
        roughnessMap: pbr.roughnessMap,
        roughness: 0.64,
        metalness: 0.42
      });
    };

    const mats = [
      createContainerMat([134, 34, 34]), // Cargo Red
      createContainerMat([34, 68, 128]), // Cargo Blue
      createContainerMat([68, 86, 44])   // Military Olive
    ];

    const containers: Array<{ x: number; z: number; w: number; h: number; d: number; matIdx: number }> = [
      { x: -12, z: 58, w: 6.2, h: 2.6, d: 2.5, matIdx: 0 },
      { x: 13, z: 62, w: 2.5, h: 2.6, d: 6.2, matIdx: 2 },
      { x: 12, z: -56, w: 6.2, h: 2.6, d: 2.5, matIdx: 1 },
      { x: -16, z: -62, w: 6.2, h: 2.6, d: 2.5, matIdx: 2 },
      { x: -16, z: -62, w: 6.2, h: 2.6, d: 2.5, matIdx: 0 }
    ];

    containers.forEach((c, idx) => {
      const groundY = terrain.getHeightAt(c.x, c.z);
      const yOffset = idx === 4 ? 2.6 : 0;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(c.w, c.h, c.d), mats[c.matIdx]);
      mesh.position.set(c.x, groundY + yOffset + c.h / 2, c.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      terrain.propGroup.add(mesh);

      this.addCollider(terrain, c.x, groundY + yOffset, c.z, c.w, c.h, c.d);
    });
  }

  private static buildBridgeCheckpointsAndRocks(terrain: Terrain, rand: () => number): void {
    const concretePBR = createWeatheredConcretePBR(2, 1, 0.92);
    const concreteMat = new THREE.MeshStandardMaterial({
      map: concretePBR.map,
      normalMap: concretePBR.normalMap,
      roughnessMap: concretePBR.roughnessMap,
      roughness: 0.88
    });

    // Checkpoint Jersey barriers at South and North bridge approaches
    const checkpoints: Array<[number, number, number]> = [
      [3.1, 41.5, 0.15],
      [-3.3, 47.0, -0.18],
      [-2.9, -41.5, 0.14],
      [3.2, -47.0, -0.22]
    ];
    for (const [bx, bz, rot] of checkpoints) {
      this.buildJerseyBarrier(terrain, bx, terrain.getHeightAt(bx, bz), bz, rot, concreteMat);
    }

    // Stratified riverside & hilltop boulders
    const warmRockPBR = createRockPBR(2, 2, true);
    const wetRockPBR = createRockPBR(2, 2, false);
    const rockMat = new THREE.MeshStandardMaterial({
      map: warmRockPBR.map,
      normalMap: warmRockPBR.normalMap,
      roughnessMap: warmRockPBR.roughnessMap,
      roughness: 0.92
    });
    const riverRockMat = new THREE.MeshStandardMaterial({
      map: wetRockPBR.map,
      normalMap: wetRockPBR.normalMap,
      roughnessMap: wetRockPBR.roughnessMap,
      roughness: 0.72
    });

    const rockGeo = new THREE.IcosahedronGeometry(1.6, 2);
    const pos = rockGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const noise = 0.76 + 0.34 * Math.sin(vx * 2.2 + vy * 1.6) * Math.cos(vz * 2.4);
      pos.setXYZ(i, vx * noise, vy * noise * 0.82, vz * noise);
    }
    rockGeo.computeVertexNormals();

    // Hill boulders
    for (const center of [
      { cx: -115, cz: -102 },
      { cx: 115, cz: 102 }
    ]) {
      for (let i = 0; i < 28; i++) {
        const angle = rand() * Math.PI * 2;
        const radius = 5 + rand() * 42;
        const x = center.cx + Math.cos(angle) * radius;
        const z = center.cz + Math.sin(angle) * radius;
        const y = terrain.getHeightAt(x, z);
        const scale = 0.85 + rand() * 2.0;

        const rock = new THREE.Mesh(rockGeo, rockMat);
        rock.position.set(x, y + 0.45 * scale, z);
        rock.rotation.set(rand() * 2, rand() * 2, rand() * 2);
        rock.scale.set(scale * (1.1 + rand() * 0.4), scale * (0.7 + rand() * 0.35), scale);
        rock.castShadow = true;
        rock.receiveShadow = true;
        terrain.propGroup.add(rock);

        this.addCollider(terrain, x, y, z, 2.5 * scale, 1.8 * scale, 2.3 * scale);
      }
    }

    // Riverbank boulders along the water's edge
    for (let i = 0; i < 42; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF_SIZE - 24);
      if (Math.abs(x) < 13) continue;
      const side = rand() < 0.5 ? -1 : 1;
      const z = getRiverCenterZ(x) + side * (getRiverHalfWidth(x) - 0.5 + (rand() - 0.5) * 6.0);
      const y = terrain.getHeightAt(x, z);
      const scale = 0.55 + rand() * 1.15;

      const rock = new THREE.Mesh(rockGeo, riverRockMat);
      rock.position.set(x, y + 0.3 * scale, z);
      rock.rotation.set(rand() * 2, rand() * 2, rand() * 2);
      rock.scale.set(scale * 1.25, scale * 0.65, scale);
      rock.castShadow = true;
      rock.receiveShadow = true;
      terrain.propGroup.add(rock);

      this.addCollider(terrain, x, y, z, 2.2 * scale, 1.3 * scale, 1.9 * scale);
    }
  }

  /**
   * Distant mountain silhouette ring outside the 400m island for PUBG horizon depth.
   */
  private static buildDistantHorizon(terrain: Terrain): void {
    const radialSegs = 96;
    const ringGeo = new THREE.RingGeometry(390, 820, radialSegs, 5);
    ringGeo.rotateX(-Math.PI / 2);

    const pos = ringGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const r = Math.hypot(x, z);
      const t = THREE.MathUtils.smoothstep(r, 410, 740);
      const angle = Math.atan2(z, x);
      const ridge =
        (Math.sin(angle * 7) * 0.5 +
          Math.cos(angle * 13 + 1.1) * 0.3 +
          Math.sin(angle * 23) * 0.2) *
          0.5 +
        0.5;
      pos.setY(i, -4.0 + t * (16 + ridge * 38));
    }
    ringGeo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color: 0x3b4a42,
      roughness: 0.96,
      metalness: 0.0
    });
    const mesh = new THREE.Mesh(ringGeo, mat);
    terrain.propGroup.add(mesh);
  }
}
