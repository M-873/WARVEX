import * as THREE from 'three';
import { PlayerStance, TeamId, WeaponId } from '@browser-tdm/shared';
import { createCamoFabricPBR, PBRTextureSet } from './PBRTextures';

interface TeamMaterialSet {
  shirt: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  vest: THREE.MeshStandardMaterial;
  helmet: THREE.MeshStandardMaterial;
  armband: THREE.MeshStandardMaterial;
}

export interface SoldierPoseInput {
  dt: number;
  vx: number;
  vz: number;
  yaw: number;
  aimPitch: number;
  stance: PlayerStance;
  isGrounded: boolean;
  isSwimming: boolean;
  isSprinting: boolean;
  isScoped: boolean;
  isReloading: boolean;
  isFiring: boolean;
  activeWeapon: WeaponId;
  alive?: boolean;
}

/**
 * Shared articulated tactical soldier skeleton, team PBR materials, 2-bone arm IK,
 * rifle carry/aim/sprint/reload poses, and hitboxes for both local & remote soldiers.
 */
export class SoldierRig {
  private static teamMaterials: Partial<Record<TeamId, TeamMaterialSet>> = {};
  private static sharedSkinMat: THREE.MeshStandardMaterial | null = null;
  private static sharedBootMat: THREE.MeshStandardMaterial | null = null;
  private static sharedGloveMat: THREE.MeshStandardMaterial | null = null;
  private static sharedGunMat: THREE.MeshStandardMaterial | null = null;
  private static sharedPolymerMat: THREE.MeshStandardMaterial | null = null;
  private static sharedLensMat: THREE.MeshStandardMaterial | null = null;
  private static sharedAwmStockMat: THREE.MeshStandardMaterial | null = null;
  private static sharedEyeWhiteMat: THREE.MeshStandardMaterial | null = null;
  private static sharedPupilMat: THREE.MeshStandardMaterial | null = null;
  private static sharedHairMat: THREE.MeshStandardMaterial | null = null;
  private static sharedMouthMat: THREE.MeshStandardMaterial | null = null;

  public readonly root = new THREE.Group();
  public readonly pelvis = new THREE.Group();
  public readonly torsoGroup = new THREE.Group();
  public readonly headPivot = new THREE.Group();
  public readonly faceDetailGroup = new THREE.Group();

  public readonly rightHipPivot = new THREE.Group();
  public readonly rightKneePivot = new THREE.Group();
  public readonly rightAnklePivot = new THREE.Group();
  public readonly leftHipPivot = new THREE.Group();
  public readonly leftKneePivot = new THREE.Group();
  public readonly leftAnklePivot = new THREE.Group();

  public readonly rightShoulderPivot = new THREE.Group();
  public readonly rightElbowPivot = new THREE.Group();
  public readonly rightHandPivot = new THREE.Group();
  public readonly leftShoulderPivot = new THREE.Group();
  public readonly leftElbowPivot = new THREE.Group();
  public readonly leftHandPivot = new THREE.Group();

  public readonly weaponAnchor = new THREE.Group();
  public readonly ump9Group = new THREE.Group();
  public readonly awmGroup = new THREE.Group();
  public readonly umpMuzzle = new THREE.Object3D();
  public readonly umpEject = new THREE.Object3D();
  public readonly awmMuzzle = new THREE.Object3D();
  public readonly awmEject = new THREE.Object3D();
  public readonly hitboxMeshes: THREE.Mesh[] = [];

  private activeWeapon: WeaponId = 'ump9';
  private walkPhase = 0;
  private idlePhase = Math.random() * Math.PI * 2;
  private combatHoldTimer = 0;
  private aimBlend = 0;
  private sprintBlend = 0;
  private recoilKick = 0;
  private reloadTimer = 0;
  private wasReloading = false;
  private deathTilt = 0;

  private readonly upperArmLen = 0.29;
  private readonly foreArmLen = 0.28;
  private readonly rightShoulderPos = new THREE.Vector3(-0.205, 0.43, 0.0);
  private readonly leftShoulderPos = new THREE.Vector3(0.205, 0.43, 0.0);

  private readonly tmpTargetRight = new THREE.Vector3();
  private readonly tmpTargetLeft = new THREE.Vector3();
  private readonly tmpReloadPos = new THREE.Vector3();
  private readonly tmpD = new THREE.Vector3();
  private readonly tmpU = new THREE.Vector3();
  private readonly tmpP = new THREE.Vector3();
  private readonly tmpElbow = new THREE.Vector3();
  private readonly tmpX = new THREE.Vector3();
  private readonly tmpY = new THREE.Vector3();
  private readonly tmpZ = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpUpperQ = new THREE.Quaternion();
  private readonly tmpUpperInvQ = new THREE.Quaternion();
  private readonly tmpForeQ = new THREE.Quaternion();

