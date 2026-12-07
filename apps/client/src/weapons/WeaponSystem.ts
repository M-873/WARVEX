import * as THREE from 'three';
import {
  GrenadeType,
  INITIAL_FRAG_GRENADES,
  INITIAL_SMOKE_GRENADES,
  Vec3,
  WEAPON_SPECS,
  WeaponId
} from '@browser-tdm/shared';
import { SoundEffects } from '../audio/SoundEffects';
import { InputState } from '../controls/InputManager';
import { CharacterController } from '../game/CharacterController';
import { Terrain, WATER_LEVEL } from '../game/Terrain';

interface ActiveBullet {
  mesh: THREE.Group;
  position: THREE.Vector3;
  origin: THREE.Vector3;
  velocity: THREE.Vector3;
  weapon: WeaponId;
  isLocal: boolean;
  distanceTraveled: number;
  maxRange: number;
}

interface ActiveCasing {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  life: number;
  bounces: number;
}

interface ActiveProjectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  type: GrenadeType;
  fuseRemaining: number;
  isLocal: boolean;
}

interface ActiveEffect {
  mesh: THREE.Mesh;
  velocity?: THREE.Vector3;
  life: number;
  maxLife: number;
  initialOpacity: number;
  expandRate: number;
  gravity?: number;
}

export interface WeaponCallbacks {
  onFire?: (origin: Vec3, dir: Vec3, weapon: WeaponId) => void;
  onEnemyHit?: (
    targetId: string,
    weapon: WeaponId,
    origin: Vec3,
    hitPoint: Vec3,
    headshot: boolean
  ) => void;
  onThrowGrenade?: (grenadeType: GrenadeType, origin: Vec3, velocity: Vec3) => void;
  onFragDetonate?: (pos: Vec3) => void;
}

/**
 * Handles realistic gun-muzzle ballistics, flying 3D supersonic bullet tracers with drop,
 * barrel muzzle flash & smoke, spinning ejected brass shell casings, enemy hit detection,
 * procedural tactical audio, and remote combat tracers.
 */
export class WeaponSystem {
  public activeWeapon: WeaponId = 'ump9';
  public isScoped = false;
  public isReloading = false;
  public ammo: Record<WeaponId, number> = {
    ump9: WEAPON_SPECS.ump9.magazineSize,
    awm: WEAPON_SPECS.awm.magazineSize
  };
  public grenades: Record<GrenadeType, number> = {
    frag: INITIAL_FRAG_GRENADES,
    smoke: INITIAL_SMOKE_GRENADES
  };

  private lastFireTime = 0;
  private reloadEndTime = 0;
  private muzzleLightTimer = 0;
  private readonly muzzleLight: THREE.PointLight;
  private readonly bullets: ActiveBullet[] = [];
  private readonly casings: ActiveCasing[] = [];
  private readonly projectiles: ActiveProjectile[] = [];
  private readonly effects: ActiveEffect[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly scopeOverlayEl = document.getElementById('sniper-scope');
  private readonly weaponHudEl = document.getElementById('weapon-hud');

  private readonly bulletNoseGeo: THREE.ConeGeometry;
  private readonly bulletBodyGeo: THREE.CylinderGeometry;
  private readonly tracerTailGeo: THREE.CylinderGeometry;
  private readonly bulletCopperMat: THREE.MeshStandardMaterial;
  private readonly tracerGlowMat: THREE.MeshBasicMaterial;
  private readonly casingGeo: THREE.CylinderGeometry;
  private readonly casingMat: THREE.MeshStandardMaterial;
  private readonly flashConeGeo: THREE.ConeGeometry;
  private readonly rippleGeo: THREE.RingGeometry;

  private readonly tmpCamDir = new THREE.Vector3();
  private readonly tmpCamRight = new THREE.Vector3();
  private readonly tmpMuzzlePos = new THREE.Vector3();
  private readonly tmpEjectPos = new THREE.Vector3();
  private readonly tmpAimTarget = new THREE.Vector3();
  private readonly tmpStepDir = new THREE.Vector3();
  private readonly tmpNextPos = new THREE.Vector3();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly sfx = new SoundEffects()
  ) {
    this.muzzleLight = new THREE.PointLight(0xffae42, 0, 14, 2);
    this.scene.add(this.muzzleLight);

    this.bulletNoseGeo = new THREE.ConeGeometry(0.015, 0.055, 6);
    this.bulletNoseGeo.rotateX(Math.PI / 2);
    this.bulletNoseGeo.translate(0, 0, 0.028);

    this.bulletBodyGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.05, 6);
    this.bulletBodyGeo.rotateX(Math.PI / 2);
    this.bulletBodyGeo.translate(0, 0, -0.025);

