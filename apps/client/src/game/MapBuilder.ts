import * as THREE from 'three';
import { MAP_HALF_SIZE } from '@browser-tdm/shared';
import { Terrain } from './Terrain';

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
  maxGrassCount: number;
}

/**
 * Populates the 400m x 400m island with:
 * - Multi-layered Erangel pines & fronded Sanhok palms (InstancedMesh)
 * - Enterable PUBG-style village houses (doorways, windows, interior cover)
 * - Miramar rocky hill cover & central tactical barriers
 */
export class MapBuilder {
  public static build(terrain: Terrain): MapBuildResult {
    const rand = seededRandom(42069);
    this.buildInstancedTrees(terrain, rand);
    const { grassMesh, maxGrassCount } = this.buildInstancedGrass(terrain, rand);
    this.buildVillageBuildings(terrain);
    this.buildShippingContainers(terrain);
    this.buildMiramarRocks(terrain, rand);
    this.buildTacticalCover(terrain);
    return { grassMesh, maxGrassCount };
  }

  private static createProceduralTexture(
    size: number,
    draw: (ctx: CanvasRenderingContext2D, size: number) => void,
    repeatX = 1,
    repeatY = 1
  ): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) draw(ctx, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    return tex;
  }

  private static buildInstancedGrass(
    terrain: Terrain,
    rand: () => number
  ): { grassMesh: THREE.InstancedMesh; maxGrassCount: number } {
    const grassCount = 1200;
    const grassGeo = new THREE.ConeGeometry(0.14, 0.55, 4);
    grassGeo.translate(0, 0.27, 0);
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x3b6e28, roughness: 0.9 });
    const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);

    const dummy = new THREE.Object3D();
    let placed = 0;
    for (let i = 0; i < grassCount * 3 && placed < grassCount; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF_SIZE - 22);
      const z = (rand() * 2 - 1) * (MAP_HALF_SIZE - 22);
      if (terrain.getRoadFactor(x, z) > 0.3) continue;
      const y = terrain.getHeightAt(x, z);
      if (y < 1.2 || y > 10.5) continue;

      dummy.position.set(x, y, z);
      dummy.rotation.set((rand() - 0.5) * 0.25, rand() * Math.PI * 2, (rand() - 0.5) * 0.25);
      dummy.scale.setScalar(0.75 + rand() * 0.7);
      dummy.updateMatrix();
      grassMesh.setMatrixAt(placed++, dummy.matrix);
    }
    grassMesh.count = placed;
    terrain.propGroup.add(grassMesh);
    return { grassMesh, maxGrassCount: placed };
  }

  private static buildInstancedTrees(terrain: Terrain, rand: () => number): void {
    const maxTrees = 380;
    const pinePositions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];
    const palmPositions: Array<{ x: number; y: number; z: number; scale: number; rot: number }> = [];

    for (let i = 0; i < maxTrees * 2 && pinePositions.length + palmPositions.length < maxTrees; i++) {
      const x = (rand() * 2 - 1) * (MAP_HALF_SIZE - 18);
      const z = (rand() * 2 - 1) * (MAP_HALF_SIZE - 18);

      if (terrain.getRoadFactor(x, z) > 0.25) continue;
      if (Math.hypot(x, z) < 28) continue;

      const y = terrain.getHeightAt(x, z);
      if (y < 0.9 || y > 15.5) continue;

      const scale = 0.8 + rand() * 0.65;
      const rot = rand() * Math.PI * 2;

      if (y < 3.6) {
        palmPositions.push({ x, y, z, scale, rot });
      } else {
        pinePositions.push({ x, y, z, scale, rot });
      }
    }

    // 1. Multi-layered Erangel Pine Trees (Instanced)
    if (pinePositions.length > 0) {
      const barkTex = this.createProceduralTexture(128, (ctx, s) => {
        ctx.fillStyle = '#4e3629';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 60; i++) {
          ctx.fillStyle = i % 2 === 0 ? '#3b281e' : '#5e4334';
          ctx.fillRect(Math.random() * s, 0, 2 + Math.random() * 4, s);
        }
      }, 2, 3);

      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.34, 4.2, 10);
      trunkGeo.translate(0, 2.1, 0);
      const trunkMat = new THREE.MeshStandardMaterial({
        map: barkTex,
        bumpMap: barkTex,
        bumpScale: 0.1,
        roughness: 0.95
      });

      // Organic multi-cluster leafy canopy (replaces flat cones)
      const makeLeafCluster = (radius: number, ox: number, oy: number, oz: number) => {
        const g = new THREE.IcosahedronGeometry(radius, 1);
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const vx = pos.getX(i);
          const vy = pos.getY(i);
          const vz = pos.getZ(i);
          const n = 0.82 + 0.32 * Math.sin(vx * 3.1 + vy * 2.4) * Math.cos(vz * 2.9);
          pos.setXYZ(i, vx * n, vy * n * 0.78, vz * n);
        }
        g.computeVertexNormals();
        g.translate(ox, oy, oz);
        return g;
      };

      const tier1Geo = makeLeafCluster(1.85, 0, 4.4, 0);
      const tier2Geo = makeLeafCluster(1.5, 0.55, 5.4, 0.35);
      const tier3Geo = makeLeafCluster(1.35, -0.45, 5.8, -0.35);

      const foliageMat = new THREE.MeshStandardMaterial({ color: 0x224f28, roughness: 0.88 });
      const foliageLightMat = new THREE.MeshStandardMaterial({ color: 0x2d6432, roughness: 0.85 });

      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, pinePositions.length);
      const t1 = new THREE.InstancedMesh(tier1Geo, foliageMat, pinePositions.length);
      const t2 = new THREE.InstancedMesh(tier2Geo, foliageLightMat, pinePositions.length);
      const t3 = new THREE.InstancedMesh(tier3Geo, foliageMat, pinePositions.length);

      trunks.castShadow = true;
      trunks.receiveShadow = true;
      t1.castShadow = true;
      t1.receiveShadow = true;
      t2.castShadow = true;
      t3.castShadow = true;

      const dummy = new THREE.Object3D();
      pinePositions.forEach((p, idx) => {
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0, p.rot, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);
        t1.setMatrixAt(idx, dummy.matrix);
        t2.setMatrixAt(idx, dummy.matrix);
        t3.setMatrixAt(idx, dummy.matrix);

        terrain.colliders.push({
          minX: p.x - 0.34 * p.scale,
          maxX: p.x + 0.34 * p.scale,
          minY: p.y,
          maxY: p.y + 3.8 * p.scale,
          minZ: p.z - 0.34 * p.scale,
          maxZ: p.z + 0.34 * p.scale
        });
      });

      terrain.propGroup.add(trunks, t1, t2, t3);
    }

    // 2. Sanhok Tropical Palms with 6 radiating fronds (Instanced)
    if (palmPositions.length > 0) {
      const palmTrunkGeo = new THREE.CylinderGeometry(0.14, 0.27, 5.0, 8);
      palmTrunkGeo.translate(0, 2.5, 0);
      const palmTrunkMat = new THREE.MeshStandardMaterial({ color: 0x73543a, roughness: 0.92 });

      // Curved, tapered palm frond
      const frondGeo = new THREE.PlaneGeometry(0.7, 2.6, 2, 6);
      frondGeo.rotateX(-Math.PI / 2);
      frondGeo.translate(0, 0, 1.3);
      const fPos = frondGeo.attributes.position;
      for (let i = 0; i < fPos.count; i++) {
        const z = fPos.getZ(i);
        const x = fPos.getX(i);
        const t = z / 2.6;
        fPos.setX(i, x * (1 - t * 0.72));
        fPos.setY(i, -t * t * 0.85); // Natural downward arch
      }
      frondGeo.computeVertexNormals();
      const frondMat = new THREE.MeshStandardMaterial({
        color: 0x2f7a32,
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
        dummy.position.set(p.x, p.y, p.z);
        dummy.rotation.set(0.05, p.rot, 0.04);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(idx, dummy.matrix);

        for (let f = 0; f < 6; f++) {
          const angle = p.rot + (f * Math.PI) / 3;
          frondDummy.position.set(p.x, p.y + 5.0 * p.scale, p.z);
          frondDummy.rotation.set(0.28, angle, 0);
          frondDummy.scale.setScalar(p.scale);
          frondDummy.updateMatrix();
          fronds.setMatrixAt(idx * 6 + f, frondDummy.matrix);
        }
      });

      terrain.propGroup.add(trunks, fronds);
    }
  }

  /**
   * Builds enterable PUBG-style village houses with doorways, windows,
   * interior partition cover, and per-wall colliders.
   */
  private static buildVillageBuildings(terrain: Terrain): void {
    const wallTex = this.createProceduralTexture(256, (ctx, s) => {
      ctx.fillStyle = '#d6cfc2';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 4000; i++) {
        const shade = 195 + Math.floor(Math.random() * 40);
        ctx.fillStyle = `rgb(${shade},${shade - 5},${shade - 12})`;
        ctx.fillRect(Math.random() * s, Math.random() * s, 3, 2);
      }
    }, 2, 2);

    const roofTex = this.createProceduralTexture(256, (ctx, s) => {
      ctx.fillStyle = '#7f3b2d';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 16) {
        ctx.fillStyle = '#652d22';
        ctx.fillRect(0, y, s, 3);
      }
    }, 4, 4);

    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      bumpMap: wallTex,
      bumpScale: 0.05,
      roughness: 0.88
    });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.92 });
    const roofMat = new THREE.MeshStandardMaterial({
      map: roofTex,
      bumpMap: roofTex,
      bumpScale: 0.08,
      roughness: 0.82
    });

    const buildings: Array<{ x: number; z: number; w: number; d: number; h: number }> = [
      { x: -32, z: 18, w: 9, d: 7, h: 3.6 },
      { x: 32, z: -18, w: 9, d: 7, h: 3.6 },
      { x: -24, z: -34, w: 8, d: 8, h: 3.8 },
      { x: 24, z: 34, w: 8, d: 8, h: 3.8 }
    ];

    const addWall = (cx: number, y: number, cz: number, w: number, h: number, d: number, mat: THREE.Material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(cx, y + h / 2, cz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      terrain.propGroup.add(mesh);

      terrain.colliders.push({
        minX: cx - w / 2,
        maxX: cx + w / 2,
        minY: y,
        maxY: y + h,
        minZ: cz - d / 2,
        maxZ: cz + d / 2
      });
    };

    for (const b of buildings) {
      const y = terrain.getHeightAt(b.x, b.z);
      const t = 0.35; // wall thickness
      const doorW = 2.0;
      const sideSegW = (b.w - doorW) / 2;

      // Foundation floor
      const floor = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.3, b.d), floorMat);
      floor.position.set(b.x, y + 0.15, b.z);
      floor.receiveShadow = true;
      terrain.propGroup.add(floor);

      // Front & Back walls with open center doorways
      for (const zSign of [-1, 1]) {
        const wz = b.z + zSign * (b.d / 2 - t / 2);
        addWall(b.x - b.w / 2 + sideSegW / 2, y, wz, sideSegW, b.h, t, wallMat);
        addWall(b.x + b.w / 2 - sideSegW / 2, y, wz, sideSegW, b.h, t, wallMat);
        // Lintel above doorway
        const lintel = new THREE.Mesh(new THREE.BoxGeometry(doorW, b.h - 2.3, t), wallMat);
        lintel.position.set(b.x, y + 2.3 + (b.h - 2.3) / 2, wz);
        lintel.castShadow = true;
        terrain.propGroup.add(lintel);
      }

      // Left & Right walls with window openings
      for (const xSign of [-1, 1]) {
        const wx = b.x + xSign * (b.w / 2 - t / 2);
        // Lower sill
        addWall(wx, y, b.z, t, 1.1, b.d, wallMat);
        // Upper header
        const header = new THREE.Mesh(new THREE.BoxGeometry(t, b.h - 2.4, b.d), wallMat);
        header.position.set(wx, y + 2.4 + (b.h - 2.4) / 2, b.z);
        header.castShadow = true;
        terrain.propGroup.add(header);
        // Corner pillars
        addWall(wx, y, b.z - b.d / 2 + 0.8, t, b.h, 1.6, wallMat);
        addWall(wx, y, b.z + b.d / 2 - 0.8, t, b.h, 1.6, wallMat);
      }

      // Interior tactical cover wall
      addWall(b.x, y, b.z, b.w * 0.42, 1.4, 0.3, floorMat);

      // Pitched roof
      const roofGeo = new THREE.ConeGeometry(Math.max(b.w, b.d) * 0.8, 1.9, 4);
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofMat);
      roof.position.set(b.x, y + b.h + 0.95, b.z);
      roof.castShadow = true;
      terrain.propGroup.add(roof);
    }
  }

  private static buildShippingContainers(terrain: Terrain): void {
    const createContainerMat = (baseHex: string, darkHex: string) => {
      const tex = this.createProceduralTexture(256, (ctx, s) => {
        ctx.fillStyle = baseHex;
        ctx.fillRect(0, 0, s, s);
        for (let x = 0; x < s; x += 12) {
          ctx.fillStyle = darkHex;
          ctx.fillRect(x, 0, 5, s);
        }
        // Steel frame border
        ctx.strokeStyle = darkHex;
        ctx.lineWidth = 10;
        ctx.strokeRect(0, 0, s, s);
      });
      return new THREE.MeshStandardMaterial({
        map: tex,
        bumpMap: tex,
        bumpScale: 0.1,
        roughness: 0.62,
        metalness: 0.35
      });
    };

    const mats = [
      createContainerMat('#991b1b', '#7f1d1d'), // Cargo Red
      createContainerMat('#1e40af', '#1e3a8a'), // Cargo Blue
      createContainerMat('#3f6212', '#365314')  // Military Olive
    ];

    const containers: Array<{ x: number; z: number; w: number; h: number; d: number; matIdx: number }> = [
      { x: -12, z: 18, w: 6.2, h: 2.6, d: 2.5, matIdx: 0 },
      { x: 12, z: -18, w: 6.2, h: 2.6, d: 2.5, matIdx: 1 },
      { x: -18, z: -14, w: 2.5, h: 2.6, d: 6.2, matIdx: 2 },
      { x: 18, z: 14, w: 2.5, h: 2.6, d: 6.2, matIdx: 0 },
      // Stacked double-height container in center-north
      { x: 0, z: -22, w: 6.2, h: 2.6, d: 2.5, matIdx: 1 },
      { x: 0, z: -22, w: 6.2, h: 2.6, d: 2.5, matIdx: 2 }
    ];

    containers.forEach((c, idx) => {
      const groundY = terrain.getHeightAt(c.x, c.z);
      const yOffset = idx === 5 ? 2.6 : 0; // Stack 6th container on top of 5th
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(c.w, c.h, c.d), mats[c.matIdx]);
      mesh.position.set(c.x, groundY + yOffset + c.h / 2, c.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      terrain.propGroup.add(mesh);

      terrain.colliders.push({
        minX: c.x - c.w / 2,
        maxX: c.x + c.w / 2,
        minY: groundY + yOffset,
        maxY: groundY + yOffset + c.h,
        minZ: c.z - c.d / 2,
        maxZ: c.z + c.d / 2
      });
    });
  }

  private static buildMiramarRocks(terrain: Terrain, rand: () => number): void {
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x736353, roughness: 0.94, metalness: 0.04 });
    const darkRockMat = new THREE.MeshStandardMaterial({ color: 0x52483e, roughness: 0.92 });

    // Sculpt natural jagged boulder geometry
    const rockGeo = new THREE.IcosahedronGeometry(1.7, 2);
    const pos = rockGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const noise = 0.78 + 0.36 * Math.sin(vx * 2.1 + vy * 1.7) * Math.cos(vz * 2.3);
      pos.setXYZ(i, vx * noise, vy * noise * 0.85, vz * noise);
    }
    rockGeo.computeVertexNormals();

    const hillCenters = [
      { cx: -115, cz: -95 },
      { cx: 115, cz: 95 }
    ];

    for (const center of hillCenters) {
      for (let i = 0; i < 34; i++) {
        const angle = rand() * Math.PI * 2;
        const radius = 4 + rand() * 44;
        const x = center.cx + Math.cos(angle) * radius;
        const z = center.cz + Math.sin(angle) * radius;
        const y = terrain.getHeightAt(x, z);
        const scale = 0.9 + rand() * 2.1;

        const rock = new THREE.Mesh(rockGeo, i % 3 === 0 ? darkRockMat : rockMat);
        rock.position.set(x, y + 0.55 * scale, z);
        rock.rotation.set(rand() * 2, rand() * 2, rand() * 2);
        rock.scale.set(scale * (1.1 + rand() * 0.4), scale * (0.75 + rand() * 0.4), scale);
        rock.castShadow = true;
        rock.receiveShadow = true;
        terrain.propGroup.add(rock);

        terrain.colliders.push({
          minX: x - 1.4 * scale,
          maxX: x + 1.4 * scale,
          minY: y,
          maxY: y + 1.9 * scale,
          minZ: z - 1.3 * scale,
          maxZ: z + 1.3 * scale
        });
      }
    }
  }

  private static buildTacticalCover(terrain: Terrain): void {
    const coverMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85 });
    const placements: Array<[number, number, number, number, number]> = [
      [0, 12, 5.5, 2.0, 1.3],
      [0, -12, 5.5, 2.0, 1.3],
      [14, 0, 1.3, 2.0, 5.5],
      [-14, 0, 1.3, 2.0, 5.5],
      [8, 8, 2.4, 1.5, 2.4],
      [-8, -8, 2.4, 1.5, 2.4]
    ];

    for (const [x, z, w, h, d] of placements) {
      const groundY = terrain.getHeightAt(x, z);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), coverMat);
      mesh.position.set(x, groundY + h / 2, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      terrain.propGroup.add(mesh);

      terrain.colliders.push({
        minX: x - w / 2,
        maxX: x + w / 2,
        minY: groundY,
        maxY: groundY + h,
        minZ: z - d / 2,
        maxZ: z + d / 2
      });
    }
  }
}
