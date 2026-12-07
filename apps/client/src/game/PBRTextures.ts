import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Seamless periodic pseudo-noise in [0, 1] for tileable textures of period 1.
 */
export function tileableFbm(u: number, v: number, seed = 1): number {
  const TAU = Math.PI * 2;
  const a1 = u * TAU;
  const b1 = v * TAU;
  const n1 = Math.sin(a1 * 2 + seed) * Math.cos(b1 * 2 - seed * 0.7);
  const n2 = Math.sin(a1 * 5 + b1 * 3 + seed * 1.9) * Math.cos(a1 * 3 - b1 * 5 + seed);
  const n3 = Math.sin(a1 * 11 - b1 * 7 + seed * 3.1) * Math.sin(a1 * 7 + b1 * 11);
  const n4 = Math.cos(a1 * 23 + b1 * 19 + seed * 5.3) * Math.sin(a1 * 17 - b1 * 23);
  return 0.5 + (n1 * 0.42 + n2 * 0.28 + n3 * 0.18 + n4 * 0.12) * 0.5;
}

/**
 * Deterministic fast 2D hash in [0, 1].
 */
export function hash2D(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

/**
 * Generates paired Albedo, Tangent-Space Normal, and Roughness maps from a procedural height function.
 */
export function createPBRTextureSet(
  size: number,
  repeatX: number,
  repeatY: number,
  sampler: (x: number, y: number) => { r: number; g: number; b: number; h: number; rough: number },
  normalStrength = 2.2
): PBRTextureSet {
  const albedoCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  albedoCanvas.width = normalCanvas.width = roughCanvas.width = size;
  albedoCanvas.height = normalCanvas.height = roughCanvas.height = size;

  const aCtx = albedoCanvas.getContext('2d')!;
  const nCtx = normalCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;

  const aImg = aCtx.createImageData(size, size);
  const nImg = nCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const p = idx * 4;
      const s = sampler(x, y);
      heights[idx] = s.h;

      aImg.data[p] = Math.max(0, Math.min(255, Math.round(s.r)));
      aImg.data[p + 1] = Math.max(0, Math.min(255, Math.round(s.g)));
      aImg.data[p + 2] = Math.max(0, Math.min(255, Math.round(s.b)));
      aImg.data[p + 3] = 255;

      const rv = Math.max(0, Math.min(255, Math.round(s.rough * 255)));
      rImg.data[p] = rv;
      rImg.data[p + 1] = rv;
      rImg.data[p + 2] = rv;
      rImg.data[p + 3] = 255;
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;

      const dx = (heights[y * size + xp] - heights[y * size + xm]) * normalStrength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * normalStrength;
      const len = Math.hypot(dx, dy, 1);

      const p = (y * size + x) * 4;
      nImg.data[p] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      nImg.data[p + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      nImg.data[p + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      nImg.data[p + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const configure = (tex: THREE.CanvasTexture, isSRGB: boolean) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 8;
    if (isSRGB) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  return {
    map: configure(new THREE.CanvasTexture(albedoCanvas), true),
    normalMap: configure(new THREE.CanvasTexture(normalCanvas), false),
    roughnessMap: configure(new THREE.CanvasTexture(roughCanvas), false)
  };
}

export function createWeatheredConcretePBR(repeatX = 2, repeatY = 2, tint = 1.0): PBRTextureSet {
  const size = 256;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const macro = tileableFbm(u, v, 2.3);
      const grime = tileableFbm(u * 2, v * 2, 7.1);
      const grain = hash2D(x, y) * 0.12;
      const seam = Math.abs((v * 4) % 1 - 0.5) > 0.485 ? -0.22 : 0;
      const crack = Math.abs(macro - 0.5) < 0.014 && grime > 0.45 ? -0.35 : 0;

      const base = (128 + macro * 42 - grime * 20 + grain * 24 + seam * 45 + crack * 55) * tint;
      return {
        r: base * 1.01,
        g: base * 0.99,
        b: base * 0.94,
        h: macro * 0.5 + grain * 0.8 + seam + crack,
        rough: 0.78 + grime * 0.18 - seam * 0.2
      };
    },
    2.8
  );
}

export function createRustedSteelPBR(
  baseRgb: [number, number, number],
  repeatX = 2,
  repeatY = 2
): PBRTextureSet {
  const size = 256;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const n1 = tileableFbm(u, v, 4.7);
      const streak = tileableFbm(u * 4, v * 0.5, 9.2);
      const rustMask = Math.max(0, Math.min(1, (n1 * 0.65 + streak * 0.55 - 0.58) * 3.1));
      const grain = hash2D(x, y) * 0.08;

      // Painted steel vs oxidized iron rust
      const paintR = baseRgb[0] * (0.85 + n1 * 0.25);
      const paintG = baseRgb[1] * (0.85 + n1 * 0.25);
      const paintB = baseRgb[2] * (0.85 + n1 * 0.25);
      const rustR = 118 + streak * 36;
      const rustG = 56 + streak * 20;
      const rustB = 34 + streak * 12;

      return {
        r: paintR * (1 - rustMask) + rustR * rustMask + grain * 18,
        g: paintG * (1 - rustMask) + rustG * rustMask + grain * 14,
        b: paintB * (1 - rustMask) + rustB * rustMask + grain * 10,
        h: n1 * 0.45 - rustMask * 0.35 + grain,
        rough: 0.44 + rustMask * 0.46 + grain * 0.3
      };
    },
    3.0
  );
}