    this.tracerTailGeo = new THREE.CylinderGeometry(0.006, 0.018, 2.2, 6);
    this.tracerTailGeo.rotateX(Math.PI / 2);
    this.tracerTailGeo.translate(0, 0, -1.15);

    this.bulletCopperMat = new THREE.MeshStandardMaterial({
      color: 0xd97706,
      metalness: 0.88,
      roughness: 0.25
    });
    this.tracerGlowMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    this.casingGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.032, 6);
    this.casingMat = new THREE.MeshStandardMaterial({
      color: 0xeab308,
      metalness: 0.9,
      roughness: 0.24
    });

    this.flashConeGeo = new THREE.ConeGeometry(0.085, 0.32, 6);
    this.flashConeGeo.rotateX(Math.PI / 2);
    this.flashConeGeo.translate(0, 0, 0.16);

    this.rippleGeo = new THREE.RingGeometry(0.08, 0.18, 16);
    this.rippleGeo.rotateX(-Math.PI / 2);
  }

  public resetLoadout(): void {
    this.ammo.ump9 = WEAPON_SPECS.ump9.magazineSize;
    this.ammo.awm = WEAPON_SPECS.awm.magazineSize;
    this.grenades.frag = INITIAL_FRAG_GRENADES;
    this.grenades.smoke = INITIAL_SMOKE_GRENADES;
    this.isReloading = false;
    this.isScoped = false;
  }

  public spawnRemoteBullet(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    weapon: WeaponId,
    listenerPos: THREE.Vector3
  ): void {
    const normDir = dir.clone().normalize();
    const muzzleSpeed = weapon === 'awm' ? 460 : 240;
    const bulletGroup = this.createBulletMesh(weapon);
    bulletGroup.position.copy(origin);
    bulletGroup.lookAt(origin.clone().add(normDir));
    this.scene.add(bulletGroup);

    this.bullets.push({
      mesh: bulletGroup,
      position: origin.clone(),
      origin: origin.clone(),
      velocity: normDir.clone().multiplyScalar(muzzleSpeed),
      weapon,
      isLocal: false,
      distanceTraveled: 0,
      maxRange: WEAPON_SPECS[weapon].range
    });

    const dist = origin.distanceTo(listenerPos);
    if (dist < 140) {
      this.spawnMuzzleBlast(origin, normDir, weapon, false);
      this.sfx.playGunshot(weapon, dist);
    }
  }

  public spawnRemoteGrenade(type: GrenadeType, origin: Vec3, velocity: Vec3): void {
    const color = type === 'frag' ? 0x365314 : 0x94a3b8;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25 })
    );
    mesh.position.set(origin.x, origin.y, origin.z);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      velocity: new THREE.Vector3(velocity.x, velocity.y, velocity.z),
      type,
      fuseRemaining: type === 'frag' ? 2.2 : 1.5,
      isLocal: false
    });
  }

  public update(
    dt: number,
    input: InputState,
    terrain: Terrain,
    character: CharacterController,
    enemyHitboxes: THREE.Mesh[] = [],
    callbacks: WeaponCallbacks = {}
  ): { recoilPitch: number } {
    const now = performance.now();
    let recoilPitch = 0;

    if (this.muzzleLightTimer > 0) {
      this.muzzleLightTimer -= dt;
      if (this.muzzleLightTimer <= 0) {
        this.muzzleLight.intensity = 0;
      }
    }

    if (input.switchWeapon && input.switchWeapon !== this.activeWeapon) {
      this.activeWeapon = input.switchWeapon;
      this.isReloading = false;
      this.isScoped = false;
      character.setActiveWeapon(this.activeWeapon);
    }

    if (input.toggleScope && character.alive && !character.isSwimming) {
      this.isScoped = !this.isScoped;
    }
    if (!character.alive || character.isSwimming) {
      this.isScoped = false;
    }

    const spec = WEAPON_SPECS[this.activeWeapon];
    const targetFov = this.isScoped ? (spec.defaultScope === '6x' ? 14 : 45) : 65;
    if (Math.abs(this.camera.fov - targetFov) > 0.1) {
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * 16));
      this.camera.updateProjectionMatrix();
    }

    if (this.scopeOverlayEl) {
      this.scopeOverlayEl.style.display =
        this.isScoped && spec.defaultScope === '6x' ? 'block' : 'none';
    }

    if (this.isReloading && now >= this.reloadEndTime) {
      this.ammo[this.activeWeapon] = spec.magazineSize;
      this.isReloading = false;
    }

    if (input.reload && character.alive && !this.isReloading && this.ammo[this.activeWeapon] < spec.magazineSize) {
      this.startReload(now);
    }

    this.updateBullets(dt, terrain, enemyHitboxes, callbacks);
    this.updateCasings(dt, terrain);
    this.updateProjectiles(dt, terrain, callbacks);
    this.updateEffects(dt);

    if (
      character.alive &&
      input.fire &&
      !this.isReloading &&
      !character.isSwimming &&
      now - this.lastFireTime >= spec.fireIntervalMs
    ) {
      if (this.ammo[this.activeWeapon] > 0) {
        this.sfx.unlock();
        this.fireWeapon(now, terrain, character, enemyHitboxes, callbacks);
        character.triggerRecoil(this.activeWeapon === 'awm' ? 1.4 : 0.65);
        recoilPitch = spec.recoilPitch;
      } else {
        this.startReload(now);
      }
    }

    if (character.alive && input.throwFrag && this.grenades.frag > 0) {
      this.sfx.unlock();
      this.grenades.frag--;
      this.throwGrenade('frag', callbacks);
    }
    if (character.alive && input.throwSmoke && this.grenades.smoke > 0) {
      this.sfx.unlock();
      this.grenades.smoke--;
      this.throwGrenade('smoke', callbacks);
    }

    this.updateHud();

    return { recoilPitch };
  }

  private startReload(now: number): void {
    this.isReloading = true;
    this.isScoped = false;
    this.reloadEndTime = now + WEAPON_SPECS[this.activeWeapon].reloadTimeMs;
  }

  private createBulletMesh(weapon: WeaponId): THREE.Group {
    const bulletGroup = new THREE.Group();
    const nose = new THREE.Mesh(this.bulletNoseGeo, this.bulletCopperMat);
    const body = new THREE.Mesh(this.bulletBodyGeo, this.bulletCopperMat);
    const tracer = new THREE.Mesh(this.tracerTailGeo, this.tracerGlowMat);
    tracer.scale.set(1, 1, weapon === 'awm' ? 1.55 : 0.95);
    bulletGroup.add(nose, body, tracer);
    return bulletGroup;
  }

  private fireWeapon(
    now: number,
    terrain: Terrain,
    character: CharacterController,
    enemyHitboxes: THREE.Mesh[],
    callbacks: WeaponCallbacks
  ): void {
    const spec = WEAPON_SPECS[this.activeWeapon];
    this.lastFireTime = now;
    this.ammo[this.activeWeapon]--;

    const spread = this.isScoped ? spec.spreadRad * 0.25 : spec.spreadRad;
    this.tmpCamDir
      .set((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, -1)
      .normalize()
      .applyQuaternion(this.camera.quaternion);

    this.raycaster.set(this.camera.position, this.tmpCamDir);
    this.raycaster.far = spec.range;
    const aimTargets: THREE.Object3D[] = enemyHitboxes.length > 0
      ? [terrain.mesh, terrain.propGroup, ...enemyHitboxes]
      : [terrain.mesh, terrain.propGroup];
    const camHits = this.raycaster.intersectObjects(aimTargets, true);

    let aimDist = camHits.length > 0 ? camHits[0].distance : spec.range;
    if (this.camera.position.y > WATER_LEVEL && this.tmpCamDir.y < -0.001) {
      const tWater = (WATER_LEVEL - this.camera.position.y) / this.tmpCamDir.y;
      if (tWater > 0 && tWater < aimDist) aimDist = tWater;
    }
    this.tmpAimTarget.copy(this.camera.position).addScaledVector(this.tmpCamDir, Math.max(4.5, aimDist));

    character.mesh.updateMatrixWorld(true);
    character.getMuzzleWorldPosition(this.tmpMuzzlePos);
    character.getEjectionPortWorldPosition(this.tmpEjectPos);

    const launchDir = this.tmpAimTarget.clone().sub(this.tmpMuzzlePos);
    if (launchDir.lengthSq() < 1.0 || launchDir.dot(this.tmpCamDir) < 0.25) {
      launchDir.copy(this.tmpCamDir);
    } else {
      launchDir.normalize();
    }

    const muzzleSpeed = this.activeWeapon === 'awm' ? 460 : 240;
    const velocity = launchDir.clone().multiplyScalar(muzzleSpeed);

    const bulletGroup = this.createBulletMesh(this.activeWeapon);
    bulletGroup.position.copy(this.tmpMuzzlePos);
    bulletGroup.lookAt(this.tmpMuzzlePos.clone().add(launchDir));
    this.scene.add(bulletGroup);

    this.bullets.push({
      mesh: bulletGroup,
      position: this.tmpMuzzlePos.clone(),
      origin: this.tmpMuzzlePos.clone(),
      velocity,
      weapon: this.activeWeapon,
      isLocal: true,
      distanceTraveled: 0,
      maxRange: spec.range
    });

    this.spawnMuzzleBlast(this.tmpMuzzlePos, launchDir, this.activeWeapon, true);
    this.spawnShellCasing(this.tmpEjectPos, launchDir);
    this.sfx.playGunshot(this.activeWeapon, 0);

    callbacks.onFire?.(
      { x: this.tmpMuzzlePos.x, y: this.tmpMuzzlePos.y, z: this.tmpMuzzlePos.z },
      { x: launchDir.x, y: launchDir.y, z: launchDir.z },
      this.activeWeapon
    );
  }

  private spawnMuzzleBlast(muzzlePos: THREE.Vector3, dir: THREE.Vector3, weapon: WeaponId, withLight: boolean): void {
    if (withLight) {
      this.muzzleLight.position.copy(muzzlePos).addScaledVector(dir, 0.25);
      this.muzzleLight.intensity = weapon === 'awm' ? 9.5 : 6.0;
      this.muzzleLightTimer = 0.055;
    }

    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffd27d,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const flash = new THREE.Mesh(this.flashConeGeo, flashMat);
    flash.position.copy(muzzlePos);
    flash.lookAt(muzzlePos.clone().add(dir));
    flash.rotateZ(Math.random() * Math.PI * 2);
    const s = weapon === 'awm' ? 1.45 : 0.95;
    flash.scale.set(s, s, s * (0.9 + Math.random() * 0.35));
    this.scene.add(flash);
    this.effects.push({
      mesh: flash,
      life: 0.055,
      maxLife: 0.055,
      initialOpacity: 0.92,
      expandRate: 2.5
    });

    const smoke = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.06, 0),
      new THREE.MeshStandardMaterial({ color: 0xd1d5db, transparent: true, opacity: 0.42, roughness: 1 })
    );
    smoke.position.copy(muzzlePos).addScaledVector(dir, 0.14);
    this.scene.add(smoke);
    this.effects.push({
      mesh: smoke,
      velocity: dir.clone().multiplyScalar(1.8).add(new THREE.Vector3(0, 0.65, 0)),
      life: 0.36,
      maxLife: 0.36,
      initialOpacity: 0.42,
      expandRate: 3.2
    });
  }

  private spawnShellCasing(ejectPos: THREE.Vector3, dir: THREE.Vector3): void {
    this.tmpCamRight.crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
    const casing = new THREE.Mesh(this.casingGeo, this.casingMat);
    casing.position.copy(ejectPos);
    casing.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
    this.scene.add(casing);

    const ejectVel = new THREE.Vector3()
      .addScaledVector(this.tmpCamRight, 2.2 + Math.random() * 1.1)
      .addScaledVector(dir, -0.4 + Math.random() * 0.5)
      .add(new THREE.Vector3(0, 2.0 + Math.random() * 0.8, 0));

    this.casings.push({
      mesh: casing,
      velocity: ejectVel,
      spin: new THREE.Vector3(14 + Math.random() * 12, 10 + Math.random() * 10, 18 + Math.random() * 12),
      life: 1.8,
      bounces: 0
    });
  }

  private updateBullets(
    dt: number,
    terrain: Terrain,
    enemyHitboxes: THREE.Mesh[],
    callbacks: WeaponCallbacks
  ): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.velocity.y -= 9.81 * dt;

      this.tmpNextPos.copy(b.position).addScaledVector(b.velocity, dt);
      this.tmpStepDir.subVectors(this.tmpNextPos, b.position);
      const stepDist = this.tmpStepDir.length();
      if (stepDist < 1e-5) continue;
      this.tmpStepDir.divideScalar(stepDist);

      this.raycaster.set(b.position, this.tmpStepDir);
      this.raycaster.far = stepDist;

      const targets: THREE.Object3D[] = b.isLocal && enemyHitboxes.length > 0
        ? [terrain.mesh, terrain.propGroup, ...enemyHitboxes]
        : [terrain.mesh, terrain.propGroup];
      const hits = this.raycaster.intersectObjects(targets, true);

      let hitWater = false;
      let hitPoint: THREE.Vector3 | null = null;
      let hitDist = stepDist + 1;
      let hitSoldierId: string | null = null;
      let hitHead = false;

      if (hits.length > 0) {
        hitPoint = hits[0].point;
        hitDist = hits[0].distance;
        const ud = hits[0].object.userData;
        if (ud && typeof ud.soldierId === 'string') {
          hitSoldierId = ud.soldierId;
          hitHead = Boolean(ud.isHead);
        }
      }

      if (b.position.y > WATER_LEVEL && this.tmpNextPos.y <= WATER_LEVEL) {
        const tWater = (WATER_LEVEL - b.position.y) / (this.tmpNextPos.y - b.position.y);
        const waterDist = tWater * stepDist;
        if (waterDist >= 0 && waterDist < hitDist) {
          hitPoint = b.position.clone().lerp(this.tmpNextPos, tWater);
          hitWater = true;
          hitSoldierId = null;
        }
      }

      if (hitPoint) {
        if (hitSoldierId && b.isLocal) {
          this.spawnBloodImpact(hitPoint, hitHead);
          callbacks.onEnemyHit?.(
            hitSoldierId,
            b.weapon,
            { x: b.origin.x, y: b.origin.y, z: b.origin.z },
            { x: hitPoint.x, y: hitPoint.y, z: hitPoint.z },
            hitHead
          );
        } else {
          this.spawnImpactEffect(hitPoint, hitWater);
        }
        this.scene.remove(b.mesh);
        this.bullets.splice(i, 1);
        continue;
      }

      b.position.copy(this.tmpNextPos);
      b.distanceTraveled += stepDist;
      b.mesh.position.copy(b.position);
      b.mesh.lookAt(this.tmpNextPos.copy(b.position).add(b.velocity));

      if (b.distanceTraveled >= b.maxRange || b.position.y < -20) {
        this.scene.remove(b.mesh);
        this.bullets.splice(i, 1);
      }
    }
  }

  private spawnBloodImpact(point: THREE.Vector3, headshot: boolean): void {
    const count = headshot ? 7 : 4;
    for (let k = 0; k < count; k++) {
      const puff = new THREE.Mesh(
        new THREE.SphereGeometry(headshot ? 0.08 : 0.06, 5, 5),
        new THREE.MeshBasicMaterial({ color: headshot ? 0xef4444 : 0xb91c1c, transparent: true, opacity: 0.9 })
      );
      puff.position.copy(point);
      this.scene.add(puff);
      this.effects.push({
        mesh: puff,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3.2,
          0.8 + Math.random() * 2.0,
          (Math.random() - 0.5) * 3.2
        ),
        life: 0.28,
        maxLife: 0.28,
        initialOpacity: 0.9,
        expandRate: 1.5,
        gravity: 9.5
      });
    }
  }

  private spawnImpactEffect(point: THREE.Vector3, hitWater: boolean): void {
    const listenerDist = point.distanceTo(this.camera.position);
    if (hitWater) {
      if (listenerDist < 90) this.sfx.playWaterSplash(listenerDist);
      for (let k = 0; k < 5; k++) {
        const drop = new THREE.Mesh(
          new THREE.SphereGeometry(0.09, 6, 6),
          new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.8 })
        );
        drop.position.copy(point);
        this.scene.add(drop);
        this.effects.push({
          mesh: drop,
          velocity: new THREE.Vector3(
            (Math.random() - 0.5) * 2.6,
            2.6 + Math.random() * 2.4,
            (Math.random() - 0.5) * 2.6
          ),
          life: 0.48,
          maxLife: 0.48,
          initialOpacity: 0.8,
          expandRate: 1.1,
          gravity: 11.5
        });
      }
      const ripple = new THREE.Mesh(
        this.rippleGeo,
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.65, side: THREE.DoubleSide })
      );
      ripple.position.set(point.x, WATER_LEVEL + 0.04, point.z);
      this.scene.add(ripple);
      this.effects.push({
        mesh: ripple,
        life: 0.65,
        maxLife: 0.65,
        initialOpacity: 0.65,
        expandRate: 7.5
      });
    } else {
      for (let k = 0; k < 3; k++) {
        const spark = new THREE.Mesh(
          new THREE.SphereGeometry(0.055, 5, 5),
          new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95 })
        );
        spark.position.copy(point);
        this.scene.add(spark);
        this.effects.push({
          mesh: spark,
          velocity: new THREE.Vector3(
            (Math.random() - 0.5) * 4.5,
            1.2 + Math.random() * 2.6,
            (Math.random() - 0.5) * 4.5
          ),
          life: 0.22,
          maxLife: 0.22,
          initialOpacity: 0.95,
          expandRate: 0.5,
          gravity: 12.0
        });
      }

      const dust = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.14, 0),
        new THREE.MeshStandardMaterial({ color: 0x9ca3af, transparent: true, opacity: 0.55, roughness: 1 })
      );
      dust.position.copy(point);
      this.scene.add(dust);
      this.effects.push({
        mesh: dust,
        velocity: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.9, (Math.random() - 0.5) * 0.4),
        life: 0.45,
        maxLife: 0.45,
        initialOpacity: 0.55,
        expandRate: 3.4
      });
    }
  }

  private updateCasings(dt: number, terrain: Terrain): void {
    for (let i = this.casings.length - 1; i >= 0; i--) {
      const c = this.casings[i];
      c.life -= dt;
      c.velocity.y -= 14.5 * dt;
      c.mesh.position.addScaledVector(c.velocity, dt);
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.y += c.spin.y * dt;
      c.mesh.rotation.z += c.spin.z * dt;

      const groundY = terrain.getSupportHeightAt(c.mesh.position.x, c.mesh.position.z, c.mesh.position.y) + 0.015;
      if (c.mesh.position.y <= groundY) {
        c.mesh.position.y = groundY;
        if (c.bounces < 2) {
          c.velocity.y = Math.abs(c.velocity.y) * 0.42;
          c.velocity.x *= 0.55;
          c.velocity.z *= 0.55;
          c.spin.multiplyScalar(0.5);
          c.bounces++;
        } else {
          c.velocity.set(0, 0, 0);
          c.spin.set(0, 0, 0);
        }
      }

      if (c.life <= 0) {
        this.scene.remove(c.mesh);
        this.casings.splice(i, 1);
      }
    }
  }

  private throwGrenade(type: GrenadeType, callbacks: WeaponCallbacks): void {
    const color = type === 'frag' ? 0x365314 : 0x94a3b8;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25 })
    );
    const dir = new THREE.Vector3(0, 0.25, -1).normalize().applyQuaternion(this.camera.quaternion);
    const origin = this.camera.position.clone().addScaledVector(dir, 1.4);
    const velocity = dir.multiplyScalar(19);

    mesh.position.copy(origin);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      velocity,
      type,
      fuseRemaining: type === 'frag' ? 2.2 : 1.5,
      isLocal: true
    });

    callbacks.onThrowGrenade?.(
      type,
      { x: origin.x, y: origin.y, z: origin.z },
      { x: velocity.x, y: velocity.y, z: velocity.z }
    );
  }

  private updateProjectiles(dt: number, terrain: Terrain, callbacks: WeaponCallbacks): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      const prevY = p.mesh.position.y;
      p.velocity.y -= 18 * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);

      const groundY = terrain.getSupportHeightAt(p.mesh.position.x, p.mesh.position.z, prevY) + 0.14;
      if (p.mesh.position.y < groundY) {
        p.mesh.position.y = groundY;
        p.velocity.y *= -0.35;
        p.velocity.x *= 0.65;
        p.velocity.z *= 0.65;
      }

      p.fuseRemaining -= dt;
      if (p.fuseRemaining <= 0) {
        this.detonateGrenade(p, callbacks);
        this.scene.remove(p.mesh);
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        this.projectiles.splice(i, 1);
      }
    }
  }

  private detonateGrenade(p: ActiveProjectile, callbacks: WeaponCallbacks): void {
    if (p.type === 'frag') {
      const blast = new THREE.Mesh(
        new THREE.SphereGeometry(0.9, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.9 })
      );
      blast.position.copy(p.mesh.position);
      this.scene.add(blast);
      this.effects.push({
        mesh: blast,
        life: 0.42,
        maxLife: 0.42,
        initialOpacity: 0.9,
        expandRate: 14
      });
      this.sfx.playExplosion(p.mesh.position.distanceTo(this.camera.position));
      if (p.isLocal) {
        callbacks.onFragDetonate?.({
          x: p.mesh.position.x,
          y: p.mesh.position.y,
          z: p.mesh.position.z
        });
      }
    } else {
      for (let i = 0; i < 6; i++) {
        const smoke = new THREE.Mesh(
          new THREE.IcosahedronGeometry(1.1, 1),
          new THREE.MeshStandardMaterial({ color: 0xd1d5db, transparent: true, opacity: 0.58, roughness: 1 })
        );
        smoke.position.copy(p.mesh.position).add(
          new THREE.Vector3((Math.random() - 0.5) * 1.4, Math.random() * 0.6, (Math.random() - 0.5) * 1.4)
        );
        this.scene.add(smoke);
        this.effects.push({
          mesh: smoke,
          velocity: new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.35, (Math.random() - 0.5) * 0.6),
          life: 8.5,
          maxLife: 8.5,
          initialOpacity: 0.58,
          expandRate: 1.35
        });
      }
    }
  }

  private updateEffects(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      if (e.velocity) {
        e.mesh.position.addScaledVector(e.velocity, dt);
        if (e.gravity) e.velocity.y -= e.gravity * dt;
      }
      e.mesh.scale.addScalar(e.expandRate * dt);
      const mat = e.mesh.material;
      if (mat instanceof THREE.MeshBasicMaterial || mat instanceof THREE.MeshStandardMaterial) {
        mat.opacity = Math.max(0, (e.life / e.maxLife) * e.initialOpacity);
      }
      if (e.life <= 0) {
        this.scene.remove(e.mesh);
        if (e.mesh.geometry !== this.flashConeGeo && e.mesh.geometry !== this.rippleGeo) {
          e.mesh.geometry.dispose();
        }
        (e.mesh.material as THREE.Material).dispose();
        this.effects.splice(i, 1);
      }
    }
  }

  private updateHud(): void {
    if (!this.weaponHudEl) return;
    const spec = WEAPON_SPECS[this.activeWeapon];
    const ammoText = this.isReloading ? 'RELOADING...' : `${this.ammo[this.activeWeapon]} / ∞`;
    this.weaponHudEl.innerHTML = `
      <div class="weapon-name">[1] UMP9 | [2] AWM — Active: <strong>${spec.name}</strong> (${spec.defaultScope.toUpperCase()})</div>
      <div class="weapon-ammo">${ammoText}</div>
      <div class="grenade-row">Frag [G]: ${this.grenades.frag} &nbsp;|&nbsp; Smoke [T]: ${this.grenades.smoke}</div>
    `;
  }
}
