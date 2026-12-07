import * as THREE from 'three';
import {
  GrenadeType,
  INITIAL_FRAG_GRENADES,
  INITIAL_SMOKE_GRENADES,
  WEAPON_SPECS,
  WeaponId
} from '@browser-tdm/shared';
import { InputState } from '../controls/InputManager';
import { Terrain } from '../game/Terrain';

interface ActiveProjectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  type: GrenadeType;
  fuseRemaining: number;
}

interface ActiveEffect {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  expandRate: number;
}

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
  private readonly projectiles: ActiveProjectile[] = [];
  private readonly effects: ActiveEffect[] = [];
  private readonly raycaster = new THREE.Raycaster();
  private readonly scopeOverlayEl = document.getElementById('sniper-scope');
  private readonly weaponHudEl = document.getElementById('weapon-hud');

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera
  ) {}

  public update(dt: number, input: InputState, terrain: Terrain): { recoilPitch: number } {
    const now = performance.now();
    let recoilPitch = 0;

    // Weapon switching
    if (input.switchWeapon && input.switchWeapon !== this.activeWeapon) {
      this.activeWeapon = input.switchWeapon;
      this.isReloading = false;
      this.isScoped = false;
    }

    // Scope / ADS toggle
    if (input.toggleScope) {
      this.isScoped = !this.isScoped;
    }

    // Smooth FOV zoom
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

    // Reload completion
    if (this.isReloading && now >= this.reloadEndTime) {
      this.ammo[this.activeWeapon] = spec.magazineSize;
      this.isReloading = false;
    }

    // Manual reload
    if (input.reload && !this.isReloading && this.ammo[this.activeWeapon] < spec.magazineSize) {
      this.startReload(now);
    }

    // Firing
    if (input.fire && !this.isReloading && now - this.lastFireTime >= spec.fireIntervalMs) {
      if (this.ammo[this.activeWeapon] > 0) {
        this.fireWeapon(now, terrain);
        recoilPitch = spec.recoilPitch;
      } else {
        this.startReload(now);
      }
    }

    // Grenades
    if (input.throwFrag && this.grenades.frag > 0) {
      this.grenades.frag--;
      this.throwGrenade('frag');
    }
    if (input.throwSmoke && this.grenades.smoke > 0) {
      this.grenades.smoke--;
      this.throwGrenade('smoke');
    }

    this.updateProjectiles(dt, terrain);
    this.updateEffects(dt);
    this.updateHud();

    return { recoilPitch };
  }

  private startReload(now: number): void {
    this.isReloading = true;
    this.isScoped = false;
    this.reloadEndTime = now + WEAPON_SPECS[this.activeWeapon].reloadTimeMs;
  }

  private fireWeapon(now: number, terrain: Terrain): void {
    const spec = WEAPON_SPECS[this.activeWeapon];
    this.lastFireTime = now;
    this.ammo[this.activeWeapon]--;

    // Raycast from camera center with configurable spread
    const spread = this.isScoped ? spec.spreadRad * 0.25 : spec.spreadRad;
    const dir = new THREE.Vector3(
      (Math.random() - 0.5) * spread,
      (Math.random() - 0.5) * spread,
      -1
    )
      .normalize()
      .applyQuaternion(this.camera.quaternion);

    const origin = this.camera.position.clone().addScaledVector(dir, 1.2);
    this.raycaster.set(origin, dir);
    this.raycaster.far = spec.range;

    const hits = this.raycaster.intersectObjects([terrain.mesh, terrain.propGroup], true);
    const endPoint =
      hits.length > 0 ? hits[0].point : origin.clone().addScaledVector(dir, spec.range);

    // Bullet tracer
    const tracerGeo = new THREE.BufferGeometry().setFromPoints([origin, endPoint]);
    const tracerMat = new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.85 });
    const tracer = new THREE.Line(tracerGeo, tracerMat);
    this.scene.add(tracer);
    setTimeout(() => {
      this.scene.remove(tracer);
      tracerGeo.dispose();
      tracerMat.dispose();
    }, 65);

    // Impact spark
    if (hits.length > 0) {
      const spark = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.9 })
      );
      spark.position.copy(endPoint);
      this.scene.add(spark);
      this.effects.push({ mesh: spark, life: 0.22, maxLife: 0.22, expandRate: 2.5 });
    }
  }

  private throwGrenade(type: GrenadeType): void {
    const color = type === 'frag' ? 0x365314 : 0x94a3b8;
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.6 })
    );
    const dir = new THREE.Vector3(0, 0.25, -1).normalize().applyQuaternion(this.camera.quaternion);
    mesh.position.copy(this.camera.position).addScaledVector(dir, 1.4);
    mesh.castShadow = true;
    this.scene.add(mesh);

    this.projectiles.push({
      mesh,
      velocity: dir.multiplyScalar(19),
      type,
      fuseRemaining: type === 'frag' ? 2.2 : 1.5
    });
  }

  private updateProjectiles(dt: number, terrain: Terrain): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.velocity.y -= 18 * dt;
      p.mesh.position.addScaledVector(p.velocity, dt);

      const groundY = terrain.getHeightAt(p.mesh.position.x, p.mesh.position.z) + 0.14;
      if (p.mesh.position.y < groundY) {
        p.mesh.position.y = groundY;
        p.velocity.y *= -0.35;
        p.velocity.x *= 0.65;
        p.velocity.z *= 0.65;
      }

      p.fuseRemaining -= dt;
      if (p.fuseRemaining <= 0) {
        this.detonateGrenade(p);
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private detonateGrenade(p: ActiveProjectile): void {
    if (p.type === 'frag') {
      const blast = new THREE.Mesh(
        new THREE.SphereGeometry(0.8, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 })
      );
      blast.position.copy(p.mesh.position);
      this.scene.add(blast);
      this.effects.push({ mesh: blast, life: 0.45, maxLife: 0.45, expandRate: 14 });
    } else {
      const smoke = new THREE.Mesh(
        new THREE.SphereGeometry(1.2, 12, 12),
        new THREE.MeshStandardMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.68, roughness: 1 })
      );
      smoke.position.copy(p.mesh.position);
      this.scene.add(smoke);
      this.effects.push({ mesh: smoke, life: 8.0, maxLife: 8.0, expandRate: 1.6 });
    }
  }

  private updateEffects(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      e.mesh.scale.addScalar(e.expandRate * dt);
      const mat = e.mesh.material;
      if (mat instanceof THREE.MeshBasicMaterial || mat instanceof THREE.MeshStandardMaterial) {
        mat.opacity = Math.max(0, (e.life / e.maxLife) * 0.8);
      }
      if (e.life <= 0) {
        this.scene.remove(e.mesh);
        e.mesh.geometry.dispose();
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
