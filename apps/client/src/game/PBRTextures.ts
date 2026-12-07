import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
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

      aImg.data[p] = s.r;
      aImg.data[p + 1] = s.g;
      aImg.data[p + 2] = s.b;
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
