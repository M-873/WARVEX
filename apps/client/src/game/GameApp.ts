import * as THREE from 'three';
import { InputManager } from '../controls/InputManager';
import { GraphicsConfig, loadGraphicsConfig } from '../settings/GraphicsSettings';
import { SettingsModal } from '../ui/SettingsModal';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { AssetLoader } from './AssetLoader';
import { CharacterController } from './CharacterController';
import { MapBuilder, MapBuildResult } from './MapBuilder';
import { Terrain } from './Terrain';
import { ThirdPersonCamera } from './ThirdPersonCamera';

export class GameApp {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly terrain: Terrain;
  private readonly mapResult: MapBuildResult;
  private readonly character: CharacterController;
  private readonly tpCamera: ThirdPersonCamera;
  private readonly input: InputManager;
  private readonly weapons: WeaponSystem;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly cloudGroup = new THREE.Group();
  private readonly assets = new AssetLoader();
  private readonly statsEl: HTMLElement | null;

  private graphicsConfig: GraphicsConfig;
  private lastTime = performance.now();
  private lastRenderTime = 0;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private currentFps = 0;
  private rafId = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.graphicsConfig = loadGraphicsConfig();

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.graphicsConfig.antiAliasing,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = this.graphicsConfig.shadowQuality !== 'off';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x9ec5dc, 0.0022);
    this.addSkyDome();
    this.addClouds();

    // Generate HDR-like environment reflection map from the sky (with optional local CC0 HDRI override)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x9ec5dc);
    this.scene.environment = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();

    void this.assets
      .loadHDRIEnvironment('/assets/hdri/sky.hdr', this.renderer)
      .then((envTex) => {
        if (envTex) this.scene.environment = envTex;
      });

    this.camera = new THREE.PerspectiveCamera(
      65,
      window.innerWidth / window.innerHeight,
      0.1,
      this.graphicsConfig.viewDistance
    );

    const hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x3f4d28, 0.9);
    this.scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4d6, 1.9);
    this.sunLight.position.set(120, 160, 80);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 420;
    this.sunLight.shadow.camera.left = -140;
    this.sunLight.shadow.camera.right = 140;
    this.sunLight.shadow.camera.top = 140;
    this.sunLight.shadow.camera.bottom = -140;
    this.scene.add(this.sunLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.45);
    fillLight.position.set(-100, 60, -90);
    this.scene.add(fillLight);

    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(12, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfffbeb })
    );
    sunDisc.position.set(240, 310, 160);
    this.scene.add(sunDisc);

    this.terrain = new Terrain();
    this.mapResult = MapBuilder.build(this.terrain);
    this.scene.add(this.terrain.mesh, this.terrain.waterMesh, this.terrain.propGroup);

    this.character = new CharacterController(this.terrain);
    this.scene.add(this.character.mesh);

    this.tpCamera = new ThirdPersonCamera();
    this.input = new InputManager(canvas);
    this.weapons = new WeaponSystem(this.scene, this.camera);
    this.statsEl = document.getElementById('stats');

    this.applyGraphicsConfig(this.graphicsConfig);
    new SettingsModal(this.graphicsConfig, (next) => this.applyGraphicsConfig(next));

    window.addEventListener('resize', this.onResize);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private applyGraphicsConfig(cfg: GraphicsConfig): void {
    this.graphicsConfig = cfg;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * cfg.renderScale);

    const shadowsOn = cfg.shadowQuality !== 'off';
    this.renderer.shadowMap.enabled = shadowsOn;
    this.sunLight.castShadow = shadowsOn;

    this.camera.far = cfg.viewDistance;
    this.camera.updateProjectionMatrix();

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = cfg.viewDistance <= 260 ? 0.0038 : 0.0022;
    }

    this.mapResult.grassMesh.count = Math.floor(this.mapResult.maxGrassCount * cfg.vegetationDensity);
  }

  private addSkyDome(): void {
    const skyGeo = new THREE.SphereGeometry(520, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color(0x2563eb) },
        horizonColor: { value: new THREE.Color(0xb8d8eb) },
        bottomColor: { value: new THREE.Color(0x64748b) }
      },
      vertexShader: `
        varying vec3 vWorldPosition;
        void main() {
          vec4 worldPosition = modelMatrix * vec4(position, 1.0);
          vWorldPosition = worldPosition.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 horizonColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition).y;
          vec3 col = h >= 0.0
            ? mix(horizonColor, topColor, pow(h, 0.55))
            : mix(horizonColor, bottomColor, pow(-h, 0.4));
          gl_FragColor = vec4(col, 1.0);
        }
      `
    });
    this.scene.add(new THREE.Mesh(skyGeo, skyMat));
  }

  private addClouds(): void {
    const cloudGeo = new THREE.SphereGeometry(14, 10, 8);
    cloudGeo.scale(2.4, 0.55, 1.4);
    const cloudMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.72
    });

    const positions: Array<[number, number, number]> = [
      [-140, 125, -120],
      [90, 135, -160],
      [-60, 140, 130],
      [150, 128, 110],
      [10, 145, -40]
    ];

    for (const [x, y, z] of positions) {
      const cloud = new THREE.Mesh(cloudGeo, cloudMat);
      cloud.position.set(x, y, z);
      this.cloudGroup.add(cloud);
    }
    this.scene.add(this.cloudGroup);
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    if (this.graphicsConfig.fpsLimit > 0) {
      const minInterval = 1000 / this.graphicsConfig.fpsLimit;
      if (now - this.lastRenderTime < minInterval) return;
    }
    this.lastRenderTime = now;

    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    this.fpsFrames++;
    this.fpsTimer += dt;
    if (this.fpsTimer >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }

    this.cloudGroup.rotation.y += dt * 0.004;

    const inputState = this.input.consumeState();
    this.character.update(dt, inputState, this.tpCamera.yaw, this.terrain);
    const { recoilPitch } = this.weapons.update(dt, inputState, this.terrain);
    this.character.setActiveWeapon(this.weapons.activeWeapon);
    this.tpCamera.pitch = THREE.MathUtils.clamp(this.tpCamera.pitch - recoilPitch, -0.55, 1.15);
    this.tpCamera.update(
      this.camera,
      this.character.position,
      inputState.lookDeltaX,
      inputState.lookDeltaY,
      this.terrain
    );

    if (this.statsEl) {
      const p = this.character.position;
      this.statsEl.textContent = `FPS: ${this.currentFps} (${this.graphicsConfig.preset}) | Pos: ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.renderer.dispose();
  }
}