  constructor(team: TeamId, soldierId?: string) {
    this.buildRig(team, soldierId);
  }

  private static getTeamMaterials(team: TeamId): TeamMaterialSet {
    const cached = this.teamMaterials[team];
    if (cached) return cached;

    const toMat = (pbr: PBRTextureSet, rough: number) =>
      new THREE.MeshStandardMaterial({
        map: pbr.map,
        normalMap: pbr.normalMap,
        roughnessMap: pbr.roughnessMap,
        roughness: rough
      });

    const isAlpha = team === 'alpha';
    const shirtPBR = createCamoFabricPBR(
      isAlpha
        ? [
            [58, 72, 52],
            [44, 56, 40],
            [78, 84, 58],
            [36, 42, 34]
          ]
        : [
            [68, 42, 40],
            [48, 34, 34],
            [88, 56, 48],
            [36, 28, 30]
          ],
      2,
      2
    );
    const pantsPBR = createCamoFabricPBR(
      isAlpha
        ? [
            [72, 66, 52],
            [56, 52, 42],
            [86, 78, 62]
          ]
        : [
            [46, 46, 50],
            [36, 36, 40],
            [58, 56, 62]
          ],
      2,
      2
    );
    const vestPBR = createCamoFabricPBR(
      isAlpha
        ? [
            [34, 42, 52],
            [44, 52, 64],
            [26, 32, 40]
          ]
        : [
            [48, 28, 28],
            [62, 34, 34],
            [32, 22, 22]
          ],
      2,
      2
    );

    const mats: TeamMaterialSet = {
      shirt: toMat(shirtPBR, 0.85),
      pants: toMat(pantsPBR, 0.86),
      vest: toMat(vestPBR, 0.72),
      helmet: new THREE.MeshStandardMaterial({
        color: isAlpha ? 0x2f3e46 : 0x452727,
        roughness: 0.44,
        metalness: 0.28
      }),
      armband: new THREE.MeshStandardMaterial({
        color: isAlpha ? 0x0ea5e9 : 0xef4444,
        roughness: 0.55
      })
    };
    this.teamMaterials[team] = mats;
    return mats;
  }

