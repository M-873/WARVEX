import * as THREE from 'three';

export interface RealisticWaterOptions {
  mapSize: number;
  waterLevel: number;
  terrainHeightMap: THREE.DataTexture;
  waterNormals: THREE.Texture;
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  skyZenithColor: THREE.Color;
  onBeforeReflectionPass?: () => void;
  onAfterReflectionPass?: () => void;
}

/**
 * Performance-tuned river and ocean water mesh featuring:
 * - Lazy-allocated planar mirror reflections (only in VRAM when High/Ultra effects are enabled)
 * - Pixel-accurate depth sampling for shallow shoreline blending & deep channel coloring
 * - Lightweight 2-octave fallback wave normal sampling on Low/Medium presets
 */
export class RealisticWater extends THREE.Mesh {
  public readonly waterMaterial: THREE.ShaderMaterial;
  public reflectionEnabled = false;

  private mirrorRenderTarget: THREE.WebGLRenderTarget | null = null;
  private mirrorRes = 256;
  private readonly mirrorCamera = new THREE.PerspectiveCamera();
  private readonly textureMatrix = new THREE.Matrix4();
  private readonly mirrorPlane = new THREE.Plane();
  private readonly mirrorNormal = new THREE.Vector3();
  private readonly mirrorWorldPosition = new THREE.Vector3();
  private readonly cameraWorldPosition = new THREE.Vector3();
  private readonly rotationMatrix = new THREE.Matrix4();
  private readonly lookAtPosition = new THREE.Vector3();
  private readonly clipPlane = new THREE.Vector4();
  private readonly view = new THREE.Vector3();
  private readonly target = new THREE.Vector3();
  private readonly q = new THREE.Vector4();