export function createAsphaltPBR(repeatX = 2, repeatY = 8): PBRTextureSet {
  const size = 256;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const n = tileableFbm(u * 2, v * 2, 11.4);
      const grit = hash2D(x, y);
      const crack = Math.abs(tileableFbm(u, v, 3.3) - 0.5) < 0.01 ? -0.45 : 0;

      // Tire track darkening along lanes
      const laneDist = Math.min(Math.abs(u - 0.27), Math.abs(u - 0.73));
      const wear = Math.exp(-laneDist * laneDist * 45) * 14;
      const base = 52 + n * 18 + grit * 20 - wear + crack * 26;

      return {
        r: base * 0.99,
        g: base * 1.0,
        b: base * 1.03,
        h: grit * 0.45 + n * 0.3 + crack,
        rough: 0.72 + grit * 0.22 - wear * 0.008
      };
    },
    2.6
  );
}

export function createWoodPlankPBR(repeatX = 2, repeatY = 2): PBRTextureSet {
  const size = 256;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const plankIdx = Math.floor(v * 6);
      const plankEdge = Math.abs((v * 6) % 1 - 0.5) > 0.46 ? -0.55 : 0;
      const grain = tileableFbm(u * 1.5, v * 8 + plankIdx * 0.37, 5.1);
      const knot = Math.sin(u * Math.PI * 4 + plankIdx) * 0.1;
      const tint = 0.85 + ((plankIdx * 37) % 10) * 0.025;

      const r = (108 + grain * 44 + plankEdge * 50 + knot * 20) * tint;
      const g = (78 + grain * 34 + plankEdge * 40 + knot * 15) * tint;
      const b = (52 + grain * 24 + plankEdge * 28 + knot * 10) * tint;

      return {
        r,
        g,
        b,
        h: grain * 0.5 + plankEdge,
        rough: 0.78 + (1 - grain) * 0.16
      };
    },
    2.5
  );
}