  private static getSharedMats() {
    if (!this.sharedSkinMat) {
      this.sharedSkinMat = new THREE.MeshStandardMaterial({ color: 0xcf9b7e, roughness: 0.65 });
      this.sharedBootMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.78 });
      this.sharedGloveMat = new THREE.MeshStandardMaterial({ color: 0x22201e, roughness: 0.82 });
      this.sharedGunMat = new THREE.MeshStandardMaterial({ color: 0x181a1e, roughness: 0.34, metalness: 0.78 });
      this.sharedPolymerMat = new THREE.MeshStandardMaterial({ color: 0x2a2d34, roughness: 0.58, metalness: 0.25 });
      this.sharedLensMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.1, metalness: 0.9 });
      this.sharedAwmStockMat = new THREE.MeshStandardMaterial({ color: 0x3b5916, roughness: 0.68 });
      this.sharedEyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3 });
      this.sharedPupilMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2 });
      this.sharedHairMat = new THREE.MeshStandardMaterial({ color: 0x1c1917, roughness: 0.9 });
      this.sharedMouthMat = new THREE.MeshStandardMaterial({ color: 0x9f5a4c, roughness: 0.7 });
    }
    return {
      skinMat: this.sharedSkinMat,
      bootMat: this.sharedBootMat!,
      gloveMat: this.sharedGloveMat!,
      gunMat: this.sharedGunMat!,
      gunPolymerMat: this.sharedPolymerMat!,
      lensMat: this.sharedLensMat!,
      awmStockMat: this.sharedAwmStockMat!,
      eyeWhiteMat: this.sharedEyeWhiteMat!,
      pupilMat: this.sharedPupilMat!,
      darkHairMat: this.sharedHairMat!,
      mouthMat: this.sharedMouthMat!
    };
  }

  private buildRig(team: TeamId, soldierId?: string): void {
    const isLocal = !soldierId;
    const teamMats = SoldierRig.getTeamMaterials(team);
    const {
      skinMat,
      bootMat,
      gloveMat,
      gunMat,
      gunPolymerMat,
      lensMat,
      awmStockMat,
      eyeWhiteMat,
      pupilMat,
      darkHairMat,
      mouthMat
    } = SoldierRig.getSharedMats();

    const tagHitbox = (mesh: THREE.Mesh, isHead: boolean) => {
      if (!soldierId) return;
      mesh.userData = { soldierId, team, isHead };
      this.hitboxMeshes.push(mesh);
    };

    this.pelvis.position.y = 0.9;
    this.root.add(this.pelvis);

    const pelvisMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.145, 0.17, 12), teamMats.pants);
    pelvisMesh.castShadow = true;
    tagHitbox(pelvisMesh, false);
    this.pelvis.add(pelvisMesh);

    const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.165, 0.055, 12), bootMat);
    belt.position.y = 0.06;
    this.pelvis.add(belt);

    const buildLeg = (
      hipPivot: THREE.Group,
      kneePivot: THREE.Group,
      anklePivot: THREE.Group,
      xOffset: number
    ) => {
      hipPivot.position.set(xOffset, -0.02, 0);
      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.26, 6, 10), teamMats.pants);
      thigh.position.y = -0.2;
      thigh.castShadow = true;
      tagHitbox(thigh, false);

      kneePivot.position.set(0, -0.4, 0);
      const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), teamMats.pants);
      const kneePad = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.105, 0.055), bootMat);
      kneePad.position.set(0, 0.0, 0.062);

      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.064, 0.26, 6, 10), teamMats.pants);
      shin.position.y = -0.2;
      shin.castShadow = isLocal;
      tagHitbox(shin, false);

      anklePivot.position.set(0, -0.4, 0);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.11, 0.24), bootMat);
      boot.position.set(0, -0.045, 0.045);
      boot.castShadow = isLocal;

      anklePivot.add(boot);
      kneePivot.add(kneeCap, kneePad, shin, anklePivot);
      hipPivot.add(thigh, kneePivot);
      this.pelvis.add(hipPivot);
    };

    buildLeg(this.rightHipPivot, this.rightKneePivot, this.rightAnklePivot, -0.105);
    buildLeg(this.leftHipPivot, this.leftKneePivot, this.leftAnklePivot, 0.105);

    this.torsoGroup.position.y = 0.08;
    this.pelvis.add(this.torsoGroup);

    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.178, 0.28, 8, 12), teamMats.shirt);
    chest.scale.set(1.12, 1, 0.72);
    chest.position.y = 0.26;
    chest.castShadow = true;
    tagHitbox(chest, false);

    const vest = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.36, 0.24), teamMats.vest);
    vest.position.y = 0.28;
    vest.castShadow = true;
    tagHitbox(vest, false);

    for (const px of [-0.095, 0, 0.095]) {
      const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.125, 0.052), teamMats.vest);
      pouch.position.set(px, 0.2, 0.135);
      this.torsoGroup.add(pouch);
    }

    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.39, 0.165), teamMats.vest);
    backpack.position.set(0, 0.29, -0.185);
    backpack.castShadow = true;

    this.torsoGroup.add(chest, vest, backpack);

    this.headPivot.position.set(0, 0.5, 0);
    this.torsoGroup.add(this.headPivot);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.1, 10), skinMat);
    neck.position.y = 0.04;

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.132, 14, 14), skinMat);
    head.scale.set(0.92, 1.05, 0.96);
    head.position.y = 0.18;
    head.castShadow = true;
    tagHitbox(head, true);

    this.headPivot.add(this.faceDetailGroup);
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 6, 6), eyeWhiteMat);
      eye.position.set(side * 0.043, 0.195, 0.114);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 6), pupilMat);
      pupil.position.set(side * 0.043, 0.195, 0.128);
      const brow = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.009, 0.012), darkHairMat);
      brow.position.set(side * 0.043, 0.222, 0.118);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), skinMat);
      ear.scale.set(0.45, 0.95, 0.7);
      ear.position.set(side * 0.122, 0.18, 0.0);
      this.faceDetailGroup.add(eye, pupil, brow, ear);
    }

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.044, 6), skinMat);
    nose.rotation.x = Math.PI * 0.35;
    nose.position.set(0, 0.175, 0.13);

    const mouth = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.012, 0.012), mouthMat);
    mouth.position.set(0, 0.135, 0.12);
    this.faceDetailGroup.add(nose, mouth);

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.154, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      teamMats.helmet
    );
    helmet.position.y = 0.2;
    helmet.castShadow = true;
    tagHitbox(helmet, true);

    const helmetBand = new THREE.Mesh(new THREE.CylinderGeometry(0.156, 0.156, 0.028, 14), teamMats.armband);
    helmetBand.position.y = 0.21;

    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.05, 0.078), gunMat);
    goggles.position.set(0, 0.235, 0.108);

    this.headPivot.add(neck, head, helmet, helmetBand, goggles);

    const buildArm = (
      shoulderPivot: THREE.Group,
      elbowPivot: THREE.Group,
      handPivot: THREE.Group,
      shoulderPos: THREE.Vector3
    ) => {
      shoulderPivot.position.copy(shoulderPos);

      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 8), teamMats.shirt);
      const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.18, 6, 8), teamMats.shirt);
      upperArm.position.y = -this.upperArmLen * 0.5;
      upperArm.castShadow = true;

      const armband = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.056, 0.055, 10), teamMats.armband);
      armband.position.y = -0.11;

      elbowPivot.position.set(0, -this.upperArmLen, 0);
      const elbowCap = new THREE.Mesh(new THREE.SphereGeometry(0.046, 8, 8), teamMats.shirt);

      const sleeveCuff = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.08, 6, 8), teamMats.shirt);
      sleeveCuff.position.y = -0.055;

      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.041, 0.15, 6, 8), skinMat);
      forearm.position.y = -this.foreArmLen * 0.54;
      forearm.castShadow = isLocal;

      handPivot.position.set(0, -this.foreArmLen, 0);
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.075, 0.045), gloveMat);
      palm.position.set(0, -0.02, 0.005);

      const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.055, 0.036), gloveMat);
      fingers.position.set(0, -0.052, 0.028);
      fingers.rotation.x = 0.55;

      const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.045, 0.022), gloveMat);
      thumb.position.set(shoulderPos.x < 0 ? 0.032 : -0.032, -0.015, 0.026);
      thumb.rotation.x = 0.4;

      handPivot.add(palm, fingers, thumb);
      elbowPivot.add(elbowCap, sleeveCuff, forearm, handPivot);
      shoulderPivot.add(shoulderCap, upperArm, armband, elbowPivot);
      this.torsoGroup.add(shoulderPivot);
    };

    buildArm(this.rightShoulderPivot, this.rightElbowPivot, this.rightHandPivot, this.rightShoulderPos);
    buildArm(this.leftShoulderPivot, this.leftElbowPivot, this.leftHandPivot, this.leftShoulderPos);

    this.weaponAnchor.position.set(-0.11, 0.34, 0.21);
    this.torsoGroup.add(this.weaponAnchor);

    // UMP9
    const umpReceiver = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.088, 0.42), gunMat);
    umpReceiver.position.set(0, 0, 0.06);
    umpReceiver.castShadow = isLocal;
    const umpHandguard = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.072, 0.22), gunPolymerMat);
    umpHandguard.position.set(0, -0.004, 0.22);
    const umpStock = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.082, 0.22), gunPolymerMat);
    umpStock.position.set(0, -0.01, -0.22);
    const umpGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.045), gunPolymerMat);
    umpGrip.position.set(0, -0.075, -0.05);
    umpGrip.rotation.x = -0.25;
    const umpBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.18, 8), gunMat);
    umpBarrel.rotation.x = Math.PI / 2;
    umpBarrel.position.set(0, 0.012, 0.38);
    const umpMag = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.165, 0.048), gunPolymerMat);
    umpMag.position.set(0, -0.11, 0.08);
    umpMag.rotation.x = 0.16;
    const redDot = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.042, 0.068), gunMat);
    redDot.position.set(0, 0.062, 0.02);

    this.umpMuzzle.position.set(0, 0.012, 0.48);
    this.umpEject.position.set(-0.035, 0.018, 0.07);
    this.ump9Group.add(umpReceiver, umpHandguard, umpStock, umpGrip, umpBarrel, umpMag, redDot, this.umpMuzzle, this.umpEject);

    // AWM
    const awmBody = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.086, 0.58), awmStockMat);
    awmBody.position.set(0, -0.005, 0.06);
    awmBody.castShadow = isLocal;
    const awmButt = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.095, 0.24), awmStockMat);
    awmButt.position.set(0, -0.015, -0.22);
    const awmGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.105, 0.046), gunPolymerMat);
    awmGrip.position.set(0, -0.072, -0.06);
    awmGrip.rotation.x = -0.22;
    const awmBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.019, 0.56, 8), gunMat);
    awmBarrel.rotation.x = Math.PI / 2;
    awmBarrel.position.set(0, 0.016, 0.48);
    const awmBrake = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.065), gunMat);
    awmBrake.position.set(0, 0.016, 0.77);
    const scope6x = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.026, 0.26, 10), gunMat);
    scope6x.rotation.x = Math.PI / 2;
    scope6x.position.set(0, 0.064, 0.04);
    const scopeLens = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.01, 10), lensMat);
    scopeLens.rotation.x = Math.PI / 2;
    scopeLens.position.set(0, 0.064, 0.172);

    this.awmMuzzle.position.set(0, 0.016, 0.81);
    this.awmEject.position.set(-0.035, 0.02, 0.08);
    this.awmGroup.add(awmBody, awmButt, awmGrip, awmBarrel, awmBrake, scope6x, scopeLens, this.awmMuzzle, this.awmEject);
    this.awmGroup.visible = false;

    this.weaponAnchor.add(this.ump9Group, this.awmGroup);
  }

  public setActiveWeapon(weapon: WeaponId): void {
    this.activeWeapon = weapon;
    this.ump9Group.visible = weapon === 'ump9';
    this.awmGroup.visible = weapon === 'awm';
  }

  public triggerRecoil(strength = 1.0): void {
    this.recoilKick = Math.min(1.4, this.recoilKick + strength * 0.75);
    this.combatHoldTimer = 1.45;
  }

  public getMuzzleWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const muzzle = this.activeWeapon === 'awm' ? this.awmMuzzle : this.umpMuzzle;
    return muzzle.getWorldPosition(out);
  }

  public getEjectionPortWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const port = this.activeWeapon === 'awm' ? this.awmEject : this.umpEject;
    return port.getWorldPosition(out);
  }

  private solveTwoBoneArmIK(
    shoulderPivot: THREE.Group,
    elbowPivot: THREE.Group,
    handPivot: THREE.Group,
    shoulderPos: THREE.Vector3,
    targetPos: THREE.Vector3,
    poleDir: THREE.Vector3,
    handPitchOffset = 0
  ): void {
    const L1 = this.upperArmLen;
    const L2 = this.foreArmLen;

    this.tmpD.subVectors(targetPos, shoulderPos);
    let dist = this.tmpD.length();
    if (dist < 1e-4) {
      this.tmpD.set(0, -1, 0.1);
      dist = this.tmpD.length();
    }
    this.tmpU.copy(this.tmpD).divideScalar(dist);

    const minDist = Math.abs(L1 - L2) + 0.015;
    const maxDist = L1 + L2 - 0.008;
    const d = THREE.MathUtils.clamp(dist, minDist, maxDist);

    const cosA = THREE.MathUtils.clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

    this.tmpP.copy(poleDir).addScaledVector(this.tmpU, -poleDir.dot(this.tmpU));
    if (this.tmpP.lengthSq() < 1e-5) {
      this.tmpP.set(0, -1, -0.5).addScaledVector(this.tmpU, -(-0.5 * this.tmpU.z - this.tmpU.y));
    }
    this.tmpP.normalize();

    this.tmpElbow
      .copy(shoulderPos)
      .addScaledVector(this.tmpU, L1 * cosA)
      .addScaledVector(this.tmpP, L1 * sinA);

    this.tmpY.subVectors(shoulderPos, this.tmpElbow).normalize();
    const foreDir = this.tmpZ.subVectors(targetPos, this.tmpElbow).normalize();
    this.tmpX.crossVectors(this.tmpY, foreDir);
    if (this.tmpX.lengthSq() < 1e-5) {
      this.tmpX.set(1, 0, 0);
    } else {
      this.tmpX.normalize();
    }
    this.tmpZ.crossVectors(this.tmpX, this.tmpY).normalize();

    this.tmpMat.makeBasis(this.tmpX, this.tmpY, this.tmpZ);
    this.tmpUpperQ.setFromRotationMatrix(this.tmpMat);
    shoulderPivot.quaternion.copy(this.tmpUpperQ);

    this.tmpY.subVectors(this.tmpElbow, targetPos).normalize();
    this.tmpZ.crossVectors(this.tmpX, this.tmpY);
    if (this.tmpZ.lengthSq() < 1e-5) {
      this.tmpZ.set(0, 0, 1);
    } else {
      this.tmpZ.normalize();
    }
    this.tmpX.crossVectors(this.tmpY, this.tmpZ).normalize();
    this.tmpMat.makeBasis(this.tmpX, this.tmpY, this.tmpZ);
    this.tmpForeQ.setFromRotationMatrix(this.tmpMat);

    this.tmpUpperInvQ.copy(this.tmpUpperQ).invert();
    elbowPivot.quaternion.multiplyQuaternions(this.tmpUpperInvQ, this.tmpForeQ);
    handPivot.rotation.set(handPitchOffset, 0, 0);
  }

  public animatePose(p: SoldierPoseInput): void {
    this.setActiveWeapon(p.activeWeapon);

    const alive = p.alive ?? true;
    if (!alive) {
      this.deathTilt = THREE.MathUtils.lerp(this.deathTilt, Math.PI * 0.48, Math.min(1, p.dt * 10));
      this.pelvis.rotation.x = this.deathTilt;
      this.pelvis.position.y = THREE.MathUtils.lerp(this.pelvis.position.y, 0.16, Math.min(1, p.dt * 10));
      return;
    }
    this.deathTilt = 0;

    if (p.isFiring || p.isScoped) {
      this.combatHoldTimer = Math.max(this.combatHoldTimer, p.isScoped ? 0.35 : 1.35);
    } else {
      this.combatHoldTimer = Math.max(0, this.combatHoldTimer - p.dt);
    }
    this.recoilKick = Math.max(0, this.recoilKick - p.dt * 7.5);

    if (p.isReloading) {
      if (!this.wasReloading) this.reloadTimer = 0;
      this.reloadTimer += p.dt;
    } else {
      this.reloadTimer = 0;
    }
    this.wasReloading = p.isReloading;

    const speed = Math.hypot(p.vx, p.vz);
    const isMoving = speed > 0.25;
    const isCrouching = p.stance === 'crouch' && !p.isSwimming;
    const isProne = p.stance === 'prone' && !p.isSwimming;
    const inCombatStance = !p.isSprinting && !p.isSwimming && (this.combatHoldTimer > 0 || p.isScoped);

    const charFwdX = Math.sin(p.yaw);
    const charFwdZ = Math.cos(p.yaw);
    const localFwd = isMoving ? (p.vx * charFwdX + p.vz * charFwdZ) / speed : 0;
    const localSide = isMoving ? (p.vx * charFwdZ - p.vz * charFwdX) / speed : 0;
    const dirSign = localFwd < -0.2 ? -1 : 1;

    this.idlePhase += p.dt * 2.1;
    const aimSpeed = p.isFiring || p.isScoped ? 26 : 11;
    this.aimBlend = THREE.MathUtils.lerp(this.aimBlend, inCombatStance ? 1 : 0, Math.min(1, p.dt * aimSpeed));
    this.sprintBlend = THREE.MathUtils.lerp(this.sprintBlend, p.isSprinting ? 1 : 0, Math.min(1, p.dt * 10));

    const basePelvisY = p.isSwimming ? 0.35 : isProne ? 0.2 : isCrouching ? 0.56 : 0.9;
    const basePelvisPitch = p.isSwimming ? Math.PI * 0.42 : isProne ? Math.PI * 0.47 : 0;

    let strideBounce = 0;
    let hipRoll = 0;
    let hipTwist = 0;

    if (p.isSwimming) {
      this.walkPhase += p.dt * (isMoving ? 5.6 : 2.2);
      const kick = Math.sin(this.walkPhase) * (isMoving ? 0.52 : 0.2);
      this.rightHipPivot.rotation.set(0.25 + kick, 0, 0);
      this.leftHipPivot.rotation.set(0.25 - kick, 0, 0);
      this.rightKneePivot.rotation.x = Math.max(0.1, 0.38 - kick * 0.4);
      this.leftKneePivot.rotation.x = Math.max(0.1, 0.38 + kick * 0.4);
      this.rightAnklePivot.rotation.x = 0.45;
      this.leftAnklePivot.rotation.x = 0.45;
    } else if (!p.isGrounded) {
      this.rightHipPivot.rotation.x = THREE.MathUtils.lerp(this.rightHipPivot.rotation.x, -0.55, p.dt * 10);
      this.leftHipPivot.rotation.x = THREE.MathUtils.lerp(this.leftHipPivot.rotation.x, 0.25, p.dt * 10);
      this.rightKneePivot.rotation.x = THREE.MathUtils.lerp(this.rightKneePivot.rotation.x, 0.95, p.dt * 10);
      this.leftKneePivot.rotation.x = THREE.MathUtils.lerp(this.leftKneePivot.rotation.x, 0.42, p.dt * 10);
      this.rightAnklePivot.rotation.x = 0.2;
      this.leftAnklePivot.rotation.x = 0.25;
    } else if (isMoving) {
      this.walkPhase += p.dt * speed * (p.isSprinting ? 1.75 : 1.95) * dirSign;

      if (isProne) {
        const crawl = Math.sin(this.walkPhase);
        this.rightHipPivot.rotation.set(-0.2 + crawl * 0.25, 0, -0.18);
        this.leftHipPivot.rotation.set(-0.2 - crawl * 0.25, 0, 0.18);
        this.rightKneePivot.rotation.x = 0.35 + Math.max(0, crawl) * 0.45;
        this.leftKneePivot.rotation.x = 0.35 + Math.max(0, -crawl) * 0.45;
        this.rightAnklePivot.rotation.x = 0.55;
        this.leftAnklePivot.rotation.x = 0.55;
      } else {
        const strideAmp = p.isSprinting ? 0.78 : isCrouching ? 0.44 : 0.52;
        const kneePeak = p.isSprinting ? 1.28 : isCrouching ? 1.55 : 0.85;
        const crouchFlex = isCrouching ? -0.92 : 0;
        const crouchKnee = isCrouching ? 1.38 : 0;

        const applyLegCycle = (
          hip: THREE.Group,
          knee: THREE.Group,
          ankle: THREE.Group,
          phase: number,
          sideSign: number
        ) => {
          const s = Math.sin(phase);
          const c = Math.cos(phase);
          const hipPitch = crouchFlex - s * strideAmp + (p.isSprinting ? -0.08 : 0);
          const swingBend = Math.max(0, c * dirSign) * kneePeak;
          const stanceFlex = Math.max(0, -c * dirSign) * 0.22;
          const kneeBend = Math.min(1.85, crouchKnee + 0.06 + swingBend + stanceFlex);
          const anklePitch = (isCrouching ? -0.42 : 0) - s * 0.24 - Math.max(0, c * dirSign) * 0.14;

          hip.rotation.set(hipPitch, 0, localSide * 0.12 * sideSign);
          knee.rotation.x = kneeBend;
          ankle.rotation.x = THREE.MathUtils.clamp(anklePitch, -0.55, 0.55);
        };

        applyLegCycle(this.rightHipPivot, this.rightKneePivot, this.rightAnklePivot, this.walkPhase, -1);
        applyLegCycle(this.leftHipPivot, this.leftKneePivot, this.leftAnklePivot, this.walkPhase + Math.PI, 1);

        strideBounce = (Math.cos(this.walkPhase * 2) - 1) * (p.isSprinting ? 0.032 : 0.018);
        hipRoll = Math.sin(this.walkPhase) * (p.isSprinting ? 0.055 : 0.032);
        hipTwist = Math.sin(this.walkPhase) * (p.isSprinting ? 0.11 : 0.065);
      }
    } else {
      const crouchFlex = isCrouching ? -0.95 : -0.06;
      const crouchKnee = isCrouching ? 1.52 : 0.12;
      const crouchAnkle = isCrouching ? -0.52 : -0.05;

      this.rightHipPivot.rotation.x = THREE.MathUtils.lerp(this.rightHipPivot.rotation.x, crouchFlex + 0.14, p.dt * 10);
      this.leftHipPivot.rotation.x = THREE.MathUtils.lerp(this.leftHipPivot.rotation.x, crouchFlex - 0.1, p.dt * 10);
      this.rightHipPivot.rotation.z = THREE.MathUtils.lerp(this.rightHipPivot.rotation.z, -0.05, p.dt * 10);
      this.leftHipPivot.rotation.z = THREE.MathUtils.lerp(this.leftHipPivot.rotation.z, 0.05, p.dt * 10);
      this.rightKneePivot.rotation.x = THREE.MathUtils.lerp(this.rightKneePivot.rotation.x, crouchKnee, p.dt * 10);
      this.leftKneePivot.rotation.x = THREE.MathUtils.lerp(this.leftKneePivot.rotation.x, crouchKnee, p.dt * 10);
      this.rightAnklePivot.rotation.x = THREE.MathUtils.lerp(this.rightAnklePivot.rotation.x, crouchAnkle, p.dt * 10);
      this.leftAnklePivot.rotation.x = THREE.MathUtils.lerp(this.leftAnklePivot.rotation.x, crouchAnkle, p.dt * 10);
    }

    this.pelvis.position.y = THREE.MathUtils.lerp(this.pelvis.position.y, basePelvisY + strideBounce, Math.min(1, p.dt * 14));
    this.pelvis.rotation.x = THREE.MathUtils.lerp(this.pelvis.rotation.x, basePelvisPitch, Math.min(1, p.dt * 10));
    this.pelvis.rotation.y = THREE.MathUtils.lerp(this.pelvis.rotation.y, hipTwist, Math.min(1, p.dt * 12));
    this.pelvis.rotation.z = THREE.MathUtils.lerp(this.pelvis.rotation.z, hipRoll, Math.min(1, p.dt * 12));

    const targetTorsoPitch = p.isSwimming
      ? -0.35
      : isProne
        ? -0.34
        : p.isSprinting
          ? 0.22
          : isCrouching
            ? 0.28
            : isMoving
              ? 0.07
              : Math.sin(this.idlePhase) * 0.018;
    const combatTorsoYaw = this.aimBlend * 0.18;
    const targetTorsoYaw = -hipTwist * 0.72 + combatTorsoYaw;
    const targetTorsoRoll = -hipRoll * 0.55;

    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, targetTorsoPitch, Math.min(1, p.dt * 10));
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, targetTorsoYaw, Math.min(1, p.dt * 12));
    this.torsoGroup.rotation.z = THREE.MathUtils.lerp(this.torsoGroup.rotation.z, targetTorsoRoll, Math.min(1, p.dt * 10));

    const headPitch = isProne ? -0.45 : THREE.MathUtils.clamp(-p.aimPitch * 0.55, -0.4, 0.35);
    this.headPivot.rotation.x = THREE.MathUtils.lerp(this.headPivot.rotation.x, headPitch, Math.min(1, p.dt * 12));
    this.headPivot.rotation.y = THREE.MathUtils.lerp(this.headPivot.rotation.y, -combatTorsoYaw * 0.85, Math.min(1, p.dt * 12));

    if (p.isSwimming) {
      this.weaponAnchor.position.set(0.08, 0.32, -0.28);
      this.weaponAnchor.rotation.set(0.25, 0.1, -0.95);

      const stroke = Math.sin(this.walkPhase) * (isMoving ? 0.85 : 0.25);
      const rReach = new THREE.Vector3(-0.22, 0.26 + stroke * 0.18, 0.28 + Math.cos(this.walkPhase) * 0.16);
      const lReach = new THREE.Vector3(0.22, 0.26 - stroke * 0.18, 0.28 - Math.cos(this.walkPhase) * 0.16);
      this.solveTwoBoneArmIK(
        this.rightShoulderPivot,
        this.rightElbowPivot,
        this.rightHandPivot,
        this.rightShoulderPos,
        rReach,
        new THREE.Vector3(-0.7, -0.4, -0.4)
      );
      this.solveTwoBoneArmIK(
        this.leftShoulderPivot,
        this.leftElbowPivot,
        this.leftHandPivot,
        this.leftShoulderPos,
        lReach,
        new THREE.Vector3(0.7, -0.4, -0.4)
      );
    } else {
      const bobY = isMoving ? Math.sin(this.walkPhase * 2) * (p.isSprinting ? 0.025 : 0.012) : Math.sin(this.idlePhase) * 0.005;
      const swayX = isMoving ? Math.cos(this.walkPhase) * (p.isSprinting ? 0.032 : 0.014) : 0;

      const readyPos = new THREE.Vector3(-0.07 + swayX, 0.28 + bobY, 0.22);
      const aimPos = new THREE.Vector3(-0.10 + swayX * 0.4, 0.36 + bobY * 0.4, 0.21 - this.recoilKick * 0.055);
      const sprintPos = new THREE.Vector3(-0.01 + swayX, 0.29 + bobY, 0.22);

      const targetPos = readyPos.lerp(aimPos, this.aimBlend).lerp(sprintPos, this.sprintBlend);
      this.weaponAnchor.position.lerp(targetPos, Math.min(1, p.dt * 14));

      const aimPitchRad = THREE.MathUtils.clamp(-p.aimPitch * 0.72, -0.55, 0.65);
      const readyPitch = 0.24;
      const aimPitch = aimPitchRad - this.recoilKick * 0.13;
      const sprintPitch = -0.28;
      const rotX =
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(readyPitch, aimPitch, this.aimBlend), sprintPitch, this.sprintBlend) +
        (p.isReloading ? -0.18 : 0);

      const readyYaw = 0.36;
      const aimYawLocal = -combatTorsoYaw * 0.85;
      const sprintYaw = 0.94 + Math.sin(this.walkPhase) * 0.08;
      const rotY = THREE.MathUtils.lerp(THREE.MathUtils.lerp(readyYaw, aimYawLocal, this.aimBlend), sprintYaw, this.sprintBlend);

      const rotZ =
        THREE.MathUtils.lerp(THREE.MathUtils.lerp(-0.12, 0.0, this.aimBlend), -0.22, this.sprintBlend) +
        (p.isReloading ? -0.45 : 0);

      this.weaponAnchor.rotation.x = THREE.MathUtils.lerp(this.weaponAnchor.rotation.x, rotX, Math.min(1, p.dt * 16));
      this.weaponAnchor.rotation.y = THREE.MathUtils.lerp(this.weaponAnchor.rotation.y, rotY, Math.min(1, p.dt * 16));
      this.weaponAnchor.rotation.z = THREE.MathUtils.lerp(this.weaponAnchor.rotation.z, rotZ, Math.min(1, p.dt * 16));
      this.weaponAnchor.updateMatrix();

      this.tmpTargetRight.set(0, -0.052, -0.048).applyMatrix4(this.weaponAnchor.matrix);

      const foregripZ = this.activeWeapon === 'awm' ? 0.23 : 0.2;
      this.tmpTargetLeft.set(0.01, -0.024, foregripZ).applyMatrix4(this.weaponAnchor.matrix);

      if (p.isReloading) {
        const magPulse = Math.sin(Math.min(1, (this.reloadTimer % 1.4) / 1.4) * Math.PI);
        this.tmpReloadPos.set(0.05, -0.18, 0.06).applyMatrix4(this.weaponAnchor.matrix);
        this.tmpTargetLeft.lerp(this.tmpReloadPos, magPulse * 0.9);
      }

      this.solveTwoBoneArmIK(
        this.rightShoulderPivot,
        this.rightElbowPivot,
        this.rightHandPivot,
        this.rightShoulderPos,
        this.tmpTargetRight,
        new THREE.Vector3(-0.72, -0.45, -0.52),
        0.35
      );
      this.solveTwoBoneArmIK(
        this.leftShoulderPivot,
        this.leftElbowPivot,
        this.leftHandPivot,
        this.leftShoulderPos,
        this.tmpTargetLeft,
        new THREE.Vector3(0.42, -0.78, -0.35),
        0.25
      );
    }
  }
}