  constructor(geometry: THREE.BufferGeometry, options: RealisticWaterOptions) {
    const material = new THREE.ShaderMaterial({
      name: 'RealisticRiverWater',
      transparent: true,
      depthWrite: true,
      fog: true,
      toneMapped: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime: { value: 0 },
          uWaterLevel: { value: options.waterLevel },
          uMapSize: { value: options.mapSize },
          uTerrainHeightMap: { value: null },
          uNormalMap: { value: null },
          uMirrorSampler: { value: null },
          uTextureMatrix: { value: new THREE.Matrix4() },
          uUseReflection: { value: 0.0 },
          uSunDirection: { value: options.sunDirection.clone().normalize() },
          uSunColor: { value: options.sunColor.clone() },
          uSkyHorizonColor: { value: options.skyHorizonColor.clone() },
          uSkyZenithColor: { value: options.skyZenithColor.clone() },
          uEye: { value: new THREE.Vector3() }
        }
      ]),
      vertexShader: /* glsl */ `
        uniform mat4 uTextureMatrix;
        varying vec4 vMirrorCoord;
        varying vec4 vWorldPosition;

        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>

        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPos;
          vMirrorCoord = uTextureMatrix * worldPos;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;

          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uWaterLevel;
        uniform float uMapSize;
        uniform sampler2D uTerrainHeightMap;
        uniform sampler2D uNormalMap;
        uniform sampler2D uMirrorSampler;
        uniform float uUseReflection;
        uniform vec3 uSunDirection;
        uniform vec3 uSunColor;
        uniform vec3 uSkyHorizonColor;
        uniform vec3 uSkyZenithColor;
        uniform vec3 uEye;

        varying vec4 vMirrorCoord;
        varying vec4 vWorldPosition;

        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>

        float sampleGroundHeight(vec2 xz) {
          vec2 mapUv = xz / uMapSize + 0.5;
          if (mapUv.x < 0.0 || mapUv.x > 1.0 || mapUv.y < 0.0 || mapUv.y > 1.0) {
            return -3.2;
          }
          float enc = texture2D(uTerrainHeightMap, mapUv).r;
          return mix(-3.5, 6.5, enc);
        }

        vec3 sampleWaterNormal(vec2 xz, float flowBoost) {
          vec2 flow = vec2(uTime * 0.045 * flowBoost, 0.0);
          vec2 uv0 = xz * 0.055 - flow + vec2(0.0, uTime * 0.008);
          vec2 uv1 = xz * 0.13 - flow * 1.45 - vec2(0.0, uTime * 0.014);

          vec3 n0 = texture2D(uNormalMap, uv0).xyz * 2.0 - 1.0;
          vec3 n1 = texture2D(uNormalMap, uv1).xyz * 2.0 - 1.0;
          vec3 combined = n0 * 0.58 + n1 * 0.42;

          if (uUseReflection > 0.5) {
            vec2 uv2 = xz * 0.28 - flow * 2.1 + vec2(uTime * 0.01, -uTime * 0.015);
            vec3 n2 = texture2D(uNormalMap, uv2).xyz * 2.0 - 1.0;
            combined = combined * 0.84 + n2 * 0.2;
          }

          return normalize(vec3(combined.x * 0.42, 1.0, combined.y * 0.42));
        }

        void main() {
          #include <logdepthbuf_fragment>

          float groundY = sampleGroundHeight(vWorldPosition.xz);
          float depth = uWaterLevel - groundY;
          if (depth <= 0.002) discard;

          vec3 toEye = uEye - vWorldPosition.xyz;
          float distToEye = length(toEye);
          vec3 V = toEye / max(distToEye, 0.0001);

          float inRiver = 1.0 - smoothstep(140.0, 200.0, max(abs(vWorldPosition.x), abs(vWorldPosition.z)));
          vec3 N = sampleWaterNormal(vWorldPosition.xz, mix(0.45, 1.15, inRiver));

          float normalFade = 1.0 - smoothstep(60.0, 240.0, distToEye);
          N = normalize(mix(vec3(0.0, 1.0, 0.0), N, 0.45 + 0.55 * normalFade));

          float NdotV = max(dot(N, V), 0.0);
          float fresnel = clamp(0.03 + 0.97 * pow(1.0 - NdotV, 4.5), 0.0, 1.0);

          vec3 reflDir = reflect(-V, N);
          vec3 skyRefl = mix(
            uSkyHorizonColor,
            uSkyZenithColor,
            pow(clamp(reflDir.y, 0.0, 1.0), 0.55)
          );

          vec3 reflColor = skyRefl;
          if (uUseReflection > 0.5 && vMirrorCoord.w > 0.001) {
            vec2 projUv = vMirrorCoord.xy / vMirrorCoord.w;
            vec2 distortion = N.xz * (0.015 + 0.38 / max(distToEye, 4.0));
            vec2 sampleUv = clamp(projUv + distortion, vec2(0.002), vec2(0.998));
            vec3 planar = texture2D(uMirrorSampler, sampleUv).rgb;
            reflColor = mix(skyRefl, planar, 0.92);
          }

          vec3 H = normalize(uSunDirection + V);
          float NdotH = max(dot(N, H), 0.0);
          float specSharp = pow(NdotH, 320.0) * 3.8;
          float specBroad = pow(NdotH, 40.0) * 0.25;
          vec3 sunSpecular = uSunColor * (specSharp + specBroad);

          vec3 shallowTint = vec3(0.11, 0.19, 0.16);
          vec3 deepTint = vec3(0.016, 0.056, 0.068);
          float depthFactor = 1.0 - exp(-depth * 1.15);
          float sunDiff = max(dot(N, uSunDirection), 0.0) * 0.5 + 0.5;
          vec3 waterBody = mix(shallowTint, deepTint, depthFactor) * (0.55 + 0.45 * sunDiff);

          float waveNoise = texture2D(uNormalMap, vWorldPosition.xz * 0.14 - vec2(uTime * 0.05, 0.0)).x;
          float shoreWave = sin(depth * 24.0 - uTime * 2.8 + waveNoise * 4.0) * 0.5 + 0.5;
          float shoreFoam = (1.0 - smoothstep(0.04, 0.46, depth)) * smoothstep(0.35, 0.85, shoreWave) * 0.55;

          float pierDist = min(
            min(length(vWorldPosition.xz - vec2(-4.6, -15.0)), length(vWorldPosition.xz - vec2(4.6, -15.0))),
            min(length(vWorldPosition.xz - vec2(-4.6, 15.0)), length(vWorldPosition.xz - vec2(4.6, 15.0)))
          );
          float pierFoam = (1.0 - smoothstep(0.9, 2.9, pierDist)) * smoothstep(0.35, 0.8, waveNoise) * 0.65;

          float foam = clamp(shoreFoam + pierFoam, 0.0, 0.85);
          vec3 foamColor = vec3(0.78, 0.84, 0.85) * (0.65 + 0.35 * uSunColor);

          vec3 surfaceColor = mix(waterBody, reflColor, fresnel * 0.88) + sunSpecular;
          vec3 outgoingLight = mix(surfaceColor, foamColor, foam);

          float edgeAlpha = smoothstep(0.0, 0.22, depth);
          float bodyAlpha = mix(0.68, 0.97, clamp(depthFactor * 0.85 + fresnel * 0.45 + foam * 0.5, 0.0, 1.0));
          float alpha = edgeAlpha * bodyAlpha;

          gl_FragColor = vec4(outgoingLight, alpha);

          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `
    });

    super(geometry);
    material.uniforms.uTerrainHeightMap.value = options.terrainHeightMap;
    material.uniforms.uNormalMap.value = options.waterNormals;
    this.material = material;
    this.waterMaterial = material;
    this.renderOrder = 2;

    const scope = this;
    this.onBeforeRender = function (renderer, scene, camera) {
      scope.waterMaterial.uniforms.uEye.value.setFromMatrixPosition(camera.matrixWorld);
      scope.waterMaterial.uniforms.uUseReflection.value = scope.reflectionEnabled ? 1.0 : 0.0;

      if (!scope.reflectionEnabled) return;
      const mirrorRT = scope.ensureMirrorTarget();

      scope.mirrorWorldPosition.setFromMatrixPosition(scope.matrixWorld);
      scope.cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

      scope.rotationMatrix.extractRotation(scope.matrixWorld);
      scope.mirrorNormal.set(0, 0, 1);
      scope.mirrorNormal.applyMatrix4(scope.rotationMatrix);

      scope.view.subVectors(scope.mirrorWorldPosition, scope.cameraWorldPosition);
      if (scope.view.dot(scope.mirrorNormal) > 0) return;

      scope.view.reflect(scope.mirrorNormal).negate();
      scope.view.add(scope.mirrorWorldPosition);

      scope.rotationMatrix.extractRotation(camera.matrixWorld);
      scope.lookAtPosition.set(0, 0, -1);
      scope.lookAtPosition.applyMatrix4(scope.rotationMatrix);
      scope.lookAtPosition.add(scope.cameraWorldPosition);

      scope.target.subVectors(scope.mirrorWorldPosition, scope.lookAtPosition);
      scope.target.reflect(scope.mirrorNormal).negate();
      scope.target.add(scope.mirrorWorldPosition);

      scope.mirrorCamera.position.copy(scope.view);
      scope.mirrorCamera.up.set(0, 1, 0);
      scope.mirrorCamera.up.applyMatrix4(scope.rotationMatrix);
      scope.mirrorCamera.up.reflect(scope.mirrorNormal);
      scope.mirrorCamera.lookAt(scope.target);

      const perspCam = camera as THREE.PerspectiveCamera & { viewport?: THREE.Vector4 };
      scope.mirrorCamera.far = perspCam.far ?? 1200;
      scope.mirrorCamera.updateMatrixWorld();
      scope.mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);

      scope.textureMatrix.set(
        0.5, 0.0, 0.0, 0.5,
        0.0, 0.5, 0.0, 0.5,
        0.0, 0.0, 0.5, 0.5,
        0.0, 0.0, 0.0, 1.0
      );
      scope.textureMatrix.multiply(scope.mirrorCamera.projectionMatrix);
      scope.textureMatrix.multiply(scope.mirrorCamera.matrixWorldInverse);
      scope.waterMaterial.uniforms.uTextureMatrix.value.copy(scope.textureMatrix);

      scope.mirrorPlane.setFromNormalAndCoplanarPoint(scope.mirrorNormal, scope.mirrorWorldPosition);
      scope.mirrorPlane.applyMatrix4(scope.mirrorCamera.matrixWorldInverse);

      scope.clipPlane.set(
        scope.mirrorPlane.normal.x,
        scope.mirrorPlane.normal.y,
        scope.mirrorPlane.normal.z,
        scope.mirrorPlane.constant
      );

      const proj = scope.mirrorCamera.projectionMatrix;
      scope.q.x = (Math.sign(scope.clipPlane.x) + proj.elements[8]) / proj.elements[0];
      scope.q.y = (Math.sign(scope.clipPlane.y) + proj.elements[9]) / proj.elements[5];
      scope.q.z = -1.0;
      scope.q.w = (1.0 + proj.elements[10]) / proj.elements[14];

      scope.clipPlane.multiplyScalar(2.0 / scope.clipPlane.dot(scope.q));
      proj.elements[2] = scope.clipPlane.x;
      proj.elements[6] = scope.clipPlane.y;
      proj.elements[10] = scope.clipPlane.z + 1.0;
      proj.elements[14] = scope.clipPlane.w;

      const currentRT = renderer.getRenderTarget();
      const currentXr = renderer.xr.enabled;
      const currentShadowAuto = renderer.shadowMap.autoUpdate;

      scope.visible = false;
      options.onBeforeReflectionPass?.();
      renderer.xr.enabled = false;
      renderer.shadowMap.autoUpdate = false;

      renderer.setRenderTarget(mirrorRT);
      renderer.state.buffers.depth.setMask(true);
      if (renderer.autoClear === false) renderer.clear();
      renderer.render(scene, scope.mirrorCamera);

      scope.visible = true;
      options.onAfterReflectionPass?.();
      renderer.xr.enabled = currentXr;
      renderer.shadowMap.autoUpdate = currentShadowAuto;
      renderer.setRenderTarget(currentRT);

      if (perspCam.viewport !== undefined) {
        renderer.state.viewport(perspCam.viewport);
      }
    };
  }

  public setReflectionConfig(enabled: boolean, resolution = 256): void {
    this.reflectionEnabled = enabled;
    if (!enabled) {
      if (this.mirrorRenderTarget) {
        this.mirrorRenderTarget.dispose();
        this.mirrorRenderTarget = null;
        this.waterMaterial.uniforms.uMirrorSampler.value = null;
      }
      return;
    }
    if (resolution !== this.mirrorRes) {
      this.mirrorRes = resolution;
      if (this.mirrorRenderTarget) {
        this.mirrorRenderTarget.dispose();
        this.mirrorRenderTarget = null;
      }
    }
  }

  private ensureMirrorTarget(): THREE.WebGLRenderTarget {
    if (!this.mirrorRenderTarget) {
      this.mirrorRenderTarget = new THREE.WebGLRenderTarget(this.mirrorRes, this.mirrorRes, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter
      });
      this.waterMaterial.uniforms.uMirrorSampler.value = this.mirrorRenderTarget.texture;
    }
    return this.mirrorRenderTarget;
  }

  public update(elapsedTime: number): void {
    this.waterMaterial.uniforms.uTime.value = elapsedTime;
  }

  public dispose(): void {
    this.mirrorRenderTarget?.dispose();
    this.mirrorRenderTarget = null;
    this.waterMaterial.dispose();
    this.geometry.dispose();
  }
}