export function createRockPBR(repeatX = 2, repeatY = 2, warmTone = true): PBRTextureSet {
  const size = 256;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const strata = tileableFbm(u * 1.2, v * 3.5, 8.8);
      const detail = tileableFbm(u * 4, v * 4, 2.1);
      const grit = hash2D(x, y) * 0.15;
      const h = strata * 0.65 + detail * 0.35 + grit * 0.4;
      const base = 78 + h * 72;

      return {
        r: base * (warmTone ? 1.08 : 0.96),
        g: base * (warmTone ? 0.98 : 0.98),
        b: base * (warmTone ? 0.84 : 1.02),
        h,
        rough: 0.84 + detail * 0.14
      };
    },
    3.4
  );
}

export function createPlasterBrickPBR(repeatX = 2, repeatY = 2): PBRTextureSet {
  const size = 256;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const n = tileableFbm(u, v, 1.7);
      const grime = tileableFbm(u * 2, v * 2, 6.4);
      const exposeBrick = n < 0.34;
      const row = Math.floor(v * 16);
      const col = Math.floor((u + (row % 2) * 0.5) * 8);
      const mortar = Math.abs((v * 16) % 1 - 0.5) > 0.42 || Math.abs(((u + (row % 2) * 0.5) * 8) % 1 - 0.5) > 0.44;

      if (exposeBrick) {
        const brickShade = 0.88 + hash2D(col, row) * 0.24;
        return {
          r: mortar ? 148 : 138 * brickShade,
          g: mortar ? 142 : 74 * brickShade,
          b: mortar ? 132 : 56 * brickShade,
          h: mortar ? 0.1 : 0.35 + detailHash(x, y) * 0.15,
          rough: mortar ? 0.95 : 0.88
        };
      }

      const base = 186 + n * 34 - grime * 28 + hash2D(x, y) * 10;
      return {
        r: base * 1.02,
        g: base * 0.97,
        b: base * 0.88,
        h: 0.65 + n * 0.25,
        rough: 0.86 + grime * 0.12
      };
    },
    2.4
  );
}

function detailHash(x: number, y: number): number {
  return hash2D(x * 3, y * 3);
}

export function createCamoFabricPBR(
  palette: Array<[number, number, number]>,
  repeatX = 2,
  repeatY = 2
): PBRTextureSet {
  const size = 128;
  return createPBRTextureSet(
    size,
    repeatX,
    repeatY,
    (x, y) => {
      const u = x / size;
      const v = y / size;
      const patch = tileableFbm(u * 2, v * 2, 3.7);
      const weave = ((x + y) % 2 === 0 ? 0.06 : -0.06) + ((x % 2 === 0 ? 1 : -1) * 0.03);
      const idx = Math.min(palette.length - 1, Math.floor(patch * palette.length));
      const [r, g, b] = palette[idx];
      return {
        r: r * (1 + weave),
        g: g * (1 + weave),
        b: b * (1 + weave),
        h: patch * 0.2 + weave * 2.2,
        rough: 0.82 + (weave > 0 ? 0.08 : 0)
      };
    },
    1.8
  );
}

/**
 * Generates a seamlessly tileable water normal map for flowing river waves & ripples.
 */
export function createWaterNormalsTexture(size = 512): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const heights = new Float32Array(size * size);

  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let h = 0;
      // Multi-directional Gerstner-like wave octaves (periodic on [0,1])
      h += Math.sin(TAU * (u * 2 + v * 3)) * 0.28;
      h += Math.cos(TAU * (u * 4 - v * 2 + 0.17)) * 0.22;
      h += Math.sin(TAU * (u * 7 + v * 5 + 0.43)) * 0.15;
      h += Math.cos(TAU * (u * 11 - v * 9 + 0.71)) * 0.1;
      h += Math.sin(TAU * (u * 17 + v * 13)) * 0.06;
      h += Math.cos(TAU * (u * 23 - v * 19 + 0.31)) * 0.035;
      heights[y * size + x] = h;
    }
  }

  const strength = 5.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;

      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const len = Math.hypot(dx, dy, 1);

      const p = (y * size + x) * 4;
      img.data[p] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      img.data[p + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
      img.data[p + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      img.data[p + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}
