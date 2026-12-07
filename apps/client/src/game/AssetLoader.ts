import * as THREE from 'three';
import { GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/**
 * Asynchronous CC0 / open-source 3D asset loader (GLB models + HDRI environments)
 * with in-memory caching and graceful offline fallback.
 */
export class AssetLoader {
  private readonly gltfLoader = new GLTFLoader();
  private readonly rgbeLoader = new RGBELoader();
  private readonly modelCache = new Map<string, Promise<GLTF>>();

  public loadGLB(url: string): Promise<GLTF> {
    const cached = this.modelCache.get(url);
    if (cached) return cached;

    const promise = this.gltfLoader.loadAsync(url);
    this.modelCache.set(url, promise);
    return promise;
  }

  public async loadHDRIEnvironment(
    url: string,
    renderer: THREE.WebGLRenderer
  ): Promise<THREE.Texture | null> {
    try {
      const hdrTex = await this.rgbeLoader.loadAsync(url);
      hdrTex.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      const envMap = pmrem.fromEquirectangular(hdrTex).texture;
      hdrTex.dispose();
      pmrem.dispose();
      return envMap;
    } catch {
      return null;
    }
  }
}
