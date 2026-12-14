import * as THREE from 'three';
import { PlayerActionKind, WeaponId } from '../types/game';

export type HumanoidArchetype = 'survivor' | 'ash_runner' | 'iron_choir';
export type DeathArchetype = 'crumple' | 'knockback' | 'faceplant';

export interface HumanoidAnimInput {
  dt: number;
  timeSec: number;
  /** World-space horizontal velocity X (m/s). */
  velX: number;
  /** World-space horizontal velocity Z (m/s). */
  velZ: number;
  /** Character facing yaw (rad). Root uses rotation.y = yaw + Math.PI so glTF +Z faces (-sin(yaw), 0, -cos(yaw)). */
  yaw: number;
  /** Aim vertical pitch (rad): positive = looking up (up to +1.24 rad / +71 deg), negative = looking down. */
  pitch: number;
  /** Optional angular turn velocity (rad/s) for turn banking & coat sway. */
  yawRate?: number;
  isMoving?: boolean;
  isSprinting?: boolean;
  isCrouching?: boolean;
  isInCover?: boolean;
  isAds?: boolean;
  /** 0..1 dive-roll progress (> 0 while rolling). */
  rollProgress?: number;
  /** World-space normalized roll travel direction X. */
  rollDirX?: number;
  /** World-space normalized roll travel direction Z. */
  rollDirZ?: number;
  /** 0..1 reload progress (> 0 while reloading). */
  reloadProgress?: number;
  /** True for empty-magazine reload (performs bolt/slide rack at 0.82..1.0). */
  isDryReload?: boolean;
  /** Active channeled survival/world action. */
  actionKind?: PlayerActionKind | null;
  /** 0..1 progress of active channeled action. */
  actionProgress?: number;
  /** 0..1 XR-9 capacitor pre-charge level. */
  weaponCharge?: number;
  /** Leg trauma limping flag. */
  limping?: boolean;
  /** 0..100 stamina (elevates breathing rate below 30). */
  stamina?: number;
  /** 0..1 normalized health (elevates breathing rate below 0.35). */
  hpRatio?: number;
  /** Alive state; false drives physical multi-joint death collapse onto y = 0. */
  alive?: boolean;
  /** Optional externally tracked seconds since death (integrates internally if omitted). */
  deathElapsed?: number;
  /** Optional local-space fatal hit direction X (+X = left, -X = right) for directional collapse. */
  deathHitLocalX?: number;
  /** Optional local-space fatal hit direction Z (+Z = front, -Z = back) for directional collapse. */
  deathHitLocalZ?: number;
  /** Optional fatal headshot flag (triggers crumple collapse). */
  deathWasHeadshot?: boolean;
  /** Optional terrain height sampler for grounded 2-bone leg foot-planting IK. */
  groundHeightAt?: (wx: number, wz: number) => number;
  /** Optional footstep callback fired on stride foot-plant zero crossings. */
  onFootstep?: (footWorldPos: THREE.Vector3, isLeft: boolean) => void;
  /** Optional world-space aim target point for fine barrel alignment. */
  aimTargetWorld?: THREE.Vector3 | null;
  /** Optional 0..1 panic intensity (Ash-Runner over-shoulder threat checks). */
  panicLevel?: number;
  /** Optional combat-alert flag keeping weapon shouldered in combat-ready stance. */
  isCombatAlert?: boolean;
}

interface WeaponStanceConfig {
  hipPos: readonly [number, number, number];
  hipRot: readonly [number, number, number];
  adsPos: readonly [number, number, number];
  adsRot: readonly [number, number, number];
  bladeYaw: number;
  adsBladeYaw: number;
  isPistol: boolean;
}

