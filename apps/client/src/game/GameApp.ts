import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { InputManager } from '../controls/InputManager';
import { TouchControls } from '../controls/TouchControls';
import { loadTouchConfig } from '../controls/TouchSettings';
import { SoundEffects } from '../audio/SoundEffects';
import { MatchSession } from '../net/MatchSession';
import { GraphicsConfig, loadGraphicsConfig } from '../settings/GraphicsSettings';
import { MatchHUD } from '../ui/MatchHUD';
import { SettingsModal } from '../ui/SettingsModal';
import { WeaponSystem } from '../weapons/WeaponSystem';
import { AssetLoader } from './AssetLoader';
import { CharacterController } from './CharacterController';
import { MapBuilder, MapBuildResult } from './MapBuilder';
import { RemoteSoldier } from './RemoteSoldier';
import { Terrain } from './Terrain';
import { ThirdPersonCamera } from './ThirdPersonCamera';

const TacticalGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uVignette: { value: 0.28 },
    uSharpen: { value: 0.18 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uVignette;
    uniform float uSharpen;
    varying vec2 vUv;

    void main() {
      vec2 texel = 1.0 / max(uResolution, vec2(1.0));
      vec4 center = texture2D(tDiffuse, vUv);

      // Subtle micro-contrast sharpening (makes distant grass/trusses crisp like UE4)
      vec3 cN = texture2D(tDiffuse, vUv + vec2(0.0, texel.y)).rgb;
      vec3 cS = texture2D(tDiffuse, vUv - vec2(0.0, texel.y)).rgb;
      vec3 cE = texture2D(tDiffuse, vUv + vec2(texel.x, 0.0)).rgb;
      vec3 cW = texture2D(tDiffuse, vUv - vec2(texel.x, 0.0)).rgb;
      vec3 blur = (cN + cS + cE + cW) * 0.25;
      vec3 col = max(vec3(0.0), center.rgb + (center.rgb - blur) * uSharpen);

      // Subtle cinematic PUBG Erangel warm-highlight / cool-shadow color grading
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.95, 0.98, 1.03);
      vec3 highTint = vec3(1.04, 1.01, 0.96);
      col *= mix(shadowTint, highTint, smoothstep(0.08, 0.68, luma));

      // Optical edge vignette
      vec2 centered = vUv - 0.5;
      float vig = 1.0 - dot(centered, centered) * uVignette;
      col *= clamp(vig, 0.55, 1.0);

      gl_FragColor = vec4(col, center.a);
    }
  `
};

export class GameApp {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly terrain: Terrain;
  private readonly mapResult: MapBuildResult;
  private readonly character: CharacterController;
  private readonly tpCamera: ThirdPersonCamera;
  private readonly input: InputManager;
  private readonly touchControls: TouchControls;
  private readonly sfx = new SoundEffects();
  private readonly weapons: WeaponSystem;
  private readonly session: MatchSession;
  private readonly matchHud: MatchHUD;
  private readonly settingsModal: SettingsModal;
  private readonly remoteSoldiers = new Map<string, RemoteSoldier>();
  private readonly tmpMuzzleVec = new THREE.Vector3();
  private readonly tmpDirVec = new THREE.Vector3();
  private readonly sunLight: THREE.DirectionalLight;
  private readonly sunDirection = new THREE.Vector3();
  private readonly cloudMaterial: THREE.ShaderMaterial;
  private readonly dustParticles: THREE.Points;
  private readonly assets = new AssetLoader();
  private readonly statsEl: HTMLElement | null;
  private currentPingMs = 0;

  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private gradePass: ShaderPass | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;

  private graphicsConfig: GraphicsConfig;
  private lastTime = performance.now();
  private lastRenderTime = 0;
  private elapsedTime = 0;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private currentFps = 0;
  private rafId = 0;
  private currentShadowSize = 2048;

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
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xb8cad4, 0.0019);

    // Physical Preetham Atmospheric Sky (golden late-afternoon PUBG Erangel atmosphere)
    const sky = this.createAtmosphericSky();
    this.scene.add(sky);
    this.cloudMaterial = this.addProceduralCloudCanopy();

    // Generate PBR IBL reflections directly from the physical sky + earth bounce
    this.generateSkyEnvironment(sky);

    void this.assets
      .loadHDRIEnvironment('/assets/hdri/sky.hdr', this.renderer)
      .then((envTex) => {
        if (envTex) this.scene.environment = envTex;
      });

    this.camera = new THREE.PerspectiveCamera(
      65,
      window.innerWidth / window.innerHeight,
      0.1,
      Math.max(this.graphicsConfig.viewDistance, 1200)
    );

    const hemiLight = new THREE.HemisphereLight(0xcbe2f5, 0x3b442b, 0.85);
    this.scene.add(hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffe7c2, 2.8);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(140);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 360;
    this.sunLight.shadow.camera.left = -78;
    this.sunLight.shadow.camera.right = 78;
    this.sunLight.shadow.camera.top = 78;
    this.sunLight.shadow.camera.bottom = -78;
    this.scene.add(this.sunLight, this.sunLight.target);

    const fillLight = new THREE.DirectionalLight(0x9bc0e6, 0.48);
    fillLight.position.copy(this.sunDirection).multiplyScalar(-100);
    fillLight.position.y = 55;
    this.scene.add(fillLight);

    this.terrain = new Terrain(
      this.sunDirection,
      new THREE.Color(0xffe5bd),
      new THREE.Color(0xbcd0dc),
      new THREE.Color(0x3a6fa8),
      {
        onBeforeReflection: () => this.mapResult?.setFoliageVisible(false),
        onAfterReflection: () => this.mapResult?.setFoliageVisible(true)
      }
    );
    this.mapResult = MapBuilder.build(this.terrain);
    this.scene.add(this.terrain.mesh, this.terrain.waterMesh, this.terrain.propGroup);

    this.dustParticles = this.addAtmosphericDust();
    this.character = new CharacterController(this.terrain);
    this.character.mesh.visible = false; // Hide local body in FPP mode
    this.scene.add(this.character.mesh);

    this.tpCamera = new ThirdPersonCamera();
    this.input = new InputManager(canvas);
    this.touchControls = new TouchControls(canvas, loadTouchConfig(), {
      onConfigChange: (nextTouch) => this.settingsModal?.setTouchConfig(nextTouch),
      onToggleScoreboard: () => this.matchHud.toggleScoreboard()
    });
    this.input.attachTouchControls(this.touchControls);
    this.weapons = new WeaponSystem(this.scene, this.camera, this.sfx);
    this.statsEl = document.getElementById('stats');

    this.session = new MatchSession({
      onWelcome: (playerId, team, spawn, spawnYaw, scoreLimit) => {
        this.character.setTeam(team);
        this.character.spawnAt(spawn.x, spawn.y, spawn.z, spawnYaw);
        this.tpCamera.yaw = spawnYaw - Math.PI;
        this.tpCamera.pitch = 0.14;
        this.weapons.resetLoadout();
        this.clearRemoteSoldiers();
        this.matchHud.onWelcome(playerId, team, scoreLimit);
        this.touchControls.setPlaying(true);
        if (!this.touchControls.isActive()) {
          canvas.requestPointerLock?.();
        }
      },
      onSnapshot: (snap) => {
        this.syncRemoteSoldiers(snap.players);
        this.matchHud.updateSnapshot(snap);
      },
      onFireEvent: (shooterId, weapon, origin, dir) => {
        const soldier = this.remoteSoldiers.get(shooterId);
        if (soldier) {
          soldier.triggerRemoteFire(weapon);
          soldier.getMuzzleWorldPosition(this.tmpMuzzleVec);
        } else {
          this.tmpMuzzleVec.set(origin.x, origin.y, origin.z);
        }
        this.tmpDirVec.set(dir.x, dir.y, dir.z);
        this.weapons.spawnRemoteBullet(this.tmpMuzzleVec, this.tmpDirVec, weapon, this.character.position);
      },
      onGrenadeEvent: (_throwerId, grenadeType, origin, velocity) => {
        this.weapons.spawnRemoteGrenade(grenadeType, origin, velocity);
      },
      onHitConfirm: (targetId, _damage, headshot, killed) => {
        this.sfx.playHitmarker(headshot);
        const targetName = this.remoteSoldiers.get(targetId)?.name;
        this.matchHud.showHitmarker(headshot, killed, targetName);
      },
      onDamageTaken: (_attackerId, _damage, hp) => {
        this.matchHud.showDamageTaken(hp);
        if (hp <= 0) {
          this.character.alive = false;
        }
      },
      onKillFeed: (entry) => this.matchHud.addKillFeed(entry),
      onRespawn: (pos, yaw, hp) => {
        this.character.spawnAt(pos.x, pos.y, pos.z, yaw);
        this.tpCamera.yaw = yaw - Math.PI;
        this.weapons.resetLoadout();
        this.matchHud.clearRespawn();
        this.matchHud.updateHp(hp);
      },
      onPing: (pingMs) => {
        this.currentPingMs = pingMs;
      },
      onStatus: (status, isError) => {
        this.matchHud.setStatus(status, isError);
      }
    });

    this.matchHud = new MatchHUD((req) => {
      this.sfx.unlock();
      if (this.touchControls.isActive()) {
        void this.touchControls.enterLandscapeFullscreen();
      }
      if (req.mode === 'offline') {
        this.session.startOffline(req.name, req.preferredTeam);
      } else {
        this.session.startOnline(req.wsUrl, req.name, req.roomId, req.preferredTeam);
      }
    });

    this.applyGraphicsConfig(this.graphicsConfig);
    this.settingsModal = new SettingsModal(
      this.graphicsConfig,
      (next) => this.applyGraphicsConfig(next),
      this.touchControls.getConfig(),
      (nextTouch) => this.touchControls.setConfig(nextTouch),
      (open) => this.touchControls.setModalOpen(open)
    );
    document.getElementById('btn-home-settings')?.addEventListener('click', () => {
      this.settingsModal.toggle();
    });
    document.getElementById('btn-exit-match')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.session.stop();
      this.clearRemoteSoldiers();
      this.touchControls.setPlaying(false);
      this.matchHud.clearRespawn();
      this.matchHud.setLobbyVisible(true);
      this.matchHud.setStatus('Returned to Home');
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    });

    window.addEventListener('resize', this.onResize);
    this.rafId = requestAnimationFrame(this.loop);
  }

  private createAtmosphericSky(): Sky {
    const sky = new Sky();
    sky.scale.setScalar(1800);

    const uniforms = sky.material.uniforms;
    uniforms['turbidity'].value = 5.5;
    uniforms['rayleigh'].value = 2.1;
    uniforms['mieCoefficient'].value = 0.0045;
    uniforms['mieDirectionalG'].value = 0.82;

    const elevationDeg = 22;
    const azimuthDeg = 142;
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDirection.setFromSphericalCoords(1, phi, theta).normalize();
    uniforms['sunPosition'].value.copy(this.sunDirection);

    return sky;
  }

  private generateSkyEnvironment(sky: Sky): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();

    const envSky = new Sky();
    envSky.scale.setScalar(400);
    for (const key of Object.keys(sky.material.uniforms)) {
      envSky.material.uniforms[key].value = sky.material.uniforms[key].value;
    }
    envScene.add(envSky);

    // Dark olive ground disc so underside reflections look like earth instead of void
    const earthDisc = new THREE.Mesh(
      new THREE.CircleGeometry(200, 24),
      new THREE.MeshBasicMaterial({ color: 0x2a3322 })
    );
    earthDisc.rotation.x = -Math.PI / 2;
    earthDisc.position.y = -2;
    envScene.add(earthDisc);

    this.scene.environment = pmrem.fromScene(envScene, 0.035).texture;
    pmrem.dispose();
  }

  private addProceduralCloudCanopy(): THREE.ShaderMaterial {
    const geo = new THREE.SphereGeometry(760, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.48);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: this.sunDirection.clone() }
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vWorldDir;

        float hash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
            mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          for (int i = 0; i < 4; i++) {
            v += a * noise(p);
            p = p * 2.04 + vec2(1.7, 9.2);
            a *= 0.5;
          }
          return v;
        }

        void main() {
          float y = vWorldDir.y;
          if (y < 0.03) discard;

          vec2 cloudUv = vWorldDir.xz / (y + 0.16) * 1.45 + vec2(uTime * 0.012, uTime * 0.005);
          float d = fbm(cloudUv);
          float density = smoothstep(0.49, 0.78, d) * smoothstep(0.03, 0.25, y);
          if (density < 0.01) discard;

          float sunGlow = pow(max(dot(vWorldDir, uSunDir), 0.0), 6.0);
          vec3 baseCol = mix(vec3(0.76, 0.82, 0.89), vec3(1.05, 0.96, 0.84), smoothstep(0.45, 0.8, d) * 0.5 + sunGlow * 0.55);
          gl_FragColor = vec4(baseCol, density * 0.68);
        }
      `
    });
    const mesh = new THREE.Mesh(geo, mat);
    this.scene.add(mesh);
    return mat;
  }

  private addAtmosphericDust(): THREE.Points {
    const count = 180;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 160;
      positions[i * 3 + 1] = 0.8 + Math.random() * 14;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 160;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfff5dc,
      size: 0.12,
      transparent: true,
      opacity: 0.35,
      depthWrite: false
    });
    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    return points;
  }

  private disposePostProcessing(): void {
    this.composerTarget?.dispose();
    this.composer?.dispose();
    this.composerTarget = null;
    this.composer = null;
    this.bloomPass = null;
    this.gradePass = null;
  }

  private ensurePostProcessing(): void {
    if (this.composer) return;

    const pixelRatio = this.renderer.getPixelRatio();
    const width = Math.max(1, Math.floor(window.innerWidth * pixelRatio));
    const height = Math.max(1, Math.floor(window.innerHeight * pixelRatio));
    const samples = this.graphicsConfig.antiAliasing && this.renderer.capabilities.isWebGL2 ? 4 : 0;

    this.composerTarget = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      samples
    });

    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(window.innerWidth, window.innerHeight);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.22,
      0.38,
      0.96
    );
    this.gradePass = new ShaderPass(TacticalGradeShader);
    this.gradePass.uniforms.uResolution.value.set(width, height);

    const outputPass = new OutputPass();

    this.composer.addPass(renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.gradePass);
    this.composer.addPass(outputPass);
  }

  private applyGraphicsConfig(cfg: GraphicsConfig): void {
    this.graphicsConfig = cfg;
    const pixelRatio = Math.min(window.devicePixelRatio, 2) * cfg.renderScale;
    this.renderer.setPixelRatio(pixelRatio);

    const aniso =
      cfg.textureQuality === 'ultra' ? 8 : cfg.textureQuality === 'high' ? 4 : cfg.textureQuality === 'medium' ? 2 : 1;
    this.terrain.setTextureAnisotropy(aniso);

    this.renderer.shadowMap.enabled = false;
    this.sunLight.castShadow = false;
    const desiredShadowType = cfg.shadowQuality === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (this.renderer.shadowMap.type !== desiredShadowType) {
      this.renderer.shadowMap.type = desiredShadowType;
      this.renderer.shadowMap.needsUpdate = true;
    }

    const maxTex = this.renderer.capabilities.maxTextureSize || 2048;
    const desiredShadowSize =
      cfg.shadowQuality === 'high' ? Math.min(4096, maxTex) : cfg.shadowQuality === 'medium' ? 2048 : 1024;
    if (desiredShadowSize !== this.currentShadowSize) {
      this.currentShadowSize = desiredShadowSize;
      this.sunLight.shadow.mapSize.set(desiredShadowSize, desiredShadowSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }

    const shadowHalf = cfg.shadowQuality === 'low' ? 52 : cfg.shadowQuality === 'medium' ? 70 : 78;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    this.camera.far = Math.max(cfg.viewDistance, 1200);
    this.camera.updateProjectionMatrix();

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = cfg.viewDistance <= 260 ? 0.0036 : cfg.viewDistance <= 380 ? 0.0024 : 0.0017;
    }

    const useReflection = cfg.effectsQuality === 'high';
    this.terrain.waterMesh.setReflectionConfig(useReflection, cfg.preset === 'ULTRA' ? 384 : 256);

    const grassMaxDist =
      cfg.viewDistance <= 250 ? 48 : cfg.viewDistance <= 360 ? 68 : cfg.viewDistance <= 540 ? 90 : 115;
    this.mapResult.setQuality({
      grassMaxDist: Math.max(grassMaxDist, 115),
      castTreeCrownShadows: false,
      grassReceiveShadow: false
    });
    this.mapResult.grassMesh.count = Math.floor(this.mapResult.maxGrassCount * cfg.vegetationDensity);
    this.mapResult.reedMesh.count = Math.floor(this.mapResult.maxReedCount * cfg.vegetationDensity);

    this.dustParticles.visible = cfg.effectsQuality === 'high';

    const useComposer = cfg.effectsQuality === 'high' || cfg.ambientOcclusion;
    if (useComposer) {
      this.ensurePostProcessing();
      if (this.bloomPass) {
        this.bloomPass.enabled = cfg.effectsQuality === 'high';
      }
      if (this.gradePass) {
        this.gradePass.uniforms.uVignette.value = cfg.ambientOcclusion ? 0.28 : 0.0;
        this.gradePass.uniforms.uSharpen.value = cfg.effectsQuality === 'high' ? 0.18 : 0.06;
        this.gradePass.uniforms.uResolution.value.set(
          window.innerWidth * pixelRatio,
          window.innerHeight * pixelRatio
        );
      }
      this.composer?.setPixelRatio(pixelRatio);
      this.composer?.setSize(window.innerWidth, window.innerHeight);
    } else {
      this.disposePostProcessing();
    }
  }

  private updateShadowTarget(): void {
    if (!this.sunLight.castShadow) return;
    // Snap shadow camera center to shadow-texel grid to eliminate shadow shimmer while moving
    const frustumWidth = (this.sunLight.shadow.camera.right - this.sunLight.shadow.camera.left) || 140;
    const texelSize = frustumWidth / this.currentShadowSize;
    const cx = Math.round(this.character.position.x / texelSize) * texelSize;
    const cz = Math.round(this.character.position.z / texelSize) * texelSize;

    this.sunLight.target.position.set(cx, 2.0, cz);
    this.sunLight.position.set(
      cx + this.sunDirection.x * 140,
      2.0 + this.sunDirection.y * 140,
      cz + this.sunDirection.z * 140
    );
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer?.setSize(window.innerWidth, window.innerHeight);
    if (this.gradePass) {
      const pr = this.renderer.getPixelRatio();
      this.gradePass.uniforms.uResolution.value.set(window.innerWidth * pr, window.innerHeight * pr);
    }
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
    this.elapsedTime += dt;

    this.fpsFrames++;
    this.fpsTimer += dt;
    if (this.fpsTimer >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }

    this.cloudMaterial.uniforms.uTime.value = this.elapsedTime;
    this.terrain.update(this.elapsedTime);
    this.mapResult.update(0, this.camera.position);
    if (this.dustParticles.visible) {
      this.dustParticles.rotation.y += dt * 0.015;
    }

    const inputState = this.input.consumeState();
    this.character.update(dt, inputState, this.tpCamera.yaw, this.terrain, {
      activeWeapon: this.weapons.activeWeapon,
      isScoped: this.weapons.isScoped,
      isReloading: this.weapons.isReloading,
      isFiring: inputState.fire,
      cameraPitch: this.tpCamera.pitch
    });
    this.tpCamera.update(
      this.camera,
      this.character.position,
      inputState.lookDeltaX,
      inputState.lookDeltaY,
      this.terrain,
      this.character.isCrouching,
      this.character.isProne
    );

    const enemyHitboxes: THREE.Mesh[] = [];
    for (const soldier of this.remoteSoldiers.values()) {
      soldier.update(dt, this.character.position);
      if (soldier.team !== this.session.localTeam && soldier.alive) {
        enemyHitboxes.push(...soldier.hitboxes);
      }
    }

    const { recoilPitch } = this.weapons.update(
      dt,
      inputState,
      this.terrain,
      this.character,
      enemyHitboxes,
      {
        onFire: (origin, dir, weapon) => this.session.reportFire(origin, dir, weapon),
        onEnemyHit: (targetId, weapon, origin, hitPoint, headshot) =>
          this.session.reportHit(targetId, weapon, origin, hitPoint, headshot),
        onThrowGrenade: (gType, origin, vel) => this.session.reportGrenade(gType, origin, vel),
        onFragDetonate: (center) => this.session.reportLocalFragExplosion(center)
      }
    );

    if (recoilPitch > 0) {
      this.tpCamera.pitch = THREE.MathUtils.clamp(this.tpCamera.pitch - recoilPitch, -0.55, 1.15);
      this.tpCamera.update(
        this.camera,
        this.character.position,
        0,
        0,
        this.terrain,
        this.character.isCrouching,
        this.character.isProne
      );
    }

    this.session.update(dt, {
      x: this.character.position.x,
      y: this.character.position.y,
      z: this.character.position.z,
      yaw: this.character.currentYaw,
      pitch: this.tpCamera.pitch,
      vx: this.character.velocity.x,
      vz: this.character.velocity.z,
      weapon: this.weapons.activeWeapon,
      stance: this.character.getStance(),
      isSwimming: this.character.isSwimming,
      isScoped: this.weapons.isScoped,
      isReloading: this.weapons.isReloading
    });
    this.matchHud.tick(dt);
    this.touchControls.updateCombatStatus({
      activeWeapon: this.weapons.activeWeapon,
      isCrouching: this.character.isCrouching,
      isProne: this.character.isProne,
      isScoped: this.weapons.isScoped
    });
    this.updateShadowTarget();

    if (this.statsEl) {
      const p = this.character.position;
      const mode = this.character.isSwimming
        ? ' | Swimming'
        : this.terrain.isOnBridgeDeck(p.x, p.z, p.y)
          ? ' | On Bridge'
          : '';
      const net =
        this.session.mode === 'online' && this.session.connected
          ? ` | Ping: ${this.currentPingMs}ms`
          : this.session.connected
            ? ' | 8v8 Bots'
            : '';
      this.statsEl.textContent = `FPS: ${this.currentFps} (${this.graphicsConfig.preset})${net} | Pos: ${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}${mode}`;
    }

    if (this.composer && (this.graphicsConfig.effectsQuality === 'high' || this.graphicsConfig.ambientOcclusion)) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  private syncRemoteSoldiers(players: Array<import('@browser-tdm/shared').NetPlayerState>): void {
    const activeIds = new Set<string>();
    for (const ps of players) {
      if (ps.id === this.session.localPlayerId) continue;
      activeIds.add(ps.id);
      let soldier = this.remoteSoldiers.get(ps.id);
      if (!soldier) {
        soldier = new RemoteSoldier(ps, ps.team === this.session.localTeam);
        this.remoteSoldiers.set(ps.id, soldier);
        this.scene.add(soldier.group);
      } else {
        soldier.applySnapshot(ps);
      }
    }
    for (const [id, soldier] of this.remoteSoldiers) {
      if (!activeIds.has(id)) {
        this.scene.remove(soldier.group);
        soldier.dispose();
        this.remoteSoldiers.delete(id);
      }
    }
  }

  private clearRemoteSoldiers(): void {
    for (const soldier of this.remoteSoldiers.values()) {
      this.scene.remove(soldier.group);
      soldier.dispose();
    }
    this.remoteSoldiers.clear();
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.session.stop();
    this.matchHud.dispose();
    this.clearRemoteSoldiers();
    this.touchControls.dispose();
    this.input.dispose();
    this.terrain.waterMesh.dispose();
    this.composerTarget?.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