const WEAPON_STANCES: Record<WeaponId, WeaponStanceConfig> = {
  m9s: {
    hipPos: [-0.045, 0.085, 0.37],
    hipRot: [0.0, 0.02, 0.0],
    adsPos: [-0.025, 0.145, 0.39],
    adsRot: [0.0, 0.01, 0.0],
    bladeYaw: -0.10,
    adsBladeYaw: -0.06,
    isPistol: true,
  },
  k47: {
    hipPos: [-0.140, 0.055, 0.205],
    hipRot: [0.0, 0.02, 0.0],
    adsPos: [-0.108, 0.132, 0.21],
    adsRot: [0.0, 0.01, 0.0],
    bladeYaw: -0.34,
    adsBladeYaw: -0.38,
    isPistol: false,
  },
  viper12: {
    hipPos: [-0.138, 0.045, 0.19],
    hipRot: [0.0, 0.025, 0.0],
    adsPos: [-0.108, 0.126, 0.195],
    adsRot: [0.0, 0.01, 0.0],
    bladeYaw: -0.36,
    adsBladeYaw: -0.40,
    isPistol: false,
  },
  m24: {
    hipPos: [-0.128, 0.055, 0.155],
    hipRot: [0.0, 0.015, 0.0],
    adsPos: [-0.100, 0.136, 0.16],
    adsRot: [0.0, 0.008, 0.0],
    bladeYaw: -0.38,
    adsBladeYaw: -0.42,
    isPistol: false,
  },
  xr9: {
    hipPos: [-0.118, 0.045, 0.122],
    hipRot: [0.0, 0.015, 0.0],
    adsPos: [-0.095, 0.128, 0.13],
    adsRot: [0.0, 0.008, 0.0],
    bladeYaw: -0.40,
    adsBladeYaw: -0.44,
    isPistol: false,
  },
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function dampAlpha(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

/** C-infinity smooth max(0, x) eliminating |cos| derivative cusps. */
function smoothMax0(x: number, k = 0.008): number {
  return 0.5 * (x + Math.sqrt(x * x + k * k));
}

/** Wraps angle (rad) cleanly into [-PI, +PI]. */
function wrapAnglePi(a: number): number {
  const twoPi = Math.PI * 2;
  let w = (a + Math.PI) % twoPi;
  if (w < 0) w += twoPi;
  return w - Math.PI;
}

interface Spring1D {
  value: number;
  vel: number;
}

function stepSpring(s: Spring1D, target: number, stiffness: number, damping: number, dt: number): number {
  const acc = (target - s.value) * stiffness - s.vel * damping;
  s.vel += acc * dt;
  s.value += s.vel * dt;
  return s.value;
}

/**
 * Procedural 4-pass bone & closed-form 2-bone analytical IK animation controller
 * for ASHLINE's 24-bone Identity-Rest-Frame SkinnedMesh humanoids and socketed weapons.
 *
 * Coordinate contract (glTF / Three.js):
 * - Character Forward = +Z, Up = +Y, Character Left = +X, Character Right = -X.
 * - All 24 bones have exact Identity Rest Rotation (0, 0, 0, 1).
 * - Zero per-frame heap allocations inside update() and socket queries.
 */
export class HumanoidAnimRig {
  readonly characterRoot: THREE.Object3D;
  readonly archetype: HumanoidArchetype;

  // Cached 24-bone hierarchy (supports both canonical GLB names & aliases)
  private rigRoot: THREE.Object3D | null = null;
  private pelvis: THREE.Object3D | null = null;
  private spine: THREE.Object3D | null = null;
  private chest: THREE.Object3D | null = null;
  private neck: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private backpack: THREE.Object3D | null = null;

  private shoulderR: THREE.Object3D | null = null;
  private upperArmR: THREE.Object3D | null = null;
  private forearmR: THREE.Object3D | null = null;
  private handR: THREE.Object3D | null = null;

  private shoulderL: THREE.Object3D | null = null;
  private upperArmL: THREE.Object3D | null = null;
  private forearmL: THREE.Object3D | null = null;
  private handL: THREE.Object3D | null = null;

  private thighR: THREE.Object3D | null = null;
  private shinR: THREE.Object3D | null = null;
  private footR: THREE.Object3D | null = null;

  private thighL: THREE.Object3D | null = null;
  private shinL: THREE.Object3D | null = null;
  private footL: THREE.Object3D | null = null;

  private coatTailB: THREE.Object3D | null = null;
  private coatTailR: THREE.Object3D | null = null;
  private coatTailL: THREE.Object3D | null = null;

  // Optional toggleable armor tier skinned meshes (survivor_character.glb)
  private armorT2: THREE.Object3D | null = null;
  private armorT3: THREE.Object3D | null = null;

  // Rest local positions cached once at construction
  private restPos = new Map<THREE.Object3D, THREE.Vector3>();
  private armL1 = 0.28;
  private armL2 = 0.26;
  private legL1 = 0.43;
  private legL2 = 0.4005;
  private shinRestTiltX = 0.05; // atan2(0.02, 0.40)

  // Active attached weapon & sockets
  private weaponModel: THREE.Object3D | null = null;
  private weaponId: WeaponId = 'k47';
  private sockGripL: THREE.Object3D | null = null;
  private sockMuzzle: THREE.Object3D | null = null;
  private sockEject: THREE.Object3D | null = null;
  private sockMagPivot: THREE.Object3D | null = null;
  private partMag: THREE.Object3D | null = null;
  private partBolt: THREE.Object3D | null = null;
  private partPump: THREE.Object3D | null = null;
  private partRailCoils: THREE.Object3D | null = null;
  private railCoilMat: THREE.MeshStandardMaterial | null = null;
  private ownedCoilMat: THREE.MeshStandardMaterial | null = null;
  private origCoilMat: THREE.Material | THREE.Material[] | null = null;

  private magRestPos = new THREE.Vector3();
  private boltRestPos = new THREE.Vector3();
  private pumpRestPos = new THREE.Vector3();

  // Lightweight reusable survival action props (hidden -> 0 draw calls when inactive)
  private propBandage: THREE.Mesh | null = null;
  private propInjector: THREE.Mesh | null = null;
  private propPlate: THREE.Mesh | null = null;
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private ownedMaterials: THREE.Material[] = [];
  private disposed = false;

  // Continuous blend weights & locomotion phase
  private moveBlend = 0;
  private sprintBlend = 0;
  private crouchBlend = 0;
  private coverBlend = 0;
  private adsBlend = 0;
  private combatHoldTimer = 0;
  private combatReadyBlend = 0;
  private limpBlend = 0;
  private reloadBlend = 0;
  private actionBlend = 0;

  private stridePhase = 0;
  private strideAmp = 0;
  private breathPhase = 0;
  private smoothLocalX = 0;
  private smoothLocalZ = 0;
  private prevLocalX = 0;
  private prevLocalZ = 0;
  private hasPrevVel = false;
  private smoothAccelX = 0;
  private smoothAccelZ = 0;
  private smoothGaitDir = 1;
  private smoothLowerYaw = 0;
  private smoothYawRate = 0;
  private prevInSwingL = false;
  private prevInSwingR = false;

  // Weapon fire / pump / throw / rail discharge state
  private boltBlowback = 0;
  private pumpTimer = -1;
  private pumpDelay = 0;
  private railDischargeGlow = 0;
  private throwTimer = -1;
  private throwDuration = 0.48;

  // Death collapse state
  private isDead = false;
  private deathTimer = 0;
  private deathArchetype: DeathArchetype = 'knockback';
  private deathSide = 1;
  private seed = 0;

  // Pass 4 — Secondary critically-damped springs
  private recoilZ: Spring1D = { value: 0, vel: 0 };
  private recoilPitch: Spring1D = { value: 0, vel: 0 };
  private recoilRoll: Spring1D = { value: 0, vel: 0 };
  private torsoKick: Spring1D = { value: 0, vel: 0 };

  private flinchRx: Spring1D = { value: 0, vel: 0 };
  private flinchRy: Spring1D = { value: 0, vel: 0 };
  private flinchRz: Spring1D = { value: 0, vel: 0 };
  private headFlinchRx: Spring1D = { value: 0, vel: 0 };

  private packBounceY: Spring1D = { value: 0, vel: 0 };
  private packPitch: Spring1D = { value: 0, vel: 0 };
  private coatBRx: Spring1D = { value: 0, vel: 0 };
  private coatRRz: Spring1D = { value: 0, vel: 0 };
  private coatLRz: Spring1D = { value: 0, vel: 0 };

  // Pre-allocated zero-GC scratch objects
  private readonly _v0 = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _v3 = new THREE.Vector3();
  private readonly _v4 = new THREE.Vector3();
  private readonly _v5 = new THREE.Vector3();
  private readonly _v6 = new THREE.Vector3();
  private readonly _v7 = new THREE.Vector3();
  private readonly _v8 = new THREE.Vector3();
  private readonly _v9 = new THREE.Vector3();
  private readonly _v10 = new THREE.Vector3();
  private readonly _v11 = new THREE.Vector3();
  private readonly _v12 = new THREE.Vector3();
  private readonly _v13 = new THREE.Vector3();
  private readonly _v14 = new THREE.Vector3();
  private readonly _v15 = new THREE.Vector3();

  private readonly _q0 = new THREE.Quaternion();
  private readonly _q1 = new THREE.Quaternion();
  private readonly _q2 = new THREE.Quaternion();
  private readonly _q3 = new THREE.Quaternion();
  private readonly _q4 = new THREE.Quaternion();
  private readonly _q5 = new THREE.Quaternion();
  private readonly _q6 = new THREE.Quaternion();
  private readonly _q7 = new THREE.Quaternion();
  private readonly _q8 = new THREE.Quaternion();
  private readonly _qShinTilt = new THREE.Quaternion();

  private readonly _e0 = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _e1 = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _m0 = new THREE.Matrix4();
  private readonly _m1 = new THREE.Matrix4();

  constructor(characterRoot: THREE.Object3D, archetype: HumanoidArchetype) {
    this.characterRoot = characterRoot;
    this.archetype = archetype;
    this.seed = (characterRoot.id * 2654435761) & 0xffff;
    this.breathPhase = (this.seed % 100) * 0.0628;

    this.discoverBones();
    this.cacheRestPose();
    this.createActionProps();

    // Prevent SkinnedMesh frustum culling during dive-roll, crouch, or death sprawl
    this.characterRoot.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        obj.frustumCulled = false;
      }
    });

    // Default armor visual tier (hidden until setArmorTier called)
    this.setArmorTier(1);
  }

  private findBone(...names: string[]): THREE.Object3D | null {
    for (const n of names) {
      const found = this.characterRoot.getObjectByName(n);
      if (found) return found;
    }
    return null;
  }

  private discoverBones(): void {
    this.rigRoot = this.findBone('Rig_Root');
    this.pelvis = this.findBone('Pelvis');
    this.spine = this.findBone('Spine', 'Spine_01');
    this.chest = this.findBone('Chest', 'Spine_02');
    this.neck = this.findBone('Neck');
    this.head = this.findBone('Head');
    this.backpack = this.findBone('Backpack_Bone', 'Pack_Root');

    this.shoulderR = this.findBone('Shoulder_R');
    this.upperArmR = this.findBone('UpperArm_R');
    this.forearmR = this.findBone('Forearm_R');
    this.handR = this.findBone('Hand_R');

    this.shoulderL = this.findBone('Shoulder_L');
    this.upperArmL = this.findBone('UpperArm_L');
    this.forearmL = this.findBone('Forearm_L');
    this.handL = this.findBone('Hand_L');

    this.thighR = this.findBone('Thigh_R');
    this.shinR = this.findBone('Shin_R');
    this.footR = this.findBone('Foot_R');

    this.thighL = this.findBone('Thigh_L');
    this.shinL = this.findBone('Shin_L');
    this.footL = this.findBone('Foot_L');

    this.coatTailB = this.findBone('CoatTail_B');
    this.coatTailR = this.findBone('CoatTail_R');
    this.coatTailL = this.findBone('CoatTail_L');

    this.armorT2 = this.characterRoot.getObjectByName('Armor_Plates_T2') ?? null;
    this.armorT3 = this.characterRoot.getObjectByName('Armor_Carapace_T3') ?? null;
  }

  private cacheRestPose(): void {
    const bones: (THREE.Object3D | null)[] = [
      this.rigRoot, this.pelvis, this.spine, this.chest, this.neck, this.head, this.backpack,
      this.shoulderR, this.upperArmR, this.forearmR, this.handR,
      this.shoulderL, this.upperArmL, this.forearmL, this.handL,
      this.thighR, this.shinR, this.footR,
      this.thighL, this.shinL, this.footL,
      this.coatTailB, this.coatTailR, this.coatTailL,
    ];
    for (const b of bones) {
      if (b) this.restPos.set(b, b.position.clone());
    }

    if (this.forearmR) {
      const len = this.forearmR.position.length();
      if (len > 0.05) this.armL1 = len;
    }
    if (this.handR) {
      const len = this.handR.position.length();
      if (len > 0.05) this.armL2 = len;
    }
    if (this.shinR) {
      const len = this.shinR.position.length();
      if (len > 0.05) this.legL1 = len;
    }
    if (this.footR) {
      const len = this.footR.position.length();
      if (len > 0.05) {
        this.legL2 = len;
        this.shinRestTiltX = Math.atan2(this.footR.position.z, Math.max(0.05, -this.footR.position.y));
      }
    }
    this._qShinTilt.setFromAxisAngle(this._v0.set(1, 0, 0), this.shinRestTiltX);
  }

  private createActionProps(): void {
    if (this.forearmR) {
      const geo = new THREE.CylinderGeometry(0.052, 0.048, 0.085, 8);
      const mat = new THREE.MeshStandardMaterial({ color: 0xd8d2c6, roughness: 0.92, metalness: 0.0 });
      this.propBandage = new THREE.Mesh(geo, mat);
      this.propBandage.position.set(0, -0.14, 0);
      this.propBandage.visible = false;
      this.forearmR.add(this.propBandage);
      this.ownedGeometries.push(geo);
      this.ownedMaterials.push(mat);
    }

    if (this.handL) {
      const injGeo = new THREE.CylinderGeometry(0.014, 0.012, 0.14, 6);
      const injMat = new THREE.MeshStandardMaterial({
        color: 0x2a3630,
        emissive: 0x32e888,
        emissiveIntensity: 2.2,
        roughness: 0.4,
        metalness: 0.3,
      });
      this.propInjector = new THREE.Mesh(injGeo, injMat);
      this.propInjector.position.set(0, -0.04, 0.04);
      this.propInjector.rotation.x = Math.PI * 0.5;
      this.propInjector.visible = false;
      this.handL.add(this.propInjector);
      this.ownedGeometries.push(injGeo);
      this.ownedMaterials.push(injMat);

      const plateGeo = new THREE.BoxGeometry(0.22, 0.27, 0.028);
      const plateMat = new THREE.MeshStandardMaterial({
        color: 0x262a2e,
        roughness: 0.52,
        metalness: 0.55,
      });
      this.propPlate = new THREE.Mesh(plateGeo, plateMat);
      this.propPlate.position.set(-0.04, -0.02, 0.06);
      this.propPlate.visible = false;
      this.handL.add(this.propPlate);
      this.ownedGeometries.push(plateGeo);
      this.ownedMaterials.push(plateMat);
    }
  }

  /**
   * Toggles optional skinned armor tier meshes on the survivor rig.
   * Accepts 0 | 1 | 2 | 3 (compatible with both 1|2|3 and loadout armorTier 0..3).
   */
  setArmorTier(tier: 0 | 1 | 2 | 3): void {
    if (this.armorT2) this.armorT2.visible = tier >= 2;
    if (this.armorT3) this.armorT3.visible = tier >= 3;
  }

  /**
   * Attaches a weapon GLB model directly under Hand_R (origin = Grip_R, barrel = +Z, eject = -X),
   * caches all sockets & animated sub-parts, and cleans up any previously attached weapon.
   */
  attachWeapon(weaponModel: THREE.Object3D, weaponId: WeaponId): void {
    this.detachWeapon();

    this.weaponModel = weaponModel;
    this.weaponId = weaponId;

    const parent = this.handR ?? this.chest ?? this.characterRoot;
    weaponModel.position.set(0, 0, 0);
    weaponModel.rotation.set(0, 0, 0);
    weaponModel.quaternion.identity();
    parent.add(weaponModel);

    this.sockGripL = weaponModel.getObjectByName('Grip_L') ?? null;
    this.sockMuzzle = weaponModel.getObjectByName('Muzzle_Point') ?? null;
    this.sockEject = weaponModel.getObjectByName('Eject_Port') ?? null;
    this.sockMagPivot = weaponModel.getObjectByName('Mag_Pivot') ?? null;
    this.partMag = weaponModel.getObjectByName('Weapon_Mag') ?? null;
    this.partBolt = weaponModel.getObjectByName('Weapon_Bolt') ?? null;
    this.partPump = weaponModel.getObjectByName('Weapon_Pump') ?? null;
    this.partRailCoils = weaponModel.getObjectByName('Rail_Coils') ?? null;

    if (this.partMag) this.magRestPos.copy(this.partMag.position);
    if (this.partBolt) this.boltRestPos.copy(this.partBolt.position);
    if (this.partPump) this.pumpRestPos.copy(this.partPump.position);

    // Isolate Rail_Coils emissive material so XR-9 charge glow never leaks across characters
    if (this.partRailCoils && (this.partRailCoils as THREE.Mesh).isMesh) {
      const coilMesh = this.partRailCoils as THREE.Mesh;
      const srcMat = Array.isArray(coilMesh.material) ? coilMesh.material[0] : coilMesh.material;
      if (srcMat && (srcMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        this.origCoilMat = coilMesh.material;
        const cloned = (srcMat as THREE.MeshStandardMaterial).clone();
        cloned.userData = { ...cloned.userData, __ownedClone: true };
        coilMesh.material = cloned;
        this.railCoilMat = cloned;
        this.ownedCoilMat = cloned;
      }
    }

    this.boltBlowback = 0;
    this.pumpTimer = -1;
    this.pumpDelay = 0;
    this.railDischargeGlow = 0;
  }

  /** Detaches the current weapon cleanly and restores animated sub-part rest transforms. */
  detachWeapon(): void {
    if (this.partMag) {
      this.partMag.position.copy(this.magRestPos);
      this.partMag.rotation.set(0, 0, 0);
      this.partMag.visible = true;
    }
    if (this.partBolt) this.partBolt.position.copy(this.boltRestPos);
    if (this.partPump) this.partPump.position.copy(this.pumpRestPos);
    if (this.partRailCoils && (this.partRailCoils as THREE.Mesh).isMesh && this.origCoilMat) {
      (this.partRailCoils as THREE.Mesh).material = this.origCoilMat;
    }
    this.origCoilMat = null;
    if (this.ownedCoilMat) {
      this.ownedCoilMat.dispose();
      this.ownedCoilMat = null;
    }
    this.railCoilMat = null;

    if (this.weaponModel && this.weaponModel.parent) {
      this.weaponModel.parent.remove(this.weaponModel);
    }

    this.weaponModel = null;
    this.sockGripL = null;
    this.sockMuzzle = null;
    this.sockEject = null;
    this.sockMagPivot = null;
    this.partMag = null;
    this.partBolt = null;
    this.partPump = null;
    this.partRailCoils = null;
  }

  getMuzzleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.sockMuzzle) {
      this.sockMuzzle.updateWorldMatrix(true, false);
      return out.setFromMatrixPosition(this.sockMuzzle.matrixWorld);
    }
    if (this.weaponModel) {
      this.weaponModel.updateWorldMatrix(true, false);
      return out.set(0, 0.04, 0.58).applyMatrix4(this.weaponModel.matrixWorld);
    }
    this.characterRoot.updateWorldMatrix(true, false);
    return out.set(-0.16, 1.35, 0.55).applyMatrix4(this.characterRoot.matrixWorld);
  }

  getMuzzleWorldDir(out: THREE.Vector3): THREE.Vector3 {
    const src = this.sockMuzzle ?? this.weaponModel ?? this.handR ?? this.characterRoot;
    src.updateWorldMatrix(true, false);
    // Weapon barrel points along local +Z
    return out.set(0, 0, 1).transformDirection(src.matrixWorld).normalize();
  }

  getEjectWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.sockEject) {
      this.sockEject.updateWorldMatrix(true, false);
      return out.setFromMatrixPosition(this.sockEject.matrixWorld);
    }
    if (this.weaponModel) {
      this.weaponModel.updateWorldMatrix(true, false);
      return out.set(-0.03, 0.045, 0.12).applyMatrix4(this.weaponModel.matrixWorld);
    }
    this.characterRoot.updateWorldMatrix(true, false);
    return out.set(-0.18, 1.34, 0.25).applyMatrix4(this.characterRoot.matrixWorld);
  }

  getHandLWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (this.handL) {
      this.handL.updateWorldMatrix(true, false);
      return out.setFromMatrixPosition(this.handL.matrixWorld);
    }
    this.characterRoot.updateWorldMatrix(true, false);
    return out.set(0.18, 1.38, 0.35).applyMatrix4(this.characterRoot.matrixWorld);
  }

  /**
   * Injects recoil impulse into the weapon & upper-torso springs, kicks bolt blowback,
   * raises weapon into combat-ready shoulder pocket for 1.65s, and triggers Viper-12 pump or XR-9 glow.
   */
  triggerFireRecoil(kickBack: number, pitchKick: number, isShotgun?: boolean): void {
    const kb = clamp(kickBack, 0.01, 0.25);
    const pk = clamp(pitchKick, 0.01, 0.65);
    this.recoilZ.vel -= kb * 32;
    this.recoilZ.value = Math.max(-0.11, this.recoilZ.value - kb * 0.45);
    this.recoilPitch.vel -= pk * 26; // Rx < 0 pitches barrel UP
    this.recoilPitch.value = Math.max(-0.42, this.recoilPitch.value - pk * 0.35);
    this.recoilRoll.vel += ((Math.random() - 0.5) * 2) * pk * 14;
    this.torsoKick.vel -= pk * 11;

    this.boltBlowback = 1.0;
    this.combatHoldTimer = Math.max(this.combatHoldTimer, 1.65);

    if (isShotgun || this.weaponId === 'viper12') {
      this.pumpDelay = 0.07;
      this.pumpTimer = 0.0;
    }
    if (this.weaponId === 'xr9') {
      this.railDischargeGlow = 1.0;
    }
  }

  /** Optionally extends the shouldered combat-ready stance hold timer without firing. */
  triggerCombatAlert(holdSec = 1.65): void {
    this.combatHoldTimer = Math.max(this.combatHoldTimer, holdSec);
  }

  /** Current 0..1 blend weight between relaxed patrol carry (0) and shouldered combat-ready stance (1). */
  getCombatReadyBlend(): number {
    return this.combatReadyBlend;
  }

  /**
   * Triggers a directional hit-flinch impulse pushing upper torso & head away from incoming shot.
   * localDirX (+X = left, -X = right), localDirZ (+Z = front, -Z = back) in character local space.
   */
  triggerHitFlinch(localDirX: number, localDirZ: number, strength = 1.0): void {
    const s = clamp(strength, 0.2, 2.5);
    const len = Math.hypot(localDirX, localDirZ);
    const nx = len > 0.001 ? localDirX / len : 0;
    const nz = len > 0.001 ? localDirZ / len : 1;

    // Bullet arriving from front (+Z) snaps chest & head backward (Rx < 0)
    this.flinchRx.vel += -nz * 5.2 * s;
    this.headFlinchRx.vel += -nz * 8.4 * s;
    // Side hit twists torso away & banks laterally
    this.flinchRy.vel += -nx * 6.5 * s;
    this.flinchRz.vel += nx * 4.4 * s;
  }

  /** Starts the 0.48s overhand left-hand throw animation (flares / EMP charges). */
  triggerThrow(duration = 0.48): void {
    this.throwDuration = Math.max(0.25, duration);
    this.throwTimer = 0;
  }

  /** Explicitly triggers physical multi-joint death collapse with hit-driven archetype selection. */
  triggerDeath(
    hitLocalX = 0,
    hitLocalZ = 1,
    wasHeadshot = false,
    archetypeOverride?: DeathArchetype
  ): void {
    if (this.isDead) return;
    this.isDead = true;
    this.deathTimer = 0;
    this.deathSide = hitLocalX >= 0 ? -1 : 1;
    if (Math.abs(hitLocalX) < 0.15) {
      this.deathSide = (this.seed & 1) === 0 ? 1 : -1;
    }

    if (archetypeOverride) {
      this.deathArchetype = archetypeOverride;
    } else if (wasHeadshot) {
      this.deathArchetype = 'crumple';
    } else if (hitLocalZ < -0.35) {
      this.deathArchetype = 'faceplant';
    } else if (hitLocalZ > 0.35) {
      this.deathArchetype = 'knockback';
    } else {
      const pick = (this.seed + Math.floor(Math.abs(hitLocalX) * 10)) % 3;
      this.deathArchetype = pick === 0 ? 'crumple' : pick === 1 ? 'knockback' : 'faceplant';
    }
  }

  /** Restores all bones to rest positions/identity rotations and resets all internal springs & states. */
  resetPose(): void {
    this.restPos.forEach((pos, bone) => {
      bone.position.copy(pos);
      bone.quaternion.identity();
    });

    this.moveBlend = 0;
    this.sprintBlend = 0;
    this.crouchBlend = 0;
    this.coverBlend = 0;
    this.adsBlend = 0;
    this.combatHoldTimer = 0;
    this.combatReadyBlend = 0;
    this.limpBlend = 0;
    this.reloadBlend = 0;
    this.actionBlend = 0;
    this.stridePhase = 0;
    this.strideAmp = 0;
    this.smoothLocalX = 0;
    this.smoothLocalZ = 0;
    this.prevLocalX = 0;
    this.prevLocalZ = 0;
    this.hasPrevVel = false;
    this.smoothAccelX = 0;
    this.smoothAccelZ = 0;
    this.smoothGaitDir = 1;
    this.smoothLowerYaw = 0;
    this.smoothYawRate = 0;
    this.prevInSwingL = false;
    this.prevInSwingR = false;

    this.boltBlowback = 0;
    this.pumpTimer = -1;
    this.pumpDelay = 0;
    this.railDischargeGlow = 0;
    this.throwTimer = -1;
    this.isDead = false;
    this.deathTimer = 0;

    this.recoilZ.value = this.recoilZ.vel = 0;
    this.recoilPitch.value = this.recoilPitch.vel = 0;
    this.recoilRoll.value = this.recoilRoll.vel = 0;
    this.torsoKick.value = this.torsoKick.vel = 0;
    this.flinchRx.value = this.flinchRx.vel = 0;
    this.flinchRy.value = this.flinchRy.vel = 0;
    this.flinchRz.value = this.flinchRz.vel = 0;
    this.headFlinchRx.value = this.headFlinchRx.vel = 0;
    this.packBounceY.value = this.packBounceY.vel = 0;
    this.packPitch.value = this.packPitch.vel = 0;
    this.coatBRx.value = this.coatBRx.vel = 0;
    this.coatRRz.value = this.coatRRz.vel = 0;
    this.coatLRz.value = this.coatLRz.vel = 0;

    if (this.partMag) {
      this.partMag.position.copy(this.magRestPos);
      this.partMag.rotation.set(0, 0, 0);
      this.partMag.visible = true;
    }
    if (this.partBolt) this.partBolt.position.copy(this.boltRestPos);
    if (this.partPump) this.partPump.position.copy(this.pumpRestPos);
    this.hideActionProps();
  }

  private hideActionProps(): void {
    if (this.propBandage) this.propBandage.visible = false;
    if (this.propInjector) this.propInjector.visible = false;
    if (this.propPlate) this.propPlate.visible = false;
  }

  private resetBonesToRest(): void {
    this.restPos.forEach((pos, bone) => {
      bone.position.copy(pos);
      bone.quaternion.identity();
    });
  }

  private setEuler(bone: THREE.Object3D | null, rx: number, ry: number, rz: number): void {
    if (!bone) return;
    this._e0.set(rx, ry, rz, 'YXZ');
    bone.quaternion.setFromEuler(this._e0);
  }

  /**
   * Executes the full 4-pass procedural animation pipeline with zero per-frame allocations:
   * Pass 1: Base locomotion, breathing, crouch, 3-phase directional dive-roll, sky-aim pitch.
   * Pass 2: Weapon stances, 4-phase reload, pump/bolt/rail coils, channeled actions, death collapse.
   * Pass 3: Closed-form Law-of-Cosines 2-bone IK for grounded legs & two-handed weapon arms.
   * Pass 4: Critically-damped secondary springs (recoil, hit-flinch, backpack, 3-panel coat tail).
   */
  update(input: HumanoidAnimInput): void {
    const dt = clamp(input.dt, 0.0001, 0.05);
    const t = input.timeSec;
    const alive = input.alive !== false;

    // Reset bone frame cleanly before layering all 4 passes
    this.resetBonesToRest();
    this.hideActionProps();

    // Handle death transition & physical multi-joint collapse
    if (!alive) {
      if (!this.isDead) {
        this.triggerDeath(
          input.deathHitLocalX ?? 0,
          input.deathHitLocalZ ?? 1,
          input.deathWasHeadshot ?? false
        );
      }
      this.deathTimer = input.deathElapsed !== undefined ? input.deathElapsed : this.deathTimer + dt;
      this.applyDeathCollapse(this.deathTimer, dt, t);
      this.characterRoot.updateMatrixWorld(true);
      return;
    } else if (this.isDead) {
      this.isDead = false;
      this.deathTimer = 0;
    }

    // -------------------------------------------------------------------------
    // PASS 4A — Step Secondary Springs (evaluated early so Passes 1-3 consume them)
    // -------------------------------------------------------------------------
    const rzVal = stepSpring(this.recoilZ, 0, 220, 19, dt);
    const rpVal = stepSpring(this.recoilPitch, 0, 210, 18, dt);
    const rrVal = stepSpring(this.recoilRoll, 0, 190, 17, dt);
    const tkVal = stepSpring(this.torsoKick, 0, 170, 16, dt);

    const fRx = stepSpring(this.flinchRx, 0, 165, 16, dt);
    const fRy = stepSpring(this.flinchRy, 0, 160, 16, dt);
    const fRz = stepSpring(this.flinchRz, 0, 160, 16, dt);
    const hfRx = stepSpring(this.headFlinchRx, 0, 185, 17, dt);

    // Decay bolt blowback, rail discharge glow, shotgun pump, throw timer
    this.boltBlowback = Math.max(0, this.boltBlowback - dt * 14.5);
    this.railDischargeGlow = Math.max(0, this.railDischargeGlow - dt * 2.2);

    let pumpOffsetZ = 0;
    if (this.pumpTimer >= 0) {
      if (this.pumpDelay > 0) {
        this.pumpDelay -= dt;
      } else {
        this.pumpTimer += dt;
        const pDur = 0.36;
        if (this.pumpTimer >= pDur) {
          this.pumpTimer = -1;
        } else {
          const u = this.pumpTimer / pDur;
          // Crisp pull back (0..0.42), brief dwell (0.42..0.55), snap forward (0.55..1.0)
          const pull = u < 0.42
            ? smoothstep(0, 0.42, u)
            : u < 0.55
              ? 1.0
              : 1.0 - smoothstep(0.55, 1.0, u);
          pumpOffsetZ = -0.13 * pull;
        }
      }
    }

    let throwActive = false;
    let throwU = 0;
    if (this.throwTimer >= 0) {
      this.throwTimer += dt;
      if (this.throwTimer >= this.throwDuration) {
        this.throwTimer = -1;
      } else {
        throwActive = true;
        throwU = clamp(this.throwTimer / this.throwDuration, 0, 1);
      }
    }

    // -------------------------------------------------------------------------
    // PASS 1 — Biomechanical Locomotion, 3-Axis Pelvis, Spinal Wave & Dive-Roll
    // -------------------------------------------------------------------------
    const sinY = Math.sin(input.yaw);
    const cosY = Math.cos(input.yaw);
    // Forward = (-sin(yaw), 0, -cos(yaw)); Left (+X) = (-cos(yaw), 0, +sin(yaw))
    const localZ = input.velX * -sinY + input.velZ * -cosY;
    const localX = input.velX * -cosY + input.velZ * sinY;
    const speed = Math.hypot(localX, localZ);
    const isMoving = input.isMoving ?? (speed > 0.12);

    const rollP = clamp(input.rollProgress ?? 0, 0, 1);
    const isRolling = rollP > 0.0001 && rollP < 0.9999;
    const reloadP = clamp(input.reloadProgress ?? 0, 0, 1);
    const isReloading = reloadP > 0.0001 && reloadP < 0.9999 && !isRolling;
    const actionKind = !isRolling ? (input.actionKind ?? null) : null;
    const actionP = clamp(input.actionProgress ?? 0, 0, 1);
    const isActing = actionKind !== null;

    const targetSprint = !isRolling && !isReloading && !isActing && Boolean(input.isSprinting) && isMoving ? 1 : 0;
    const targetCrouch = !isRolling && Boolean(input.isCrouching) ? 1 : 0;
    const targetCover = !isRolling && Boolean(input.isInCover) && targetCrouch > 0.5 ? 1 : 0;
    const targetAds = !isRolling && !isReloading && !isActing && !targetSprint && Boolean(input.isAds) ? 1 : 0;

    // Track 1.65s combat-ready hold timer & 0.13s crisp snap-to-shoulder blend
    const chargeActive = (input.weaponCharge ?? 0) > 0.01;
    if (Boolean(input.isAds) || Boolean(input.isCombatAlert) || chargeActive) {
      this.combatHoldTimer = Math.max(this.combatHoldTimer, 1.65);
    } else {
      this.combatHoldTimer = Math.max(0, this.combatHoldTimer - dt);
    }
    const wantCombatReady =
      !isRolling &&
      !isReloading &&
      !isActing &&
      targetSprint < 0.5 &&
      (Boolean(input.isAds) || Boolean(input.isCombatAlert) || targetCrouch > 0.5 || chargeActive || this.combatHoldTimer > 0.001);
    this.combatReadyBlend = lerp(
      this.combatReadyBlend,
      wantCombatReady ? 1 : 0,
      dampAlpha(wantCombatReady ? 26.0 : 6.8, dt)
    );

    this.moveBlend = lerp(this.moveBlend, isMoving && !isRolling ? 1 : 0, dampAlpha(14, dt));
    this.sprintBlend = lerp(this.sprintBlend, targetSprint, dampAlpha(10, dt));
    this.crouchBlend = lerp(this.crouchBlend, targetCrouch, dampAlpha(11, dt));
    this.coverBlend = lerp(this.coverBlend, targetCover, dampAlpha(10, dt));
    this.adsBlend = lerp(this.adsBlend, targetAds, dampAlpha(18, dt));
    this.limpBlend = lerp(this.limpBlend, input.limping ? 1 : 0, dampAlpha(7, dt));
    this.reloadBlend = lerp(this.reloadBlend, isReloading ? 1 : 0, dampAlpha(16, dt));
    this.actionBlend = lerp(this.actionBlend, isActing ? 1 : 0, dampAlpha(12, dt));

    this.smoothLocalX = lerp(this.smoothLocalX, localX, dampAlpha(12, dt));
    this.smoothLocalZ = lerp(this.smoothLocalZ, localZ, dampAlpha(12, dt));
    this.smoothYawRate = lerp(this.smoothYawRate, clamp(input.yawRate ?? 0, -6, 6), dampAlpha(10, dt));

    // Zero-GC smoothed local dv/dt inertial acceleration (clamped ±14 m/s^2)
    if (!this.hasPrevVel) {
      this.prevLocalX = localX;
      this.prevLocalZ = localZ;
      this.hasPrevVel = true;
    }
    const invAccDt = 1 / Math.max(0.004, dt);
    const rawAccX = clamp((localX - this.prevLocalX) * invAccDt, -14, 14);
    const rawAccZ = clamp((localZ - this.prevLocalZ) * invAccDt, -14, 14);
    this.prevLocalX = localX;
    this.prevLocalZ = localZ;

    const accAlpha = dampAlpha(10, dt);
    this.smoothAccelX = lerp(this.smoothAccelX, isRolling ? 0 : rawAccX, accAlpha);
    this.smoothAccelZ = lerp(this.smoothAccelZ, isRolling ? 0 : rawAccZ, accAlpha);

    const targetGaitDir = speed > 0.15 && localZ < -0.20 ? -1 : 1;
    this.smoothGaitDir = lerp(this.smoothGaitDir, targetGaitDir, dampAlpha(9, dt));

    // AAA TPS diagonal lower-body heading twist (up to ±0.52 rad / ~30° when |dirLX| > 0.35),
    // rotating Pelvis + leg stride into diagonal travel while Spine/Chest counter-rotate back to aim
    const smoothSpd = Math.hypot(this.smoothLocalX, this.smoothLocalZ);
    const moveDirLX = smoothSpd > 0.05 ? this.smoothLocalX / smoothSpd : 0;
    const moveDirLZ = smoothSpd > 0.05 ? this.smoothLocalZ / smoothSpd : 1;
    const absDirLX = Math.abs(moveDirLX);
    const diagEngage =
      !isRolling && speed > 0.15
        ? smoothstep(0.24, 0.46, absDirLX) * (1 - this.actionBlend * 0.85)
        : 0;
    const hemiSign = lerp(-1, 1, smoothstep(-0.35, -0.05, moveDirLZ));
    const maxLowerYaw = lerp(0.52, 0.38, Math.max(this.adsBlend, targetCrouch * 0.55));
    const rawDiagYaw = Math.atan2(moveDirLX, Math.abs(moveDirLZ) + 0.04) * hemiSign;
    const targetLowerYaw = clamp(rawDiagYaw, -maxLowerYaw, maxLowerYaw) * diagEngage;
    this.smoothLowerYaw = lerp(this.smoothLowerYaw, targetLowerYaw, dampAlpha(11, dt));

    // Archetype cadence & posture character
    const cadenceMult = this.archetype === 'ash_runner' ? 1.08 : this.archetype === 'iron_choir' ? 0.86 : 1.0;
    const archHunch = this.archetype === 'ash_runner' ? 0.13 : this.archetype === 'iron_choir' ? 0.04 : 0.02;

    // Breathing frequency rises under fatigue / low HP
    const stamina = input.stamina ?? 100;
    const hpRatio = input.hpRatio ?? 1.0;
    const breathFreq = 2.1 * (
      1.0 +
      clamp((32 - stamina) / 32, 0, 1) * 0.85 +
      clamp((0.38 - hpRatio) / 0.38, 0, 1) * 0.65
    );
    this.breathPhase += dt * breathFreq;
    const breath = Math.sin(this.breathPhase);

    // Speed-matched stride cadence (sneak: 6.4, walk/jog: 9.8, sprint: 13.4 rad/s)
    const r = clamp(this.sprintBlend, 0, 1);
    const c = clamp(this.crouchBlend, 0, 1);
    const speedNorm = clamp(speed / 5.2, 0, 1.45);
    const targetAmp = isMoving && !isRolling ? clamp(0.45 + speedNorm * 0.55, 0, 1.0) : 0;
    this.strideAmp = lerp(this.strideAmp, targetAmp, dampAlpha(13, dt));

    const baseCadence = lerp(
      lerp(9.8, 6.4, c),
      13.4,
      r
    ) * cadenceMult * (1 - this.limpBlend * 0.22);

    const prevStride = this.stridePhase;
    if (this.strideAmp > 0.02 && !isRolling) {
      this.stridePhase += dt * baseCadence * clamp(0.68 + speedNorm * 0.32, 0.5, 1.22);
    }

    const phaseWarped = this.stridePhase + 0.28 * this.limpBlend * Math.sin(this.stridePhase);
    const sinP = Math.sin(phaseWarped);

    // Stance configuration for active weapon
    const stance = WEAPON_STANCES[this.weaponId] ?? WEAPON_STANCES.k47;

    // Action crouch dip for search/breach/hack/extract
    const actionCrouchDip =
      (actionKind === 'search' || actionKind === 'breach' || actionKind === 'hack' || actionKind === 'extract')
        ? 0.19 * this.actionBlend
        : 0;

    // -------------------------------------------------------------------------
    // 3-Axis Pelvis Dynamics (Smooth 2*omega bounce, 0 |cos| V-cusps, Groucho glide)
    // -------------------------------------------------------------------------
    const restPelvisY = this.pelvis ? (this.restPos.get(this.pelvis)?.y ?? 0.95) : 0.95;
    const crouchDrop = c * lerp(0.36, 0.42, this.coverBlend);
    // Groucho combat-glide damps vertical bob by 42% in ADS / combat-ready / crouch-sneak
    const glideDamp = 1 - 0.42 * this.combatReadyBlend * (1 - r);
    const glideDrop = 0.034 * this.combatReadyBlend * this.strideAmp * (1 - c) * (1 - r);

    const bounceCos = Math.cos(2 * phaseWarped + 2.44);
    const floatPulse = smoothMax0(-bounceCos, 0.05);
    const ay1 = lerp(lerp(0.024, 0.014, c), 0.038, r) * glideDamp;
    const ay0 = lerp(lerp(0.042, 0.018, c), 0.052, r) + glideDrop;
    const strideBob = (-ay1 * bounceCos - ay0 + 0.018 * r * floatPulse) * this.strideAmp;
    const limpDip = -0.06 * this.limpBlend * smoothMax0(-sinP, 0.04) * this.strideAmp;

    // Lateral stance shift (+X over planted Left foot during Left mid-stance) & idle breathing sway
    const stanceLoadWave = -Math.cos(phaseWarped + 0.42);
    const idleWeightShiftX = (1 - this.strideAmp) * Math.sin(t * 0.85) * 0.022;
    const walkSwayX = stanceLoadWave * lerp(0.034, 0.018, r) * this.strideAmp * glideDamp;

    let pelvisY = restPelvisY - crouchDrop - actionCrouchDip + strideBob + limpDip;
    const pelvisX = idleWeightShiftX + walkSwayX;
    let pelvisZ = Math.sin(2 * phaseWarped + 2.44) * (0.008 + 0.012 * r) * this.strideAmp;

    // 3-axis Pelvis rotations:
    // - pelvisRx: dynamic anterior tilt + 2*omega sagittal rock
    // - pelvisRy: lower-body diagonal heading yaw + contralateral gait oscillation
    // - pelvisRz: frontal hip-drop obliquity (lifts loaded stance hip, drops unloaded swing hip)
    const lowerYaw = isRolling ? 0 : this.smoothLowerYaw;
    const pelvisRx = (0.062 * r + 0.020 * this.moveBlend * (1 - c) + 0.028 * Math.cos(2 * phaseWarped + 2.14)) * this.strideAmp + c * 0.075;
    const pelvisGaitRy = -this.smoothGaitDir * sinP * (0.11 + 0.07 * r) * this.strideAmp;
    const pelvisRy = lowerYaw + pelvisGaitRy;
    const pelvisRz = stanceLoadWave * (0.055 + 0.025 * r) * this.strideAmp;

    // Aim pitch distribution (supports +1.24 rad / +71 deg sky aiming at 34m Harvesters!)
    const aimPitch = clamp(input.pitch, -0.82, 1.26);
    const pitchActive = (1 - r * 0.78) * (1 - this.reloadBlend * 0.25) * (1 - this.actionBlend * 0.65);
    const effPitch = aimPitch * pitchActive;

    // Bladed rifleman torso yaw: relaxes by 55% in un-ADS exploration patrol carry, un-blades in sprint!
    const fullBladeYaw = lerp(stance.bladeYaw, stance.adsBladeYaw, this.adsBlend);
    const bladeScale = lerp(0.45, 1.0, this.combatReadyBlend);
    const effectiveBladeYaw = fullBladeYaw * bladeScale * (1 - r) * (1 - this.reloadBlend * 0.55) * (1 - this.actionBlend * 0.7);

    // Forward lean (sprint, crouch, channeled actions, archetype posture, and dv/dt inertial acceleration!)
    const sprintLean = r * 0.32;
    const crouchLean = c * 0.34;
    const actionLean = (actionKind === 'search' || actionKind === 'breach' || actionKind === 'hack' || actionKind === 'extract')
      ? 0.28 * this.actionBlend
      : (actionKind === 'heal_wrap' || actionKind === 'suture' || actionKind === 'eat_ration')
        ? 0.14 * this.actionBlend
        : 0;
    const accelLeanX = clamp(this.smoothAccelZ * 0.022, -0.18, 0.22) * (1 - this.actionBlend * 0.6);
    const turnBank = clamp(
      -this.smoothAccelX * 0.018 - this.smoothYawRate * 0.095 * (0.3 + 0.7 * this.strideAmp),
      -0.20,
      0.20
    );
    const ironSwagger = this.archetype === 'iron_choir' ? stanceLoadWave * 0.045 * this.strideAmp : 0;

    // Throw torso twist
    let throwTwistRy = 0;
    if (throwActive) {
      if (throwU < 0.24) {
        throwTwistRy = smoothstep(0, 0.24, throwU) * 0.28;
      } else if (throwU < 0.42) {
        throwTwistRy = lerp(0.28, -0.22, smoothstep(0.24, 0.42, throwU));
      } else {
        throwTwistRy = lerp(-0.22, 0, smoothstep(0.42, 1.0, throwU));
      }
    }

    // -------------------------------------------------------------------------
    // Phase-Lagged Spinal Wave (Spine: phi - 0.22, Chest: phi - 0.42) + Lower-Body Counter-Yaw
    // Contralateral opposition: Chest.ry > 0 drives Right shoulder (-X) forward (+Z) when Left leg (+X) swings forward!
    // -------------------------------------------------------------------------
    const totalTorsoLean = archHunch + sprintLean + crouchLean + actionLean + accelLeanX;
    const sinSpine = Math.sin(phaseWarped - 0.22);
    const sinChest = Math.sin(phaseWarped - 0.42);
    const spineGaitRy = this.smoothGaitDir * sinSpine * (0.085 + 0.045 * r) * this.strideAmp;
    const chestGaitRy = this.smoothGaitDir * sinChest * (0.165 + 0.095 * r) * this.strideAmp;
    const spinePulseRx = 0.018 * Math.cos(2 * phaseWarped + 1.78) * this.strideAmp;
    const chestPulseRx = 0.014 * Math.cos(2 * phaseWarped + 1.48) * this.strideAmp;

    const spineRx = totalTorsoLean * 0.50 + spinePulseRx - effPitch * 0.25 + tkVal * 0.16 + fRx * 0.35;
    const spineRy = spineGaitRy - lowerYaw * 0.48 + effectiveBladeYaw * 0.48 + fRy * 0.35 + throwTwistRy * 0.4;
    const spineRz = turnBank * 0.55 - pelvisRz * 0.52 + ironSwagger + this.limpBlend * 0.11 * smoothMax0(-sinP, 0.04) * this.strideAmp + fRz * 0.45;

    const chestRx = totalTorsoLean * 0.50 + chestPulseRx - effPitch * 0.35 + breath * 0.025 + tkVal * 0.32 + fRx * 0.65;
    const chestRy = chestGaitRy - lowerYaw * 0.52 + effectiveBladeYaw * 0.52 + fRy * 0.65 + throwTwistRy * 0.6;
    const chestRz = turnBank * 0.45 - pelvisRz * 0.48 - this.smoothGaitDir * Math.sin(phaseWarped - 0.35) * 0.035 * this.strideAmp + fRz * 0.55;

    // -------------------------------------------------------------------------
    // Horizon-Stabilized Neck + Head (cancels 92% forward pitch & 88% axial gait twist!)
    // -------------------------------------------------------------------------
    const actionHeadPitch = (actionKind === 'heal_wrap' || actionKind === 'suture')
      ? 0.34 * this.actionBlend
      : (actionKind === 'plate' || actionKind === 'ammo')
        ? 0.26 * this.actionBlend
        : (actionKind === 'eat_ration')
          ? 0.16 * this.actionBlend
          : (actionKind === 'search' || actionKind === 'breach' || actionKind === 'hack' || actionKind === 'extract')
            ? 0.24 * this.actionBlend
            : 0;
    const panicLookRy = (input.panicLevel ?? 0) > 0.05
      ? Math.sin(t * 7.2 + this.seed) * 0.42 * clamp(input.panicLevel ?? 0, 0, 1)
      : (this.archetype === 'ash_runner' && r > 0.5 ? Math.sin(t * 5.8) * 0.30 * r : 0);

    const headLeadRy = clamp(this.smoothYawRate * 0.075, -0.26, 0.26);
    const accumForwardPitch = (pelvisRx + archHunch + sprintLean + crouchLean + accelLeanX + spinePulseRx + chestPulseRx) * (1 - this.actionBlend * 0.72);
    const accumGaitRy = pelvisGaitRy + spineGaitRy + chestGaitRy;
    const accumRollRz = pelvisRz + spineRz + chestRz;

    const neckRx = -0.52 * accumForwardPitch - effPitch * 0.25 + actionHeadPitch * 0.45 + hfRx * 0.35;
    const neckRy = -0.46 * accumGaitRy - effectiveBladeYaw * 0.45 + headLeadRy * 0.45 + panicLookRy * 0.35;
    const neckRz = -0.38 * accumRollRz + this.adsBlend * 0.035;

    const headRx = -0.40 * accumForwardPitch - effPitch * 0.15 + actionHeadPitch * 0.55 + hfRx * 0.65;
    const headRy = -0.42 * accumGaitRy - effectiveBladeYaw * 0.55 + headLeadRy * 0.55 + panicLookRy * 0.65 - this.adsBlend * 0.04;
    const headRz = -0.44 * accumRollRz + this.adsBlend * 0.095; // Cheek-weld tilt toward right shoulder (-X => Rz > 0)

    // -------------------------------------------------------------------------
    // 3-PHASE DIRECTIONAL TUCKED DIVE-ROLL OVERRIDE (0 < rollProgress < 1)
    // -------------------------------------------------------------------------
    let legIkWeight = 1.0;
    let armRIkWeight = 1.0;
    let armLIkWeight = 1.0;
    let rollTuck = 0;

    if (isRolling) {
      const rWX = input.rollDirX ?? -sinY;
      const rWZ = input.rollDirZ ?? -cosY;
      let rLZ = rWX * -sinY + rWZ * -cosY;
      let rLX = rWX * -cosY + rWZ * sinY;
      const rLen = Math.hypot(rLX, rLZ);
      if (rLen < 0.01) {
        rLX = 0;
        rLZ = 1;
      } else {
        rLX /= rLen;
        rLZ /= rLen;
      }
      const rollYawLocal = Math.atan2(rLX, rLZ);

      let rollAngle = 0;
      if (rollP < 0.20) {
        // Phase 1 (0.00..0.20): Dive & fetal tuck launch
        const u = smoothstep(0, 0.20, rollP);
        pelvisY = lerp(restPelvisY, 0.47, u);
        pelvisZ = rLZ * 0.08 * u;
        rollTuck = u;
        rollAngle = u * (0.22 * Math.PI);
        legIkWeight = 1 - u;
      } else if (rollP < 0.82) {
        // Phase 2 (0.20..0.82): Full 360-degree tucked shoulder roll around COM
        const u = (rollP - 0.20) / 0.62;
        const uEase = 0.35 * u + 0.65 * (u * u * (3 - 2 * u));
        pelvisY = 0.47 - Math.sin(u * Math.PI) * 0.08;
        rollTuck = 1.0;
        rollAngle = 0.22 * Math.PI + uEase * (1.78 * Math.PI);
        legIkWeight = 0.0;
      } else {
        // Phase 3 (0.82..1.00): Knee-up tactical pop-up recovery
        const u = smoothstep(0.82, 1.0, rollP);
        pelvisY = lerp(0.47, restPelvisY - crouchDrop, u);
        rollTuck = 1 - u;
        rollAngle = Math.PI * 2;
        legIkWeight = u;
      }

      if (this.pelvis) {
        this.pelvis.position.set(pelvisX * (1 - rollTuck), pelvisY, pelvisZ);
        // Horizontal roll axis perpendicular to travel direction: cross(UP, dirRoll) = (cos(rollYawLocal), 0, -sin(rollYawLocal))
        this._v0.set(Math.cos(rollYawLocal), 0, -Math.sin(rollYawLocal)).normalize();
        this.pelvis.quaternion.setFromAxisAngle(this._v0, rollAngle);
      }

      // Tight fetal spine/head curl during roll
      this.setEuler(this.spine, lerp(spineRx, 0.56, rollTuck), spineRy * (1 - rollTuck), spineRz * (1 - rollTuck));
      this.setEuler(this.chest, lerp(chestRx, 0.58, rollTuck), chestRy * (1 - rollTuck), chestRz * (1 - rollTuck));
      this.setEuler(this.neck, lerp(neckRx, 0.32, rollTuck), neckRy * (1 - rollTuck), neckRz * (1 - rollTuck));
      this.setEuler(this.head, lerp(headRx, 0.26, rollTuck), headRy * (1 - rollTuck), headRz * (1 - rollTuck));

      // Tuck knees tightly to chest while leg IK is blended off
      const tuckThigh = -1.52 * rollTuck;
      const tuckShin = 2.08 * rollTuck;
      const tuckFoot = 0.36 * rollTuck;
      this.setEuler(this.thighL, tuckThigh, 0.08 * rollTuck, 0.05 * rollTuck);
      this.setEuler(this.shinL, tuckShin, 0, 0);
      this.setEuler(this.footL, tuckFoot, 0, 0);
      this.setEuler(this.thighR, tuckThigh * 0.96, -0.08 * rollTuck, -0.05 * rollTuck);
      this.setEuler(this.shinR, tuckShin * 0.96, 0, 0);
      this.setEuler(this.footR, tuckFoot, 0, 0);
    } else {
      if (this.pelvis) {
        this.pelvis.position.set(pelvisX, pelvisY, pelvisZ);
        this.setEuler(this.pelvis, pelvisRx, pelvisRy, pelvisRz);
      }
      this.setEuler(this.spine, spineRx, spineRy, spineRz);
      this.setEuler(this.chest, chestRx, chestRy, chestRz);
      this.setEuler(this.neck, neckRx, neckRy, neckRz);
      this.setEuler(this.head, headRx, headRy, headRz);
    }

    // Clavicle/Shoulder scapular protraction, sky-aim elevation & breathing swell
    const skyUp = effPitch > 0.2 ? clamp((effPitch - 0.2) / 1.05, 0, 1) * (1 - rollTuck) : 0;
    const protractEnv = (1 - rollTuck) * (1 - this.actionBlend * 0.5);
    if (this.shoulderL) {
      const restSL = this.restPos.get(this.shoulderL);
      if (restSL) {
        const freeLeftPistol = stance.isPistol ? r : 0;
        const scZ = 0.032 * protractEnv * (1 - freeLeftPistol);
        const scX = -0.015 * protractEnv * (1 - freeLeftPistol);
        const scY = breath * 0.007 + skyUp * 0.02 - 0.008 * (1 - this.combatReadyBlend) * protractEnv;
        this.shoulderL.position.set(restSL.x + scX, restSL.y + scY, restSL.z + scZ);
      }
      // Protract left shoulder forward (Ry < 0) and elevate slightly on steep upward sky-aim (Rz > 0 lifts +X shoulder UP)
      const protractL = (-0.30 - 0.06 * this.adsBlend) * (1 - (stance.isPistol ? r * 0.85 : r * 0.15)) * (1 - rollTuck);
      this.setEuler(this.shoulderL, 0, protractL, breath * 0.02 + skyUp * 0.18);
    }
    if (this.shoulderR) {
      const restSR = this.restPos.get(this.shoulderR);
      if (restSR) {
        this.shoulderR.position.set(restSR.x, restSR.y + breath * 0.007 + skyUp * 0.015, restSR.z);
      }
      const retractR = (-0.10 - 0.06 * this.adsBlend) * (1 - r * 0.65) * (1 - rollTuck);
      this.setEuler(this.shoulderR, 0, retractR, -breath * 0.02 - skyUp * 0.12);
    }

    // -------------------------------------------------------------------------
    // PASS 3A — 4-Phase Asymmetric Multi-Harmonic Gait & Grounded 2-Bone Leg IK
    // -------------------------------------------------------------------------
    this.characterRoot.updateMatrixWorld(true);
    if (legIkWeight > 0.005 && this.pelvis && this.thighL && this.shinL && this.footL && this.thighR && this.shinR && this.footR) {
      this.solveGroundedLegs(input, phaseWarped, prevStride, isRolling, legIkWeight, rollTuck);
    }

    // -------------------------------------------------------------------------
    // PASS 2 & 3B — 3-Stance Weapon Controller, Reload, Actions & 2-Bone Arm IK
    // -------------------------------------------------------------------------
    this.updateWeaponAndArms(
      input,
      stance,
      t,
      phaseWarped,
      effectiveBladeYaw,
      effPitch,
      rzVal,
      rpVal,
      rrVal,
      pumpOffsetZ,
      isReloading,
      reloadP,
      actionKind,
      actionP,
      throwActive,
      throwU,
      rollTuck,
      armRIkWeight,
      armLIkWeight
    );

    // -------------------------------------------------------------------------
    // PASS 4B — Secondary Cloth & Backpack Springs
    // -------------------------------------------------------------------------
    this.updateSecondarySprings(dt, t, speed, localZ, localX, phaseWarped, rollTuck);

    // Final world matrix sync so getMuzzleWorldPos / getMuzzleWorldDir / getEjectWorldPos are exact this frame
    this.characterRoot.updateMatrixWorld(true);
  }

  /**
   * Evaluates the asymmetric 4-phase multi-harmonic Fourier foot trajectory & ankle pitch:
   * Contact (heel-strike dorsiflexion) -> Down compression -> Mid-stance flat plant ->
   * Push-off extension (+0.38 rad plantarflexion) -> High-heel swing fold (~115 deg sprint butt-kick).
   * Writes [sz, sy, ankleRx, pivotLift, inSwing] into pre-allocated scratch vector/fields (zero allocations).
   */
  private evalFootGaitPhase(
    psi: number,
    halfWin: number,
    r: number,
    dirLZ: number,
    scale: number,
    outVec: THREE.Vector4
  ): boolean {
    const wpsi = wrapAnglePi(psi);
    const inSwing = Math.abs(wpsi) < halfWin && this.strideAmp > 0.03;

    // Multi-harmonic fore-aft Fourier curve: fast swing + late-swing ground-speed retraction + monotonic zero-slip stance
    const sz = (Math.sin(psi) + (0.14 + 0.07 * r) * Math.sin(2 * psi + 0.52) - 0.035 * r * Math.sin(3 * psi)) * scale;

    let sy = 0;
    let rawAnkleRx = 0;
    if (inSwing) {
      const uSw = (wpsi + halfWin) / (2 * halfWin); // 0 (toe-off) -> 1 (heel-strike)
      const thetaSw = uSw * Math.PI;
      const uSin = Math.max(0, Math.sin(thetaSw));
      // Asymmetric high-heel swing curve peaking in early-mid swing (~0.36*PI) for crisp running knee fold
      sy = Math.pow(uSin, 1.15) * (1 + (0.42 + 0.38 * r) * Math.cos(thetaSw - 0.32)) * scale;

      const pushDecay = Math.pow(1 - Math.min(1, uSw / 0.48), 1.6);
      const strikeRise = Math.pow(Math.max(0, (uSw - 0.58) / 0.42), 1.5);
      rawAnkleRx = 0.38 * (0.72 + 0.28 * r) * pushDecay - 0.24 * strikeRise;
    } else {
      const stSpan = Math.max(1e-4, 2 * (Math.PI - halfWin));
      const stAng = wpsi >= halfWin ? wpsi - halfWin : wpsi + 2 * Math.PI - halfWin;
      const uSt = stAng / stSpan; // 0 (heel-strike) -> 1 (toe-off)
      if (uSt < 0.18) {
        const tr = 1 - uSt / 0.18;
        rawAnkleRx = -0.24 * tr * tr;
      } else if (uSt > 0.72) {
        const tp = (uSt - 0.72) / 0.28;
        rawAnkleRx = 0.38 * (0.72 + 0.28 * r) * tp * tp;
      } else {
        rawAnkleRx = 0;
      }
    }

    const ankleRx = rawAnkleRx * dirLZ * this.strideAmp * scale;
    // Anatomical heel (-0.05m) & ball/toe (+0.12m) sole pivot clearance so boots NEVER sink below ground y=0!
    const pivotLift = ankleRx > 0 ? 0.12 * Math.sin(ankleRx) : 0.05 * Math.sin(-ankleRx);
    outVec.set(sz, sy, ankleRx, pivotLift);
    return inSwing;
  }

  private readonly _gaitL = new THREE.Vector4();
  private readonly _gaitR = new THREE.Vector4();

  private solveGroundedLegs(
    input: HumanoidAnimInput,
    phaseWarped: number,
    prevStride: number,
    isRolling: boolean,
    legIkWeight: number,
    rollTuck: number
  ): void {
    const r = clamp(this.sprintBlend, 0, 1);
    const c = clamp(this.crouchBlend, 0, 1);

    const lowerYaw = this.smoothLowerYaw * (1 - rollTuck);
    const cosLY = Math.cos(lowerYaw);
    const sinLY = Math.sin(lowerYaw);

    // Directional stride axis expressed in the lower-body gait frame (Ry(-lowerYaw))
    const spd = Math.hypot(this.smoothLocalX, this.smoothLocalZ);
    const rawDirLX = spd > 0.05 ? this.smoothLocalX / spd : 0;
    const rawDirLZ = spd > 0.05 ? this.smoothLocalZ / spd : 1;
    const dirLX = rawDirLX * cosLY - rawDirLZ * sinLY;
    const dirLZ = rawDirLX * sinLY + rawDirLZ * cosLY;

    // Duty-cycle skew: ~57% grounded stance in sneak, ~53% in walk/jog, ~44% stance + ~12% airborne flight in sprint
    const dutyBias = -0.08 - 0.08 * c + 0.28 * r;
    const halfWin = Math.acos(clamp(-dutyBias, -0.95, 0.95));

    const backpedalScale = 1 - 0.18 * r * clamp(-dirLZ, 0, 1);
    const strideLen = lerp(lerp(0.35, 0.25, c), 0.45, r) * backpedalScale * this.strideAmp;
    const latStrideLen = strideLen * 0.65;
    const liftHeight = lerp(lerp(0.16, 0.09, c), 0.28, r) * this.strideAmp;

    // Decay combat weaver split-stance stagger smoothly to 0 as strideAmp -> 0.55 (eliminates 21cm running limp!)
    const weaverWeight = 1 - smoothstep(0.08, 0.55, this.strideAmp);
    // Speed-narrowed lateral foot track: ±0.115m idle -> ±0.058m jog -> ±0.044m sprint
    const runTrackX = lerp(0.058, 0.044, r) + 0.022 * c * (1 - r);
    const baseLX = lerp(lerp(0.115, 0.138, c), runTrackX, this.strideAmp);
    const baseRX = -lerp(lerp(0.122, 0.145, c), runTrackX, this.strideAmp);
    const idleLZ = lerp(0.10, 0.17, c) * weaverWeight;
    const idleRZ = lerp(-0.11, -0.20, c) * weaverWeight;

    const rightScale = 1 - 0.35 * this.limpBlend;
    const inSwingL = this.evalFootGaitPhase(phaseWarped, halfWin, r, dirLZ, 1.0, this._gaitL);
    const inSwingR = this.evalFootGaitPhase(phaseWarped + Math.PI, halfWin, r, dirLZ, rightScale, this._gaitR);

    // Clamp cross-body lateral foot targets so Left (+X) never crosses past -0.025m and Right (-X) never crosses past +0.025m
    const liftL = liftHeight * this._gaitL.y + this._gaitL.w;
    const footLX = clamp(
      baseLX + dirLX * latStrideLen * this._gaitL.x + Math.abs(dirLX) * 0.020 * this.strideAmp,
      -0.025,
      0.34
    );
    const footLZ = idleLZ + dirLZ * strideLen * this._gaitL.x;

    const liftR = liftHeight * this._gaitR.y + this._gaitR.w;
    const footRX = clamp(
      baseRX + dirLX * latStrideLen * this._gaitR.x - Math.abs(dirLX) * 0.020 * this.strideAmp,
      -0.34,
      0.025
    );
    const footRZ = idleRZ + dirLZ * strideLen * this._gaitR.x;

    // Rotate lower-body foot targets by Ry(lowerYaw) into characterRoot local space, then to world space
    const rootFootLX = footLX * cosLY + footLZ * sinLY;
    const rootFootLZ = -footLX * sinLY + footLZ * cosLY;
    const rootFootRX = footRX * cosLY + footRZ * sinLY;
    const rootFootRZ = -footRX * sinLY + footRZ * cosLY;

    const rootMat = this.characterRoot.matrixWorld;
    this._v8.set(rootFootLX, 0.08 + liftL, rootFootLZ).applyMatrix4(rootMat); // footL world
    this._v9.set(rootFootRX, 0.08 + liftR, rootFootRZ).applyMatrix4(rootMat); // footR world

    // Terrain height adaptation (ramps, curbs, craters, stairs)
    if (input.groundHeightAt && rollTuck < 0.1) {
      this._v10.setFromMatrixPosition(rootMat);
      const rootGroundY = input.groundHeightAt(this._v10.x, this._v10.z);
      const gL = input.groundHeightAt(this._v8.x, this._v8.z);
      const gR = input.groundHeightAt(this._v9.x, this._v9.z);
      const dL = clamp(gL - rootGroundY, -0.34, 0.32);
      const dR = clamp(gR - rootGroundY, -0.34, 0.32);

      this._v8.y = this._v10.y + dL + 0.08 + liftL;
      this._v9.y = this._v10.y + dR + 0.08 + liftR;
    }

    // Smooth C-infinity compass-gait pelvis reach compliance weighted strictly by grounded stanceW
    // (airborne high-heel swing feet have stanceW = 0 and NEVER pull Pelvis down; reqDrop <= 0.075m)
    if (this.pelvis && rollTuck < 0.1) {
      const maxLegReach = (this.legL1 + this.legL2) * 0.992 - 0.002;
      const maxReachSq = maxLegReach * maxLegReach;

      this.thighL!.updateWorldMatrix(true, false);
      this.thighR!.updateWorldMatrix(true, false);
      this._v10.setFromMatrixPosition(this.thighL!.matrixWorld);
      this._v11.setFromMatrixPosition(this.thighR!.matrixWorld);

      const stanceWL = clamp(1 - this._gaitL.y * 3.5, 0, 1);
      const stanceWR = clamp(1 - this._gaitR.y * 3.5, 0, 1);

      const dxL = this._v8.x - this._v10.x;
      const dzL = this._v8.z - this._v10.z;
      const maxVertL = Math.sqrt(Math.max(0.04, maxReachSq - dxL * dxL - dzL * dzL));
      const overL = ((this._v10.y - this._v8.y) - maxVertL) * stanceWL;

      const dxR = this._v9.x - this._v11.x;
      const dzR = this._v9.z - this._v11.z;
      const maxVertR = Math.sqrt(Math.max(0.04, maxReachSq - dxR * dxR - dzR * dzR));
      const overR = ((this._v11.y - this._v9.y) - maxVertR) * stanceWR;

      const dropL = stanceWL > 0.0001 ? smoothMax0(overL, 0.005) * stanceWL : 0;
      const dropR = stanceWR > 0.0001 ? smoothMax0(overR, 0.005) * stanceWR : 0;
      const reqDrop = Math.min(0.075, Math.max(dropL, dropR));
      if (reqDrop > 0.0001) {
        this.pelvis.position.y -= reqDrop;
        this.pelvis.updateMatrixWorld(true);
      }
    }

    // World knee pole vectors rotated with lower-body heading (forward + slight outward splay so knees never collide)
    this._v10
      .set(0.15 * cosLY + 1.0 * sinLY, 0.24, -0.15 * sinLY + 1.0 * cosLY)
      .transformDirection(rootMat)
      .normalize(); // Left knee pole
    this._v11
      .set(-0.15 * cosLY + 1.0 * sinLY, 0.24, 0.15 * sinLY + 1.0 * cosLY)
      .transformDirection(rootMat)
      .normalize(); // Right knee pole

    this.solveTwoBoneIK(this.thighL!, this.shinL!, this._v8, this._v10, this.legL1, this.legL2, true, legIkWeight);
    this.solveTwoBoneIK(this.thighR!, this.shinR!, this._v9, this._v11, this.legL1, this.legL2, true, legIkWeight);

    // 4-Phase ankle pitch + lower-body heading yaw orientation
    this.characterRoot.getWorldQuaternion(this._q6);
    this.orientFootFlat(this.shinL!, this.footL!, this._q6, this._gaitL.z, lowerYaw, legIkWeight);
    this.orientFootFlat(this.shinR!, this.footR!, this._q6, this._gaitR.z, lowerYaw, legIkWeight);

    // Fire footstep audio/dust callback on exact swing -> planted stance touchdown using freshly solved boot world position!
    if (input.onFootstep && this.strideAmp > 0.26 && !isRolling && this.stridePhase > prevStride) {
      if (this.prevInSwingL && !inSwingL && this.footL) {
        this.footL.updateWorldMatrix(true, false);
        this._v15.setFromMatrixPosition(this.footL.matrixWorld);
        input.onFootstep(this._v15, true);
      }
      if (this.prevInSwingR && !inSwingR && this.footR) {
        this.footR.updateWorldMatrix(true, false);
        this._v15.setFromMatrixPosition(this.footR.matrixWorld);
        input.onFootstep(this._v15, false);
      }
    }
    this.prevInSwingL = inSwingL;
    this.prevInSwingR = inSwingR;
  }

  private orientFootFlat(
    shin: THREE.Object3D,
    foot: THREE.Object3D,
    rootWorldQuat: THREE.Quaternion,
    anklePitch: number,
    footYaw: number,
    weight: number
  ): void {
    shin.updateWorldMatrix(true, false);
    shin.getWorldQuaternion(this._q7);
    this._e1.set(anklePitch, footYaw, 0, 'YXZ');
    this._q8.setFromEuler(this._e1);
    // desiredFootWorld = rootWorldQuat * Ry(footYaw) * Rx(anklePitch)
    this._q8.premultiply(rootWorldQuat);
    // localFoot = inv(shinWorld) * desiredFootWorld
    this._q7.invert().multiply(this._q8);
    if (weight >= 0.999) {
      foot.quaternion.copy(this._q7);
    } else {
      foot.quaternion.slerp(this._q7, weight);
    }
  }

  private updateWeaponAndArms(
    input: HumanoidAnimInput,
    stance: WeaponStanceConfig,
    t: number,
    phaseWarped: number,
    effectiveBladeYaw: number,
    effPitch: number,
    recoilZVal: number,
    recoilPitchVal: number,
    recoilRollVal: number,
    pumpOffsetZ: number,
    isReloading: boolean,
    reloadP: number,
    actionKind: PlayerActionKind | null,
    actionP: number,
    throwActive: boolean,
    throwU: number,
    rollTuck: number,
    armRIkWeight: number,
    armLIkWeight: number
  ): void {
    if (!this.chest || !this.upperArmR || !this.forearmR || !this.handR || !this.upperArmL || !this.forearmL || !this.handL) {
      return;
    }

    this.chest.updateWorldMatrix(true, false);
    const chestMat = this.chest.matrixWorld;
    this.chest.getWorldQuaternion(this._q5);

    const r = clamp(this.sprintBlend, 0, 1);

    // -------------------------------------------------------------------------
    // 1. 3-Stance Upper-Body Weapon Target in Chest Space:
    //    - Stance 3 (combatReadyBlend -> 1): Shouldered ADS / Combat-Ready / Crouch-Sneak pocket
    //    - Stance 2 (combatReadyBlend -> 0): Relaxed organic Patrol Low-Ready Carry with figure-8 stride sway
    //    - Stance 1 (sprintBlend -> 1): Lissajous Figure-8 Across-Chest Sprint Pump (1-hand pump for m9s!)
    // -------------------------------------------------------------------------
    const cbx = lerp(stance.hipPos[0], stance.adsPos[0], this.adsBlend);
    const cby = lerp(stance.hipPos[1], stance.adsPos[1], this.adsBlend);
    const cbz = lerp(stance.hipPos[2], stance.adsPos[2], this.adsBlend);
    const cbrx = lerp(stance.hipRot[0], stance.adsRot[0], this.adsBlend);
    const cbry = lerp(stance.hipRot[1], stance.adsRot[1], this.adsBlend) - effectiveBladeYaw;
    const cbrz = lerp(stance.hipRot[2], stance.adsRot[2], this.adsBlend);

    // Stance 2: Relaxed Patrol Low-Ready Carry across chest/hip (zero turret-lock!)
    const patWave1 = Math.sin(phaseWarped - 0.30) * this.strideAmp;
    const patWave2 = Math.cos(2 * phaseWarped - 0.40) * this.strideAmp;
    const patSin = Math.sin(phaseWarped) * this.strideAmp;

    let patX: number;
    let patY: number;
    let patZ: number;
    let patRx: number;
    let patRy: number;
    let patRz: number;
    if (stance.isPistol) {
      patX = -0.055 + 0.030 * patWave1;
      patY = 0.010 + 0.022 * patWave2;
      patZ = 0.300 - 0.018 * patSin;
      patRx = 0.22 + 0.05 * patWave2;
      patRy = -effectiveBladeYaw + 0.22 + 0.06 * patWave1;
      patRz = -0.10 - 0.03 * patSin;
    } else {
      patX = stance.hipPos[0] + 0.045 + 0.036 * patWave1;
      patY = 0.008 + 0.024 * patWave2;
      patZ = stance.hipPos[2] - 0.022 - 0.018 * patSin;
      patRx = 0.20 + 0.05 * patWave2;
      patRy = -effectiveBladeYaw + 0.38 + 0.08 * patWave1;
      patRz = -0.16 - 0.04 * patSin;
    }

    let wx = lerp(patX, cbx, this.combatReadyBlend);
    let wy = lerp(patY, cby, this.combatReadyBlend);
    let wz = lerp(patZ, cbz, this.combatReadyBlend);
    let wrx = lerp(patRx, cbrx, this.combatReadyBlend);
    let wry = lerp(patRy, cbry, this.combatReadyBlend);
    let wrz = lerp(patRz, cbrz, this.combatReadyBlend);

    // Subtle figure-8 idle breathing sway (damped 75% in ADS)
    const swayMult = (1 - this.adsBlend * 0.75) * (1 - r);
    wx += Math.sin(t * 1.35) * 0.006 * swayMult;
    wy += Math.sin(t * 2.70) * 0.004 * swayMult;

    // Stabilized combat-glide weapon micro-sway when moving in combat-ready stance
    const combatWalkScale = this.combatReadyBlend * (1 - this.adsBlend * 0.72) * this.strideAmp * (1 - r);
    wx += Math.sin(phaseWarped - 0.25) * 0.011 * combatWalkScale;
    wy += Math.cos(2 * phaseWarped - 0.40) * 0.007 * combatWalkScale;

    // Stance 1: Sprint Lissajous Figure-8 Tactical Across-Chest Pump
    if (r > 0.001) {
      const fig1 = Math.sin(phaseWarped - 0.35);
      const fig2 = Math.cos(2 * phaseWarped - 0.50);
      const figSin = Math.sin(phaseWarped);
      const figCos2 = Math.cos(2 * phaseWarped);
      if (stance.isPistol) {
        // Sidearm m9s: crisp 1-handed contralateral runner pump on right side
        const spX = -0.14 + 0.045 * fig1 * this.strideAmp;
        const spY = -0.04 + 0.055 * Math.cos(2 * phaseWarped - 0.45) * this.strideAmp;
        const spZ = 0.24 + 0.090 * fig1 * this.strideAmp;
        wx = lerp(wx, spX, r);
        wy = lerp(wy, spY, r);
        wz = lerp(wz, spZ, r);
        wrx = lerp(wrx, 0.38 - 0.20 * fig1 * this.strideAmp, r);
        wry = lerp(wry, 0.24 + 0.08 * fig1 * this.strideAmp, r);
        wrz = lerp(wrz, -0.14, r);
      } else {
        // Two-handed rifles/shotgun/DMR/railgun: dynamic Lissajous figure-8 across chest + fore-aft elbow drive
        const spX = -0.065 + 0.078 * fig1 * this.strideAmp;
        const spY = -0.018 + 0.046 * fig2 * this.strideAmp;
        const spZ = stance.hipPos[2] - 0.028 * figSin * this.strideAmp;
        wx = lerp(wx, spX, r);
        wy = lerp(wy, spY, r);
        wz = lerp(wz, spZ, r);
        wrx = lerp(wrx, 0.14 + 0.11 * figCos2 * this.strideAmp, r);
        wry = lerp(wry, 0.82 + 0.16 * fig1 * this.strideAmp, r);
        wrz = lerp(wrz, -0.26 - 0.08 * figSin * this.strideAmp, r);
      }
    }

    // Dive-roll protective weapon tuck across chest
    if (rollTuck > 0.001) {
      wx = lerp(wx, -0.05, rollTuck);
      wy = lerp(wy, -0.02, rollTuck);
      wz = lerp(wz, Math.min(0.20, stance.hipPos[2]), rollTuck);
      wrx = lerp(wrx, 0.20, rollTuck);
      wry = lerp(wry, 0.72, rollTuck);
      wrz = lerp(wrz, -0.32, rollTuck);
    }

    // Reload weapon cant (exposes mag well & bolt cleanly to over-right-shoulder TPS camera!)
    let reloadEnv = 0;
    if (isReloading) {
      reloadEnv = smoothstep(0, 0.12, reloadP) * (1 - smoothstep(0.90, 1.0, reloadP));
      // Mag seat jolt at 0.72..0.80
      const seatJolt = reloadP > 0.72 && reloadP < 0.82
        ? Math.sin(((reloadP - 0.72) / 0.10) * Math.PI) * 0.024
        : 0;
      wx = lerp(wx, -0.09, reloadEnv);
      wy = lerp(wy, 0.035 + seatJolt, reloadEnv);
      wz = lerp(wz, 0.24, reloadEnv);
      wrx = lerp(wrx, -0.18, reloadEnv);
      wry = lerp(wry, 0.34, reloadEnv);
      wrz = lerp(wrz, -0.44, reloadEnv);
    }

    // Channeled survival action weapon sling/dip
    if (this.actionBlend > 0.001 && actionKind) {
      if (actionKind === 'heal_wrap' || actionKind === 'suture') {
        wx = lerp(wx, -0.19, this.actionBlend);
        wy = lerp(wy, -0.16, this.actionBlend);
        wz = lerp(wz, 0.15, this.actionBlend);
        wrx = lerp(wrx, 1.05, this.actionBlend);
        wry = lerp(wry, 0.18, this.actionBlend);
        wrz = lerp(wrz, -0.18, this.actionBlend);
      } else if (actionKind === 'heal_inject' || actionKind === 'eat_ration') {
        wx = lerp(wx, -0.18, this.actionBlend);
        wy = lerp(wy, -0.08, this.actionBlend);
        wz = lerp(wz, 0.18, this.actionBlend);
        wrx = lerp(wrx, 0.65, this.actionBlend);
        wry = lerp(wry, 0.25, this.actionBlend);
        wrz = lerp(wrz, -0.15, this.actionBlend);
      } else if (actionKind === 'plate' || actionKind === 'ammo') {
        wx = lerp(wx, -0.22, this.actionBlend);
        wy = lerp(wy, -0.19, this.actionBlend);
        wz = lerp(wz, 0.11, this.actionBlend);
        wrx = lerp(wrx, 1.18, this.actionBlend);
        wry = lerp(wry, 0.08, this.actionBlend);
        wrz = lerp(wrz, -0.12, this.actionBlend);
      } else {
        // search / breach / hack / extract: weapon held one-handed right-low while left hand works target
        wx = lerp(wx, -0.19, this.actionBlend);
        wy = lerp(wy, -0.05, this.actionBlend);
        wz = lerp(wz, 0.21, this.actionBlend);
        wrx = lerp(wrx, 0.35, this.actionBlend);
        wry = lerp(wry, -0.06, this.actionBlend);
        wrz = lerp(wrz, -0.08, this.actionBlend);
      }
    }

    // Overhand throw lowers right weapon briefly so left arm swings cleanly
    if (throwActive) {
      const thEnv = Math.sin(throwU * Math.PI);
      wy -= 0.07 * thEnv;
      wrx += 0.24 * thEnv;
    }

    // XR-9 railgun pre-charge micro-vibration + coil glow
    const charge = clamp(input.weaponCharge ?? 0, 0, 1);
    if (this.weaponId === 'xr9' && charge > 0.01) {
      const vib = charge * 0.0028;
      wx += Math.sin(t * 95) * vib;
      wy += Math.cos(t * 112) * vib;
    }

    // Add recoil kickback & muzzle climb springs (negative Z = back into shoulder, negative Rx = barrel climbs UP!)
    wz += recoilZVal;
    wrx += recoilPitchVal;
    wrz += recoilRollVal;

    // Scale aimControlWeight down to 0.15 in un-ADS Patrol Carry (releasing turret-lock!) and 1.0 in ADS/Combat-Ready!
    const stanceAimWeight = lerp(0.15, 1.0, this.combatReadyBlend);
    const aimControlWeight = stanceAimWeight * (1 - r) * (1 - reloadEnv) * (1 - this.actionBlend) * (1 - rollTuck);
    if (effPitch > 0.2) {
      const upRatio = clamp((effPitch - 0.2) / 1.05, 0, 1);
      wx += upRatio * 0.025 * aimControlWeight;
      wy -= upRatio * 0.035 * aimControlWeight;
      wz -= upRatio * 0.015 * aimControlWeight;
    }

    // Convert weapon target pos from Chest space -> World space
    this._v8.set(wx, wy, wz).applyMatrix4(chestMat);

    // Build Chest-space weapon orientation (drives patrol low-ready sway, sprint figure-8, reload cant, dive-roll, actions)
    this._e1.set(wrx, wry, wrz, 'YXZ');
    this._q6.setFromEuler(this._e1);
    this._q6.premultiply(this._q5); // chest-attached world quat

    // Build exact Character-Root aim-aligned world orientation so ADS, combat-ready, crouch-sneak & sky-aim (+71 deg)
    // converge the weapon barrel dead-straight along the true aim pitch/yaw ray!
    if (aimControlWeight > 0.001) {
      this.characterRoot.getWorldQuaternion(this._q7);
      const aimScale = smoothstep(0.35, 0.95, aimControlWeight);
      const aimRx = lerp(stance.hipRot[0], stance.adsRot[0], Math.max(this.adsBlend, aimScale)) - effPitch + recoilPitchVal;
      const aimRy = lerp(stance.hipRot[1], stance.adsRot[1], Math.max(this.adsBlend, aimScale));
      const aimRz = lerp(stance.hipRot[2], stance.adsRot[2], Math.max(this.adsBlend, aimScale)) + recoilRollVal;
      this._e1.set(aimRx, aimRy, aimRz, 'YXZ');
      this._q8.setFromEuler(this._e1);
      this._q8.premultiply(this._q7); // exact world aim-aligned weapon quat
      if (aimControlWeight >= 0.999) {
        this._q6.copy(this._q8);
      } else {
        this._q6.slerp(this._q8, aimControlWeight);
      }
    }

    // Optional fine barrel alignment toward aimTargetWorld (clamped <= 18 deg so stance never breaks)
    if (input.aimTargetWorld && aimControlWeight > 0.65 && !throwActive) {
      this._v9.subVectors(input.aimTargetWorld, this._v8);
      const distToAim = this._v9.length();
      if (distToAim > 1.8) {
        this._v9.multiplyScalar(1 / distToAim); // desired world barrel dir
        this._v10.set(0, 0, 1).applyQuaternion(this._q6).normalize(); // current world barrel dir
        const dot = clamp(this._v10.dot(this._v9), -1, 1);
        const angle = Math.acos(dot);
        if (angle > 0.002 && angle < 0.65) {
          this._v11.crossVectors(this._v10, this._v9);
          if (this._v11.lengthSq() > 1e-6) {
            this._v11.normalize();
            const steerAngle = Math.min(angle, 0.31) * aimControlWeight;
            this._q7.setFromAxisAngle(this._v11, steerAngle);
            this._q6.premultiply(this._q7);
          }
        }
      }
    }

    // 2. Solve Right Arm 2-bone IK -> Hand_R lands at weaponTargetWorldPos
    this._v10.set(-0.72, -0.58, -0.35).transformDirection(chestMat).normalize(); // Right elbow pole
    this.solveTwoBoneIK(this.upperArmR, this.forearmR, this._v8, this._v10, this.armL1, this.armL2, false, armRIkWeight);

    // Orient Hand_R exactly to weaponTargetWorldQuat (weapon is child of Hand_R at identity!)
    this.forearmR.updateWorldMatrix(true, false);
    this.forearmR.getWorldQuaternion(this._q7);
    this._q7.invert().multiply(this._q6);
    if (armRIkWeight >= 0.999) {
      this.handR.quaternion.copy(this._q7);
    } else {
      this.handR.quaternion.slerp(this._q7, armRIkWeight);
    }

    // 3. Animate weapon internal moving parts BEFORE querying Grip_L world socket!
    this.updateWeaponSubParts(isReloading, reloadP, input.isDryReload ?? true, pumpOffsetZ, charge);

    // Refresh Hand_R + weapon + Grip_L / Weapon_Pump / Mag_Pivot world matrices
    this.handR.updateMatrixWorld(true);

    // 4. Compute Left Hand world target (Grip_L default, free contralateral pistol sprint swing, or Reload/Throw/Action)
    let hasLeftTarget = false;

    if (throwActive) {
      // Overhand grenade/flare/EMP throw
      if (throwU < 0.22) {
        const u = smoothstep(0, 0.22, throwU);
        this._v9.set(lerp(0.05, 0.28, u), lerp(0.05, 0.30, u), lerp(0.32, -0.18, u));
      } else if (throwU < 0.36) {
        const u = smoothstep(0.22, 0.36, throwU);
        this._v9.set(lerp(0.28, 0.12, u), lerp(0.30, 0.22, u), lerp(-0.18, 0.46, u));
      } else {
        const u = smoothstep(0.36, 1.0, throwU);
        this._v9.set(0.12, 0.22, 0.46).applyMatrix4(chestMat);
        if (this.sockGripL) {
          this._v11.setFromMatrixPosition(this.sockGripL.matrixWorld);
          this._v9.lerp(this._v11, u);
        }
        hasLeftTarget = true;
      }
      if (!hasLeftTarget) {
        this._v9.applyMatrix4(chestMat);
        hasLeftTarget = true;
      }
    } else if (isReloading) {
      hasLeftTarget = this.computeReloadLeftHandTarget(reloadP, input.isDryReload ?? true, chestMat, this._v9);
    } else if (actionKind && this.actionBlend > 0.05) {
      this.computeActionLeftHandTarget(actionKind, actionP, t, chestMat, this._v9);
      if (this.actionBlend < 0.99 && this.sockGripL) {
        this._v11.setFromMatrixPosition(this.sockGripL.matrixWorld);
        this._v9.lerpVectors(this._v11, this._v9, this.actionBlend);
      }
      hasLeftTarget = true;
    } else if (stance.isPistol && r > 0.01 && rollTuck < 0.05) {
      // Sidearm m9s sprint: Left arm swings freely along contralateral runner pump arc!
      const leftPump = -this.smoothGaitDir * Math.sin(phaseWarped - 0.35) * this.strideAmp;
      const lx = 0.19 - 0.045 * leftPump;
      const ly = -0.11 + 0.085 * leftPump + 0.025 * Math.cos(2 * phaseWarped - 0.50) * this.strideAmp;
      const lz = 0.06 + 0.19 * leftPump;
      this._v9.set(lx, ly, lz).applyMatrix4(chestMat);
      if (r < 0.999 && this.sockGripL) {
        this._v11.setFromMatrixPosition(this.sockGripL.matrixWorld);
        this._v9.lerpVectors(this._v11, this._v9, r);
      }
      hasLeftTarget = true;
    } else if (this.sockGripL) {
      // Two-handed grip across Patrol, ADS, Combat-Ready, Crouch-Sneak, Rifle Sprint & Shotgun-Pump: exact Grip_L lock!
      this._v9.setFromMatrixPosition(this.sockGripL.matrixWorld);
      hasLeftTarget = true;
    } else if (this.weaponModel) {
      this._v9.set(0, -0.02, 0.26).applyMatrix4(this.weaponModel.matrixWorld);
      hasLeftTarget = true;
    }

    if (hasLeftTarget) {
      this._v10.set(0.66, -0.62, -0.28).transformDirection(chestMat).normalize(); // Left elbow pole
      this.solveTwoBoneIK(this.upperArmL, this.forearmL, this._v9, this._v10, this.armL1, this.armL2, false, armLIkWeight);
      this.handL.quaternion.identity();
    }
  }

  private updateWeaponSubParts(
    isReloading: boolean,
    reloadP: number,
    isDryReload: boolean,
    pumpOffsetZ: number,
    charge: number
  ): void {
    // Weapon_Bolt slide blowback & dry-reload rack
    if (this.partBolt) {
      let boltSlideZ = -0.058 * this.boltBlowback;
      if (isReloading && isDryReload && reloadP > 0.82 && reloadP < 0.98) {
        const u = (reloadP - 0.82) / 0.16;
        const rack = u < 0.5 ? smoothstep(0, 0.5, u) : 1 - smoothstep(0.5, 1, u);
        boltSlideZ = Math.min(boltSlideZ, -0.082 * rack);
      }
      this.partBolt.position.set(this.boltRestPos.x, this.boltRestPos.y, this.boltRestPos.z + boltSlideZ);
    }

    // Weapon_Pump slide rack (shotgun post-shot pump & dry-reload rack) — moves child Grip_L!
    if (this.partPump) {
      let pz = pumpOffsetZ;
      if (isReloading && reloadP > 0.82 && reloadP < 0.98) {
        const u = (reloadP - 0.82) / 0.16;
        const rack = u < 0.5 ? smoothstep(0, 0.5, u) : 1 - smoothstep(0.5, 1, u);
        pz = Math.min(pz, -0.125 * rack);
      }
      this.partPump.position.set(this.pumpRestPos.x, this.pumpRestPos.y, this.pumpRestPos.z + pz);
    }

    // Weapon_Mag 4-phase reload ejection & seating
    if (this.partMag) {
      if (isReloading) {
        if (reloadP < 0.25) {
          // 0.00..0.25: Unseat magazine downward out of mag well
          const u = smoothstep(0.08, 0.25, reloadP);
          this.partMag.visible = true;
          this.partMag.position.set(this.magRestPos.x, this.magRestPos.y - 0.19 * u, this.magRestPos.z);
        } else if (reloadP < 0.55) {
          // 0.25..0.55: Magazine removed while Hand_L swaps at chest pouch
          this.partMag.visible = reloadP > 0.46;
          this.partMag.position.set(this.magRestPos.x, this.magRestPos.y - 0.24, this.magRestPos.z);
        } else if (reloadP < 0.76) {
          // 0.55..0.76: Snap fresh magazine up into Mag_Pivot
          const u = smoothstep(0.55, 0.74, reloadP);
          this.partMag.visible = true;
          this.partMag.position.set(this.magRestPos.x, this.magRestPos.y - 0.22 * (1 - u), this.magRestPos.z);
        } else {
          this.partMag.visible = true;
          this.partMag.position.copy(this.magRestPos);
        }
      } else {
        this.partMag.visible = true;
        this.partMag.position.copy(this.magRestPos);
      }
    }

    // XR-9 Rail_Coils emissive capacitor charge & discharge glow
    if (this.railCoilMat) {
      const baseGlow = 1.8;
      const chargeGlow = charge * 11.2;
      const postGlow = this.railDischargeGlow * 9.0;
      this.railCoilMat.emissiveIntensity = baseGlow + Math.max(chargeGlow, postGlow);
    }
  }

  private computeReloadLeftHandTarget(
    reloadP: number,
    isDryReload: boolean,
    chestMat: THREE.Matrix4,
    out: THREE.Vector3
  ): boolean {
    const gripWorld = this._v11;
    const magWorld = this._v12;
    const pouchWorld = this._v13;
    const boltWorld = this._v14;

    if (this.sockGripL) {
      gripWorld.setFromMatrixPosition(this.sockGripL.matrixWorld);
    } else if (this.weaponModel) {
      gripWorld.set(0, -0.02, 0.26).applyMatrix4(this.weaponModel.matrixWorld);
    } else {
      gripWorld.set(-0.08, 0.02, 0.42).applyMatrix4(chestMat);
    }

    if (this.partMag) {
      this.partMag.updateWorldMatrix(true, false);
      magWorld.setFromMatrixPosition(this.partMag.matrixWorld);
    } else if (this.sockMagPivot) {
      magWorld.setFromMatrixPosition(this.sockMagPivot.matrixWorld);
    } else {
      magWorld.copy(gripWorld);
    }

    // Chest/hip ammo pouch position in Chest space
    pouchWorld.set(0.06, -0.11, 0.16).applyMatrix4(chestMat);

    if (this.partPump && this.weaponId === 'viper12') {
      this.partPump.updateWorldMatrix(true, false);
      boltWorld.setFromMatrixPosition(this.partPump.matrixWorld);
    } else if (this.partBolt) {
      this.partBolt.updateWorldMatrix(true, false);
      boltWorld.setFromMatrixPosition(this.partBolt.matrixWorld);
    } else {
      boltWorld.copy(gripWorld);
    }

    if (reloadP < 0.10) {
      // Reach from Grip_L to Mag_Pivot
      out.lerpVectors(gripWorld, magWorld, smoothstep(0, 0.10, reloadP));
    } else if (reloadP < 0.25) {
      // Pull mag smoothly out
      out.copy(magWorld);
    } else if (reloadP < 0.44) {
      // Carry down to chest pouch
      out.lerpVectors(magWorld, pouchWorld, smoothstep(0.25, 0.44, reloadP));
    } else if (reloadP < 0.55) {
      // Grab fresh mag from pouch and begin lift
      out.lerpVectors(pouchWorld, magWorld, smoothstep(0.44, 0.55, reloadP));
    } else if (reloadP < 0.78) {
      // Drive fresh mag firmly into Mag_Pivot
      out.copy(magWorld);
    } else if (reloadP < 0.85) {
      // Transition to bolt/pump rack (dry reload) or straight back to Grip_L (tactical)
      const u = smoothstep(0.78, 0.85, reloadP);
      out.lerpVectors(magWorld, isDryReload ? boltWorld : gripWorld, u);
    } else if (reloadP < 0.95 && isDryReload) {
      // Rack bolt/slide/pump
      out.copy(boltWorld);
    } else {
      // Return smoothly onto Grip_L
      const u = smoothstep(0.95, 1.0, reloadP);
      out.lerpVectors(isDryReload ? boltWorld : gripWorld, gripWorld, u);
    }
    return true;
  }

  private computeActionLeftHandTarget(
    kind: PlayerActionKind,
    actionP: number,
    t: number,
    chestMat: THREE.Matrix4,
    out: THREE.Vector3
  ): void {
    if (kind === 'heal_wrap' || kind === 'suture') {
      if (this.propBandage) this.propBandage.visible = true;
      // Orbit around right forearm in 3 clear wrapping cycles
      const ang = actionP * Math.PI * 6;
      const fx = -0.14 + Math.cos(ang) * 0.065;
      const fy = -0.06 + Math.sin(ang) * 0.045;
      const fz = 0.24 + Math.sin(ang * 0.5) * 0.025;
      out.set(fx, fy, fz).applyMatrix4(chestMat);
    } else if (kind === 'heal_inject') {
      if (this.propInjector) this.propInjector.visible = actionP < 0.86;
      if (actionP < 0.30) {
        const u = smoothstep(0, 0.30, actionP);
        out.set(lerp(0.14, 0.04, u), lerp(-0.10, 0.14, u), lerp(0.16, 0.26, u)).applyMatrix4(chestMat);
      } else if (actionP < 0.56) {
        // Firm press into right chest/deltoid
        const u = smoothstep(0.30, 0.42, actionP);
        out.set(lerp(0.04, -0.08, u), lerp(0.14, 0.11, u), lerp(0.26, 0.16, u)).applyMatrix4(chestMat);
      } else {
        // Withdraw & toss spent injector
        const u = smoothstep(0.56, 1.0, actionP);
        out.set(lerp(-0.08, 0.22, u), lerp(0.11, 0.04, u), lerp(0.16, 0.32, u)).applyMatrix4(chestMat);
      }
    } else if (kind === 'plate') {
      if (this.propPlate) this.propPlate.visible = actionP > 0.12 && actionP < 0.86;
      if (actionP < 0.32) {
        // Pull dark ceramic strike plate up from waist
        const u = smoothstep(0, 0.32, actionP);
        out.set(0.02, lerp(-0.22, 0.02, u), lerp(0.20, 0.26, u)).applyMatrix4(chestMat);
      } else if (actionP < 0.76) {
        // Slide plate down into chest carrier
        const u = smoothstep(0.32, 0.76, actionP);
        out.set(0.0, lerp(0.06, -0.02, u), lerp(0.24, 0.17, u)).applyMatrix4(chestMat);
      } else {
        // Firm double-tap seat check on chest rig
        const tap = Math.sin(((actionP - 0.76) / 0.24) * Math.PI * 2) * 0.035;
        out.set(-0.01, 0.02, 0.17 + Math.abs(tap)).applyMatrix4(chestMat);
      }
    } else if (kind === 'ammo') {
      // Two rapid magazine restock sweeps from belt pouch to chest rig
      const cyc = (actionP * 2) % 1;
      const lift = Math.sin(cyc * Math.PI);
      out.set(0.05, lerp(-0.18, 0.03, lift), lerp(0.18, 0.23, lift)).applyMatrix4(chestMat);
    } else if (kind === 'eat_ration') {
      // Pull sealed ration up from pouch (0..0.26), hold near chin/mouth (0.26..0.80), stow (0.80..1.0)
      if (actionP < 0.26) {
        const u = smoothstep(0, 0.26, actionP);
        out.set(lerp(0.10, 0.03, u), lerp(-0.16, 0.22, u), lerp(0.18, 0.19, u)).applyMatrix4(chestMat);
      } else if (actionP < 0.80) {
        const bite = Math.sin(((actionP - 0.26) / 0.54) * Math.PI * 3) * 0.018;
        out.set(0.03, 0.22 + bite, 0.19 - Math.abs(bite) * 0.6).applyMatrix4(chestMat);
      } else {
        const u = smoothstep(0.80, 1.0, actionP);
        out.set(lerp(0.03, 0.12, u), lerp(0.22, -0.10, u), lerp(0.19, 0.22, u)).applyMatrix4(chestMat);
      }
    } else {
      // search / breach / hack / extract: tactile working motion forward at latch/terminal/valve
      const oscX = Math.sin(t * 9.5) * 0.045;
      const oscY = Math.cos(t * 7.2) * 0.03;
      out.set(0.06 + oscX, -0.02 + oscY, 0.42).applyMatrix4(chestMat);
    }
  }

  /**
   * Closed-form Law-of-Cosines 2-Bone Analytical IK Solver (zero iterations, zero allocations).
   * Bones are Identity-Rest-Frame hanging along -Y.
   * - isLeg = true  -> bendDir is forward (+Z), hinge X_bone = +cross(bendDir, dir)
   * - isLeg = false -> bendDir is backward (-Z), hinge X_bone = +cross(dir, bendDir)
   */
  private solveTwoBoneIK(
    upperBone: THREE.Object3D,
    lowerBone: THREE.Object3D,
    targetWorldPos: THREE.Vector3,
    poleWorldDir: THREE.Vector3,
    L1: number,
    L2: number,
    isLeg: boolean,
    weight: number
  ): void {
    const parent = upperBone.parent;
    if (!parent) return;
    parent.updateWorldMatrix(true, false);
    upperBone.updateWorldMatrix(true, false);

    const rootPos = this._v0.setFromMatrixPosition(upperBone.matrixWorld);
    const toTarget = this._v1.subVectors(targetWorldPos, rootPos);
    const rawDist = toTarget.length();
    const minDist = Math.abs(L1 - L2) + 0.015;
    const maxDist = (L1 + L2) * 0.992;
    const d = clamp(rawDist, minDist, maxDist);

    const dir = this._v2;
    if (rawDist > 1e-5) {
      dir.copy(toTarget).multiplyScalar(1 / rawDist);
    } else {
      dir.set(0, -1, 0);
    }

    // Orthogonalize pole direction against dir
    const bendDir = this._v3.copy(poleWorldDir).addScaledVector(dir, -poleWorldDir.dot(dir));
    if (bendDir.lengthSq() < 1e-6) {
      bendDir.set(0, 0, isLeg ? 1 : -1);
      bendDir.addScaledVector(dir, -bendDir.dot(dir));
      if (bendDir.lengthSq() < 1e-6) bendDir.set(1, 0, 0);
    }
    bendDir.normalize();

    // Law of Cosines for upper-segment flexion angle alpha
    const cosAlpha = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
    const sinAlpha = Math.sqrt(Math.max(0, 1 - cosAlpha * cosAlpha));

    // Mid-joint (knee or elbow) world position & clamped end target
    const midPos = this._v4.copy(rootPos)
      .addScaledVector(dir, L1 * cosAlpha)
      .addScaledVector(bendDir, L1 * sinAlpha);
    const effTarget = this._v5.copy(rootPos).addScaledVector(dir, d);

    // Desired segment directions (bone -Y axes in world space)
    const u1 = this._v6.subVectors(midPos, rootPos).normalize();
    const u2 = this._v7.subVectors(effTarget, midPos).normalize();

    // Twist-free plane hinge axis (X_bone = +X at rest for both legs and arms)
    const xAxis = this._v12;
    if (isLeg) {
      xAxis.crossVectors(bendDir, dir);
    } else {
      xAxis.crossVectors(dir, bendDir);
    }
    if (xAxis.lengthSq() < 1e-6) {
      xAxis.set(1, 0, 0);
    } else {
      xAxis.normalize();
    }

    // Upper bone world quaternion: Y_bone = -u1, X_bone = xAxis, Z_bone = cross(X_bone, Y_bone)
    const yAxis1 = this._v13.copy(u1).negate();
    const zAxis1 = this._v14.crossVectors(xAxis, yAxis1).normalize();
    this._m0.makeBasis(xAxis, yAxis1, zAxis1);
    const upperWorldQ = this._q1.setFromRotationMatrix(this._m0);

    // Lower bone world quaternion: Y_bone = -u2, X_bone = xAxis, Z_bone = cross(X_bone, Y_bone)
    const yAxis2 = this._v13.copy(u2).negate();
    const zAxis2 = this._v14.crossVectors(xAxis, yAxis2).normalize();
    this._m1.makeBasis(xAxis, yAxis2, zAxis2);
    const lowerWorldQ = this._q2.setFromRotationMatrix(this._m1);

    // Compensate tiny +0.02m Z foot rest offset so Shin outputs exact Identity at rest
    if (isLeg && Math.abs(this.shinRestTiltX) > 1e-4) {
      lowerWorldQ.multiply(this._qShinTilt);
    }

    // Convert world quaternions to local bone quaternions
    parent.getWorldQuaternion(this._q3);
    const upperLocalQ = this._q4.copy(this._q3).invert().multiply(upperWorldQ);
    const lowerLocalQ = this._q0.copy(upperWorldQ).invert().multiply(lowerWorldQ);

    if (weight >= 0.999) {
      upperBone.quaternion.copy(upperLocalQ);
      lowerBone.quaternion.copy(lowerLocalQ);
    } else {
      upperBone.quaternion.slerp(upperLocalQ, weight);
      lowerBone.quaternion.slerp(lowerLocalQ, weight);
    }
  }

  private updateSecondarySprings(
    dt: number,
    t: number,
    speed: number,
    localZ: number,
    localX: number,
    phaseWarped: number,
    rollTuck: number
  ): void {
    // Backpack smooth 2*omega vertical jounce & inertial acceleration pitch lag (0 |cos| cusps!)
    const packWave = Math.cos(2 * phaseWarped + 2.10);
    const packTargetY = packWave * (0.008 + 0.009 * this.sprintBlend) * this.strideAmp;
    const packTargetRx = clamp(localZ * 0.018 + this.smoothAccelZ * 0.012, -0.10, 0.18) + this.sprintBlend * 0.06;
    const packY = stepSpring(this.packBounceY, packTargetY, 150, 15, dt);
    const packRx = stepSpring(this.packPitch, packTargetRx, 130, 14, dt);

    if (this.backpack) {
      const restP = this.restPos.get(this.backpack);
      if (restP) {
        this.backpack.position.set(restP.x, restP.y + packY, restP.z);
      }
      this.setEuler(this.backpack, packRx, 0, -this.smoothGaitDir * Math.sin(phaseWarped - 0.55) * 0.032 * this.strideAmp);
    }

    // Storm wind gust + velocity + dv/dt acceleration + turn rate driving 3-panel waterproof trench/poncho tail
    const windGust = Math.sin(t * 2.5 + this.seed * 0.01) * 0.085 + Math.sin(t * 5.9 + this.seed) * 0.032;
    const forwardBillow = clamp(localZ * 0.072 + this.smoothAccelZ * 0.016, -0.12, 0.54) + rollTuck * 0.42;
    const strideKick = (0.5 - 0.5 * Math.cos(2 * phaseWarped)) * 0.12 * this.strideAmp;
    const targetCoatBRx = clamp(0.05 + forwardBillow + strideKick + windGust, -0.14, 0.68);

    // Side panels flare outward on speed, strafe acceleration, and yaw turns:
    // CoatTail_R (-X side) flares outward (-X) via Rz < 0; CoatTail_L (+X side) flares outward (+X) via Rz > 0
    const flareBase = 0.04 + clamp(speed * 0.032, 0, 0.22) + this.crouchBlend * 0.10;
    const turnFlare = clamp(this.smoothYawRate * 0.06, -0.20, 0.20);
    const strafeFlare = clamp(localX * 0.045 + this.smoothAccelX * 0.012, -0.20, 0.20);

    const targetCoatRRz = clamp(-(flareBase + Math.max(0, -turnFlare) + Math.max(0, strafeFlare) + Math.abs(windGust) * 0.6), -0.52, 0.12);
    const targetCoatLRz = clamp(flareBase + Math.max(0, turnFlare) + Math.max(0, -strafeFlare) + Math.abs(windGust) * 0.6, -0.12, 0.52);

    const cBRx = stepSpring(this.coatBRx, targetCoatBRx, 95, 11, dt);
    const cRRz = stepSpring(this.coatRRz, targetCoatRRz, 90, 11, dt);
    const cLRz = stepSpring(this.coatLRz, targetCoatLRz, 90, 11, dt);

    if (this.coatTailB) {
      this.setEuler(this.coatTailB, cBRx, 0, -turnFlare * 0.45 + Math.sin(t * 3.1) * 0.04);
    }
    if (this.coatTailR) {
      this.setEuler(this.coatTailR, cBRx * 0.45, 0, cRRz);
    }
    if (this.coatTailL) {
      this.setEuler(this.coatTailL, cBRx * 0.45, 0, cLRz);
    }
  }

  /**
   * Physical multi-joint death collapse onto local y = 0 (3 hit-driven procedural archetypes).
   * Bodies settle naturally onto the street with secondary bounce and NEVER float or freeze upright.
   */
  private applyDeathCollapse(elapsed: number, dt: number, t: number): void {
    const p = clamp(elapsed / 0.88, 0, 1);
    const sgn = this.deathSide;
    const restPelvisY = this.pelvis ? (this.restPos.get(this.pelvis)?.y ?? 0.95) : 0.95;

    // Ground settle bounce around p = 0.72..0.92
    const bounce = p > 0.68 && p < 0.94
      ? Math.sin(((p - 0.68) / 0.26) * Math.PI) * 0.045 * (1 - (p - 0.68) / 0.26)
      : 0;

    if (this.deathArchetype === 'crumple') {
      // Phase 1 (0..0.34): head snap + violent knee buckle; Phase 2 (0.34..1.0): fold sideways onto asphalt
      const u1 = smoothstep(0, 0.34, p);
      const u2 = smoothstep(0.30, 0.86, p);
      const settle = smoothstep(0.70, 1.0, p);

      const py = lerp(lerp(restPelvisY, 0.46, u1), 0.14, u2) + bounce;
      if (this.pelvis) {
        this.pelvis.position.set(sgn * 0.08 * u2, py, 0.12 * u2);
        this.setEuler(this.pelvis, 1.32 * u2, sgn * 0.22 * u2, sgn * 0.44 * u2);
      }

      this.setEuler(this.spine, 0.36 * u1 + 0.14 * u2, sgn * 0.15 * u2, sgn * 0.18 * u2);
      this.setEuler(this.chest, 0.32 * u1 + 0.10 * u2, sgn * 0.18 * u2, sgn * 0.14 * u2);
      this.setEuler(this.neck, -0.25 * u1 + 0.38 * u2, sgn * 0.25 * u2, 0);
      this.setEuler(this.head, -0.42 * u1 + 0.56 * u2, sgn * 0.40 * settle, sgn * 0.25 * settle);

      // Knees buckle tightly then sprawl asymmetrically
      this.setEuler(this.thighL, -0.82 * u1 + 0.25 * u2, 0.12 * u2, 0.16 * u2);
      this.setEuler(this.shinL, 1.85 * u1 - 0.45 * u2, 0, 0);
      this.setEuler(this.footL, 0.42 * u2, 0, 0);

      this.setEuler(this.thighR, -0.74 * u1 + 0.52 * u2, -0.18 * u2, -0.12 * u2);
      this.setEuler(this.shinR, 1.72 * u1 - 0.92 * u2, 0, 0);
      this.setEuler(this.footR, 0.35 * u2, 0, 0);

      // Arms collapse limp beside crumpled torso
      this.setEuler(this.upperArmL, -0.55 * u1 - 0.65 * u2, 0.2 * u2, 0.48 * u2);
      this.setEuler(this.forearmL, -0.95 * u1 + 0.35 * u2, 0, 0);
      this.setEuler(this.upperArmR, -0.70 * u1 - 0.52 * u2, -0.25 * u2, -0.52 * u2);
      this.setEuler(this.forearmR, -0.80 * u1 + 0.30 * u2, 0, 0);
    } else if (this.deathArchetype === 'knockback') {
      // Heavy chest blow: torso thrown backward, lands flat on back with splayed limbs
      const u1 = smoothstep(0, 0.30, p);
      const u2 = smoothstep(0.26, 0.84, p);
      const settle = smoothstep(0.72, 1.0, p);

      const py = lerp(lerp(restPelvisY, 0.72, u1), 0.13, u2) + bounce;
      if (this.pelvis) {
        this.pelvis.position.set(sgn * 0.06 * u2, py, -0.34 * u2);
        this.setEuler(this.pelvis, -0.45 * u1 - 1.08 * u2, sgn * 0.18 * u2, sgn * 0.10 * u2);
      }

      this.setEuler(this.spine, -0.24 * u1 + 0.18 * settle, sgn * 0.08 * u2, 0);
      this.setEuler(this.chest, -0.28 * u1 + 0.22 * settle, sgn * 0.10 * u2, 0);
      this.setEuler(this.neck, -0.22 * u1 + 0.18 * settle, sgn * 0.25 * settle, 0);
      this.setEuler(this.head, -0.25 * u1 + 0.28 * settle, sgn * 0.48 * settle, sgn * 0.22 * settle);

      // Legs sprawl relaxed with slight knee bend
      this.setEuler(this.thighL, -0.32 * u1 + 0.10 * u2, 0.16 * u2, 0.22 * u2);
      this.setEuler(this.shinL, 0.58 * u1 - 0.18 * u2, 0, 0);
      this.setEuler(this.footL, 0.35 * u2, 0, 0);

      this.setEuler(this.thighR, -0.18 * u1 - 0.08 * u2, -0.20 * u2, -0.18 * u2);
      this.setEuler(this.shinR, 0.36 * u1 + 0.34 * u2, 0, 0);
      this.setEuler(this.footR, 0.30 * u2, 0, 0);

      // Arms flung wide onto wet asphalt
      this.setEuler(this.upperArmL, -0.35 * u1 + 0.20 * u2, 0.15 * u2, 1.05 * u2);
      this.setEuler(this.forearmL, -0.55 * u1 + 0.25 * settle, 0, 0);
      this.setEuler(this.upperArmR, -0.45 * u1 + 0.15 * u2, -0.15 * u2, -0.92 * u2);
      this.setEuler(this.forearmR, -0.60 * u1 + 0.22 * settle, 0, 0);
    } else {
      // Faceplant: forward lurch onto shoulder/chest
      const u1 = smoothstep(0, 0.32, p);
      const u2 = smoothstep(0.28, 0.85, p);
      const settle = smoothstep(0.72, 1.0, p);

      const py = lerp(lerp(restPelvisY, 0.66, u1), 0.13, u2) + bounce;
      if (this.pelvis) {
        this.pelvis.position.set(sgn * 0.05 * u2, py, 0.36 * u2);
        this.setEuler(this.pelvis, 0.52 * u1 + 1.02 * u2, sgn * 0.12 * u2, sgn * 0.26 * u2);
      }

      this.setEuler(this.spine, 0.22 * u1 - 0.16 * settle, -sgn * 0.08 * u2, 0);
      this.setEuler(this.chest, 0.24 * u1 - 0.18 * settle, -sgn * 0.12 * u2, 0);
      this.setEuler(this.neck, -0.10 * u2, -sgn * 0.32 * settle, 0);
      this.setEuler(this.head, -0.16 * u2, -sgn * 0.62 * settle, -sgn * 0.18 * settle);

      this.setEuler(this.thighL, -0.42 * u1 + 0.34 * u2, 0.12 * u2, 0.14 * u2);
      this.setEuler(this.shinL, 0.85 * u1 - 0.45 * u2, 0, 0);
      this.setEuler(this.footL, 0.48 * u2, 0, 0);

      this.setEuler(this.thighR, 0.20 * u1 - 0.12 * u2, -0.14 * u2, -0.18 * u2);
      this.setEuler(this.shinR, 0.28 * u1 + 0.12 * u2, 0, 0);
      this.setEuler(this.footR, 0.42 * u2, 0, 0);

      // Left arm reaches forward catching ground then collapses; right arm sprawls out with weapon
      this.setEuler(this.upperArmL, -1.65 * u1 - 0.55 * u2, 0.18 * u2, 0.42 * u2);
      this.setEuler(this.forearmL, -0.45 * u1 - 0.35 * u2, 0, 0);
      this.setEuler(this.upperArmR, -1.15 * u1 - 0.45 * u2, -0.22 * u2, -0.68 * u2);
      this.setEuler(this.forearmR, -0.65 * u1 + 0.20 * u2, 0, 0);
    }

    // Damp coat tails gently to rest on the ground
    const coatSettle = stepSpring(this.coatBRx, 0.18 + Math.sin(t * 2.1) * 0.025, 55, 11, dt);
    if (this.coatTailB) this.setEuler(this.coatTailB, coatSettle, 0, 0);
    if (this.coatTailR) this.setEuler(this.coatTailR, 0.12, 0, -0.16);
    if (this.coatTailL) this.setEuler(this.coatTailL, 0.12, 0, 0.16);

    // Dim railgun coils when operator dies
    if (this.railCoilMat) {
      this.railCoilMat.emissiveIntensity = Math.max(0.2, this.railCoilMat.emissiveIntensity - dt * 4);
    }
  }

  /**
   * Releases all internally allocated geometries/materials, detaches active weapon,
   * disposes every SkinnedMesh skeleton (freeing GPU boneTexture DataTextures!),
   * and cleans up any cloned per-character materials/textures.
   */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    this.detachWeapon();

    if (this.propBandage && this.propBandage.parent) {
      this.propBandage.parent.remove(this.propBandage);
    }
    if (this.propInjector && this.propInjector.parent) {
      this.propInjector.parent.remove(this.propInjector);
    }
    if (this.propPlate && this.propPlate.parent) {
      this.propPlate.parent.remove(this.propPlate);
    }
    this.propBandage = null;
    this.propInjector = null;
    this.propPlate = null;

    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;

    // Free every SkinnedMesh skeleton's GPU boneTexture DataTexture (Gate 7 / P1-1 leak fix!)
    // and dispose any per-instance cloned materials/textures while keeping shared AssetLoader assets intact.
    const disposedSkeletons = new Set<THREE.Skeleton>();
    const disposedMats = new Set<THREE.Material>();
    const disposedTex = new Set<THREE.Texture>();

    const disposeOwnedMat = (mat: THREE.Material | null | undefined) => {
      if (!mat || disposedMats.has(mat)) return;
      if (!mat.userData?.__ownedClone) return;
      disposedMats.add(mat);
      const std = mat as THREE.MeshStandardMaterial;
      const texSlots: (THREE.Texture | null | undefined)[] = [
        std.map,
        std.normalMap,
        std.roughnessMap,
        std.metalnessMap,
        std.emissiveMap,
        std.alphaMap,
        std.aoMap,
      ];
      for (const tex of texSlots) {
        if (tex && tex.userData?.__ownedClone && !disposedTex.has(tex)) {
          disposedTex.add(tex);
          tex.dispose();
        }
      }
      mat.dispose();
    };

    this.characterRoot.traverse((obj) => {
      const skinned = obj as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh && skinned.skeleton && !disposedSkeletons.has(skinned.skeleton)) {
        disposedSkeletons.add(skinned.skeleton);
        skinned.skeleton.dispose();
      }
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.material) {
        if (Array.isArray(mesh.material)) {
          for (const m of mesh.material) disposeOwnedMat(m);
        } else {
          disposeOwnedMat(mesh.material);
        }
      }
    });

    this.restPos.clear();
  }
}
