import * as THREE from 'three';
import { assetLoader, ModelKey } from '../core/AssetLoader';
import { InputState, inputManager } from '../core/InputManager';
import { saveManager } from '../core/SaveManager';
import { ARMOR_TIERS, CONSUMABLES, WEAPONS } from '../data/weapons';
import { LOOT_ITEMS } from '../data/items';
import {
  ConsumableId,
  ItemStack,
  PlayerActionKind,
  PlayerActionState,
  WeaponDef,
  WeaponId,
} from '../types/game';
import { WorldCollider } from '../rendering/MapBuilder';
import {
  hasLineOfSight,
  isUnderRoof,
  raycastWorld,
  resolveCylinderCollisions,
} from '../gameplay/PhysicsHelper';
import { HumanoidAnimRig } from './HumanoidAnimRig';

export interface WeaponSlotState {
  id: WeaponId;
  mag: number;
  reserve: number;
}

export interface AimAssistCandidate {
  id: string;
  pos: THREE.Vector3; // chest/center or weakpoint world pos
  headPos?: THREE.Vector3;
  radius: number;
}

export interface ActiveChannelAction {
  kind: PlayerActionKind;
  label: string;
  elapsed: number;
  duration: number;
  anchorPos?: THREE.Vector3;
  maxAnchorDist?: number;
  onComplete: () => void;
  onCancel?: () => void;
}

export interface DamageResult {
  hpDmg: number;
  armorDmg: number;
  armorBroken: boolean;
  killed: boolean;
  adrenalineTriggered: boolean;
}

const WEAPON_MODEL_KEYS: Record<WeaponDef['modelType'], ModelKey> = {
  pistol: 'weapon_pistol',
  carbine: 'weapon_carbine',
  shotgun: 'weapon_shotgun',
  dmr: 'weapon_dmr',
  rail: 'weapon_rail',
};

const PITCH_MIN = -0.78; // -45 deg downward
const PITCH_MAX = 1.24; // +71 deg upward sky-aim for 34m Harvesters (P0-5 fix)
const ROLL_DURATION = 0.46;
const KIA_SEQUENCE_DURATION = 1.6;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class PlayerController {
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  pitch = 0.04;
  private prevYaw = 0;

  // Survival vitals
  hp = 100;
  maxHp = 100;
  armor = 0;
  maxArmor = 0;
  armorTier: 0 | 1 | 2 | 3 = 0;
  armorReduction = 0;
  bleeding: 0 | 1 | 2 = 0;
  legTrauma = false;
  stamina = 100;
  readonly maxStamina = 100;
  staminaExhausted = false;
  adrenalineTimer = 0;
  wellFedTimer = 0;
  private nearDeathAdrenalineCd = 0;
  suppression = 0;
  underRoof = false;
  inCover = false;

  alive = true;
  deathReason = '';
  deathTimer = 0;
  deathSequenceComplete = false;
  private deathHitLocalX = 0;
  private deathHitLocalZ = 1;
  private deathWasHeadshot = false;

  // Movement & stance state
  isCrouching = false;
  isSprinting = false;
  sprintLocked = false;
  isAds = false;
  private wasAds = false;
  isMoving = false;
  noiseLevel = 8; // 0..100 acoustic signature
  lastLoudShotAge = 99;
  lastDamageTakenAge = 99;
  private isTutorialMode = false;
  private tutorialSafetyAmmoGranted = false;
  private onTutorialAmmoSafetyNet?: () => void;
  rollTimer = 0;
  private rollDir = new THREE.Vector3();
  private velX = 0;
  private velZ = 0;

  // Weapon handling, bloom, recoil & XR-9 charge
  private fireCooldown = 0;
  reloadTimer = 0;
  reloadDuration = 1.5;
  isDryReload = false;
  reloadingWeapon: WeaponSlotState | null = null;
  bloomRad = 0;
  chargeTimer = 0;
  private chargeSoundPlayed = false;
  private dryClickCooldown = 0;
  private bleedTickTimer = 0;

  // Camera recoil, shake, FOV & ADS snap assist
  private shakeTrauma = 0;
  private camRecoilPitch = 0;
  private camRecoilYaw = 0;
  private adaptiveFov = 62;
  private camCurrentPos = new THREE.Vector3();
  private camInitialized = false;
  private cameraPhase = 0;
  private adsSnapTimer = 0;
  private adsSnapYawDelta = 0;
  private adsSnapPitchDelta = 0;
  private aimFrictionActive = false;

  // Channeled actions
  private activeAction: ActiveChannelAction | null = null;

  // Equipment & Loot
  slots: WeaponSlotState[] = [];
  activeSlotIndex: 0 | 1 = 0;
  consumables: Record<ConsumableId, number>;
  backpack: ItemStack[] = [];
  lockbox: (ItemStack | null)[] = [];

  // Visual 24-bone rig & real GLB weapons
  private model: THREE.Group;
  readonly rig: HumanoidAnimRig;
  private weaponMeshes = new Map<WeaponId, THREE.Group>();
  private save: typeof saveManager;

  // Scratch vectors to minimize GC churn
  private readonly _vForward = new THREE.Vector3();
  private readonly _vRight = new THREE.Vector3();
  private readonly _vMove = new THREE.Vector3();
  private readonly _vMuzzle = new THREE.Vector3();
  private readonly _vEye = new THREE.Vector3();
  private readonly _vLookTarget = new THREE.Vector3();
  private readonly _vCamBack = new THREE.Vector3();
  private readonly _vDesiredCam = new THREE.Vector3();
  private readonly _vForwardPt = new THREE.Vector3();
  private readonly _vAimProj = new THREE.Vector3();

  constructor(
    spawnPos: THREE.Vector3,
    getHeightAt?: (x: number, z: number) => number,
    save: typeof saveManager = saveManager
  ) {
    this.save = save;
    this.pos.copy(spawnPos);
    if (getHeightAt) {
      this.pos.y = getHeightAt(this.pos.x, this.pos.z);
    }

    const s = this.save.get();

    this.maxHp = 100 + s.upgrades.medbay * 15;
    this.hp = this.maxHp;

    const tierIdx = clamp(Math.floor(s.loadout.armorTier), 0, 3) as 0 | 1 | 2 | 3;
    const armorDef = ARMOR_TIERS[tierIdx] ?? ARMOR_TIERS[0];
    this.armorTier = tierIdx;
    this.maxArmor = armorDef.maxArmor;
    this.armor = this.maxArmor;
    this.armorReduction = armorDef.reduction;

    // Armory Lv1 +15%, Lv2 +30%, Lv3 +45% (matches BUNKER_UPGRADES in items.ts)
    const ammoBonus = 1 + s.upgrades.armory * 0.15;

    if (s.loadout.primary) {
      const pDef = WEAPONS[s.loadout.primary];
      this.slots.push({
        id: pDef.id,
        mag: pDef.magSize,
        reserve: Math.round(pDef.reserveStart * ammoBonus),
      });
    }
    const sDef = WEAPONS[s.loadout.sidearm];
    this.slots.push({
      id: sDef.id,
      mag: sDef.magSize,
      reserve: Math.round(sDef.reserveStart * ammoBonus),
    });

    this.consumables = {
      bandage: s.loadout.consumables.bandage ?? 0,
      med_injector: s.loadout.consumables.med_injector ?? 0,
      decoy_flare: s.loadout.consumables.decoy_flare ?? 0,
      emp_charge: s.loadout.consumables.emp_charge ?? 0,
    };
    this.lockbox = s.loadout.lockbox.map((x) => (x ? { ...x } : null));
    this.backpack = [];

    // Instantiate 24-bone articulated survivor GLB + procedural IK rig
    this.model = assetLoader.cloneModel('survivor_character');
    this.root.add(this.model);
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI;

    this.rig = new HumanoidAnimRig(this.model, 'survivor');
    this.rig.setArmorTier(this.armorTier);

    // Clone real GLB weapons for each loadout slot
    for (const slot of this.slots) {
      this.ensureWeaponMesh(slot.id);
    }
    this.syncWeaponVisual();
  }

  private ensureWeaponMesh(weaponId: WeaponId): THREE.Group {
    const existing = this.weaponMeshes.get(weaponId);
    if (existing) return existing;
    const def = WEAPONS[weaponId];
    const key = WEAPON_MODEL_KEYS[def.modelType] ?? 'weapon_carbine';
    const mesh = assetLoader.cloneModel(key);
    this.weaponMeshes.set(weaponId, mesh);
    return mesh;
  }

  private syncWeaponVisual(): void {
    const slot = this.getActiveSlot();
    const mesh = this.ensureWeaponMesh(slot.id);
    this.rig.attachWeapon(mesh, slot.id);
  }

  getActiveSlot(): WeaponSlotState {
    return this.slots[this.activeSlotIndex] ?? this.slots[0];
  }

  getSecondarySlot(): WeaponSlotState | null {
    if (this.slots.length <= 1) return null;
    return this.slots[this.activeSlotIndex === 0 ? 1 : 0] ?? null;
  }

  getActiveWeapon(): WeaponDef {
    return WEAPONS[this.getActiveSlot().id];
  }

  getActionState(): PlayerActionState {
    if (!this.activeAction) return null;
    return {
      kind: this.activeAction.kind,
      label: this.activeAction.label,
      progress: clamp(this.activeAction.elapsed / Math.max(0.05, this.activeAction.duration), 0, 1),
      duration: this.activeAction.duration,
    };
  }

  isChanneling(): boolean {
    return this.activeAction !== null;
  }

  startAction(action: Omit<ActiveChannelAction, 'elapsed'>): boolean {
    if (!this.alive || this.rollTimer > 0) return false;
    this.cancelAction();
    this.cancelReload();
    this.chargeTimer = 0;
    this.chargeSoundPlayed = false;
    this.activeAction = { ...action, elapsed: 0 };
    return true;
  }

  cancelAction(): void {
    if (!this.activeAction) return;
    const cb = this.activeAction.onCancel;
    this.activeAction = null;
    cb?.();
  }

  getReloadProgress(): number {
    if (this.reloadTimer <= 0 || !this.reloadingWeapon) return 0;
    return clamp(1 - this.reloadTimer / Math.max(0.05, this.reloadDuration), 0, 1);
  }

  getChargeProgress(): number {
    const def = this.getActiveWeapon();
    if (def.chargeTime <= 0) return 0;
    return clamp(this.chargeTimer / def.chargeTime, 0, 1);
  }

  getCurrentSpreadRad(): number {
    const def = this.getActiveWeapon();
    let base = this.isAds ? def.adsSpread : def.spread;
    if (this.isCrouching) base *= 0.65;
    const moveSpeed = Math.hypot(this.velX, this.velZ);
    if (moveSpeed > 4.5) base *= 1.38;
    else if (moveSpeed > 0.6) base *= 1.12;
    else base *= 0.88;
    if (this.suppression > 0.05) base *= 1 + this.suppression * 0.25;
    return clamp(base + this.bloomRad, 0.0008, 0.22);
  }

  getSpreadDeg(): number {
    return (this.getCurrentSpreadRad() * 180) / Math.PI;
  }

  isAimFrictionEngaged(): boolean {
    return this.aimFrictionActive;
  }

  getEyeHeight(): number {
    if (this.isCrouching) {
      // Crouch-ADS cover peek lifts sightline cleanly over 1.25m low cover
      return this.isAds ? 1.32 : 0.94;
    }
    return 1.56;
  }

  getEyePosition(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    return target.set(this.pos.x, this.pos.y + this.getEyeHeight(), this.pos.z);
  }

  /**
   * Queries exact GLB Muzzle_Point socket from HumanoidAnimRig, applies crouch-ADS
   * low-cover clearance lift (fixes P0-6), and guarantees muzzle is never embedded inside a wall.
   */
  getMuzzlePosition(colliders?: WorldCollider[], out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    this.root.updateMatrixWorld(true);
    this.rig.getMuzzleWorldPos(target);

    // Crouch-ADS peek lift: guarantees bullets clear 1.25m concrete barricades / car hoods (P0-6!)
    if (this.isCrouching && this.isAds) {
      const minPeekY = this.pos.y + 1.38;
      if (target.y < minPeekY) target.y = minPeekY;
    }

    // Prevent 0m dead shots when hugging a solid wall/cover AABB (P0-6!)
    if (colliders && colliders.length > 0) {
      this.getEyePosition(this._vEye);
      const toMuzzle = this._vMuzzle.subVectors(target, this._vEye);
      const dist = toMuzzle.length();
      if (dist > 0.05) {
        toMuzzle.multiplyScalar(1 / dist);
        const block = raycastWorld(this._vEye, toMuzzle, dist + 0.06, colliders);
        if (block && block.distance < dist) {
          target.copy(this._vEye).addScaledVector(toMuzzle, Math.max(0.08, block.distance - 0.08));
        }
      }
    }

    return target;
  }

  getEjectPosition(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    this.root.updateMatrixWorld(true);
    return this.rig.getEjectWorldPos(target);
  }

  getThrowHandPosition(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    this.root.updateMatrixWorld(true);
    return this.rig.getHandLWorldPos(target);
  }

  getBackpackWeight(): number {
    let w = 0;
    for (const s of this.backpack) {
      const def = LOOT_ITEMS[s.itemId];
      if (def) w += def.weight * s.qty;
    }
    for (const [k, qty] of Object.entries(this.consumables)) {
      const def = CONSUMABLES[k as ConsumableId];
      if (def) w += def.weight * qty;
    }
    return Math.round(w * 10) / 10;
  }

  getMaxWeightKg(): number {
    return this.save.getMaxBackpackWeight();
  }

  getEncumbranceTier(): 'light' | 'loaded' | 'overburdened' {
    const w = this.getBackpackWeight();
    const maxW = this.getMaxWeightKg();
    if (w > maxW) return 'overburdened';
    if (w >= maxW * 0.7) return 'loaded';
    return 'light';
  }

  getBagItemCount(itemId: string): number {
    let total = 0;
    for (const s of this.backpack) {
      if (s.itemId === itemId) total += s.qty;
    }
    return total;
  }

  hasItemAnywhere(itemId: string): boolean {
    if (this.getBagItemCount(itemId) > 0) return true;
    for (const s of this.lockbox) {
      if (s && s.itemId === itemId && s.qty > 0) return true;
    }
    return false;
  }

  consumeItemAnywhere(itemId: string): boolean {
    const bagIdx = this.backpack.findIndex((s) => s.itemId === itemId && s.qty > 0);
    if (bagIdx >= 0) {
      this.backpack[bagIdx].qty -= 1;
      if (this.backpack[bagIdx].qty <= 0) this.backpack.splice(bagIdx, 1);
      return true;
    }
    const lbIdx = this.lockbox.findIndex((s) => s !== null && s.itemId === itemId && s.qty > 0);
    if (lbIdx >= 0 && this.lockbox[lbIdx]) {
      this.lockbox[lbIdx]!.qty -= 1;
      if (this.lockbox[lbIdx]!.qty <= 0) this.lockbox[lbIdx] = null;
      return true;
    }
    return false;
  }

  consumeBagItem(itemId: string): boolean {
    const idx = this.backpack.findIndex((s) => s.itemId === itemId && s.qty > 0);
    if (idx < 0) return false;
    this.backpack[idx].qty -= 1;
    if (this.backpack[idx].qty <= 0) this.backpack.splice(idx, 1);
    return true;
  }

  /**
   * Allows greedy hauls up to 130% maxWeight (entering 'overburdened' tier) before hard cap;
   * quest items always bypass weight limit.
   */
  addLootToBackpack(itemId: string, qty: number): boolean {
    const def = LOOT_ITEMS[itemId];
    if (!def || qty <= 0) return false;
    const hardCap = this.getMaxWeightKg() * 1.3;
    if (this.getBackpackWeight() + def.weight * qty > hardCap && !def.isQuest) {
      return false;
    }
    const ex = this.backpack.find((x) => x.itemId === itemId);
    if (ex) ex.qty += qty;
    else this.backpack.push({ itemId, qty });
    return true;
  }

  addItemToLockbox(itemId: string, qty = 1): boolean {
    const def = LOOT_ITEMS[itemId];
    if (!def || qty <= 0) return false;
    const freeSlot = this.lockbox.findIndex((x) => x === null);
    if (freeSlot < 0) return false;
    this.lockbox[freeSlot] = { itemId, qty };
    return true;
  }

  secureItemInLockbox(backpackIdx: number): boolean {
    const stack = this.backpack[backpackIdx];
    if (!stack) return false;
    const freeSlot = this.lockbox.findIndex((x) => x === null);
    if (freeSlot < 0) return false;
    this.lockbox[freeSlot] = { itemId: stack.itemId, qty: 1 };
    stack.qty -= 1;
    if (stack.qty <= 0) this.backpack.splice(backpackIdx, 1);
    return true;
  }

  swapWeapon(): boolean {
    if (this.slots.length <= 1 || !this.alive) return false;
    return this.selectWeaponSlot(this.activeSlotIndex === 0 ? 1 : 0);
  }

  selectWeaponSlot(slotIdx: 0 | 1): boolean {
    if (!this.alive || slotIdx < 0 || slotIdx >= this.slots.length) return false;
    if (slotIdx === this.activeSlotIndex) return false;
    this.cancelReload();
    this.cancelAction();
    this.chargeTimer = 0;
    this.chargeSoundPlayed = false;
    this.activeSlotIndex = slotIdx;
    this.syncWeaponVisual();
    return true;
  }

  setTutorialMode(isTutorial: boolean, onSafetyAmmoNet?: () => void): void {
    this.isTutorialMode = isTutorial;
    this.onTutorialAmmoSafetyNet = onSafetyAmmoNet;
  }

  startReload(): boolean {
    if (!this.alive || this.rollTimer > 0) return false;
    const slot = this.getActiveSlot();
    const def = WEAPONS[slot.id];
    const maxCap = slot.mag > 0 ? def.magSize + 1 : def.magSize;
    if (this.reloadTimer > 0 || slot.mag >= maxCap) return false;

    // One-time Prologue tutorial safety net ONLY if completely out of ammo across ALL weapon slots!
    if (slot.mag <= 0 && slot.reserve <= 0 && this.isTutorialMode && !this.tutorialSafetyAmmoGranted) {
      const other = this.getSecondarySlot();
      const otherSlotTotal = other ? other.mag + other.reserve : 0;
      if (otherSlotTotal <= 0) {
        this.tutorialSafetyAmmoGranted = true;
        slot.reserve += 15;
        this.onTutorialAmmoSafetyNet?.();
      }
    }

    if (slot.reserve <= 0) return false;

    this.cancelAction();
    this.chargeTimer = 0;
    this.chargeSoundPlayed = false;

    const armoryLvl = this.save.get().upgrades.armory;
    const armorySpeedMult = armoryLvl >= 3 ? 0.75 : armoryLvl === 2 ? 0.8 : armoryLvl === 1 ? 0.9 : 1.0;
    this.isDryReload = slot.mag === 0;
    // Tactical reload with round in chamber is 20% faster (#7)
    const tacMult = this.isDryReload ? 1.0 : 0.8;
    this.reloadDuration = def.reloadTime * armorySpeedMult * tacMult;
    this.reloadTimer = this.reloadDuration;
    this.reloadingWeapon = slot;
    this.noiseLevel = Math.max(this.noiseLevel, 18);
    return true;
  }

  cancelReload(): void {
    this.reloadTimer = 0;
    this.reloadingWeapon = null;
    this.isDryReload = false;
  }

  /** Apply instant restoration effects once a survival channel completes. */
  applyBandageEffect(): { healed: number; stoppedBleed: boolean } {
    const oldHp = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + 25);
    const stoppedBleed = this.bleeding > 0;
    this.bleeding = 0;
    return { healed: Math.round(this.hp - oldHp), stoppedBleed };
  }

  applyMedInjectorEffect(): { healed: number; stoppedBleed: boolean; curedTrauma: boolean } {
    const oldHp = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + 65);
    const stoppedBleed = this.bleeding > 0;
    const curedTrauma = this.legTrauma;
    this.bleeding = 0;
    this.legTrauma = false;
    this.adrenalineTimer = Math.max(this.adrenalineTimer, 10.0);
    this.stamina = Math.min(this.maxStamina, this.stamina + 35);
    this.staminaExhausted = false;
    return { healed: Math.round(this.hp - oldHp), stoppedBleed, curedTrauma };
  }

  applySutureKitEffect(): { healed: number; stoppedBleed: boolean; curedTrauma: boolean } {
    const oldHp = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + 80);
    const stoppedBleed = this.bleeding > 0;
    const curedTrauma = this.legTrauma;
    this.bleeding = 0;
    this.legTrauma = false;
    return { healed: Math.round(this.hp - oldHp), stoppedBleed, curedTrauma };
  }

  applyArmorPlateEffect(): { restored: number; salvagedTier1: boolean } {
    if (this.maxArmor <= 0) {
      // Equip salvaged Tier-1 armor rig if naked (#7)
      const t1 = ARMOR_TIERS[1];
      this.armorTier = 1;
      this.maxArmor = t1.maxArmor;
      this.armor = t1.maxArmor;
      this.armorReduction = t1.reduction;
      this.rig.setArmorTier(1);
      return { restored: t1.maxArmor, salvagedTier1: true };
    }
    const oldArmor = this.armor;
    const gain = Math.round(this.maxArmor * 0.5);
    this.armor = Math.min(this.maxArmor, this.armor + gain);
    return { restored: Math.round(this.armor - oldArmor), salvagedTier1: false };
  }

  applyAmmoTinEffect(): { weaponName: string; roundsAdded: number } {
    const primarySlot = this.slots.find((s) => WEAPONS[s.id].slot === 'primary') ?? this.getActiveSlot();
    const def = WEAPONS[primarySlot.id];
    const mult = def.slot === 'primary' ? 1.5 : 2.0;
    const added = Math.max(def.magSize, Math.round(def.magSize * mult));
    primarySlot.reserve += added;
    return { weaponName: def.name, roundsAdded: added };
  }

  applyRationEffect(): { healed: number; staminaRestored: number; wellFedSec: number } {
    const oldHp = this.hp;
    const oldStamina = this.stamina;
    this.hp = Math.min(this.maxHp, this.hp + 20);
    this.stamina = Math.min(this.maxStamina, this.stamina + 60);
    this.staminaExhausted = false;
    this.wellFedTimer = 25.0;
    return {
      healed: Math.round(this.hp - oldHp),
      staminaRestored: Math.round(this.stamina - oldStamina),
      wellFedSec: 25,
    };
  }

  addShake(amount: number): void {
    this.shakeTrauma = clamp(this.shakeTrauma + amount, 0, 1.0);
  }

  addSuppression(amount: number): void {
    if (!this.alive) return;
    this.suppression = clamp(this.suppression + amount, 0, 1.0);
  }

  /**
   * Computes world-to-local hit direction and applies exact partial-armor mitigation (P1-8 fix!),
   * two-tier bleed, leg trauma, near-death Adrenaline Surge, hit-flinch, and 1.6s KIA collapse.
   */
  applyDamage(
    rawDamage: number,
    armorPen: number,
    causeBleedChance: number,
    sourceLabel: string,
    attackerPos?: THREE.Vector3,
    isHeavyTrauma = false
  ): DamageResult {
    if (!this.alive || this.rollTimer > 0.16) {
      return { hpDmg: 0, armorDmg: 0, armorBroken: false, killed: false, adrenalineTriggered: false };
    }

    let dmg = rawDamage;
    let armorDmg = 0;
    let armorBroken = false;

    // P1-8 exact partial-armor math: tiny remaining armor only blocks proportional damage!
    if (this.armor > 0.01 && this.armorReduction > 0) {
      const maxAbsorbable = rawDamage * this.armorReduction * (1 - clamp(armorPen, 0, 1));
      const requiredArmor = maxAbsorbable * 1.15;
      const actualArmorLoss = Math.min(this.armor, requiredArmor);
      const actualAbsorbed = actualArmorLoss / 1.15;
      this.armor = Math.max(0, this.armor - actualArmorLoss);
      armorDmg = actualArmorLoss;
      dmg = Math.max(0, rawDamage - actualAbsorbed);
      if (this.armor <= 0.01) {
        this.armor = 0;
        armorBroken = true;
      }
    }

    this.hp = Math.max(0, this.hp - dmg);
    if (dmg > 0.05 || armorDmg > 0.05) {
      this.lastDamageTakenAge = 0;
    }
    this.addShake(Math.min(0.62, dmg / 42));
    this.addSuppression(Math.min(0.45, dmg / 55));

    // Local hit direction for directional flinch & physical death collapse
    let localX = 0;
    let localZ = 1;
    if (attackerPos) {
      const dx = attackerPos.x - this.pos.x;
      const dz = attackerPos.z - this.pos.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        const nx = dx / len;
        const nz = dz / len;
        const fwdX = -Math.sin(this.yaw);
        const fwdZ = -Math.cos(this.yaw);
        const leftX = -Math.cos(this.yaw);
        const leftZ = Math.sin(this.yaw);
        localZ = nx * fwdX + nz * fwdZ;
        localX = nx * leftX + nz * leftZ;
      }
    }
    this.rig.triggerHitFlinch(localX, localZ, clamp(dmg / 22, 0.35, 1.8));

    // Light vs Heavy Arterial Bleed
    if (Math.random() < causeBleedChance) {
      if (isHeavyTrauma || rawDamage >= 26) {
        this.bleeding = 2;
      } else if (this.bleeding < 2) {
        this.bleeding = (this.bleeding + 1) as 1 | 2;
      }
    }

    // Leg Trauma / Fracture chance on heavy blows / explosions / beam splash
    if (!this.legTrauma && (isHeavyTrauma || rawDamage >= 24) && Math.random() < 0.32) {
      this.legTrauma = true;
    }

    // Near-death Adrenaline Surge (hp <= 20, once per 45s)
    let adrenalineTriggered = false;
    if (this.hp > 0 && this.hp <= 20 && this.nearDeathAdrenalineCd <= 0) {
      this.adrenalineTimer = Math.max(this.adrenalineTimer, 5.0);
      this.nearDeathAdrenalineCd = 45.0;
      this.stamina = Math.min(this.maxStamina, this.stamina + 28);
      this.staminaExhausted = false;
      this.suppression = Math.max(this.suppression, 0.55);
      adrenalineTriggered = true;
    }

    let killed = false;
    if (this.hp <= 0) {
      this.triggerDeath(sourceLabel, localX, localZ, false);
      killed = true;
    }

    return { hpDmg: dmg, armorDmg, armorBroken, killed, adrenalineTriggered };
  }

  private triggerDeath(reason: string, localX = 0, localZ = 1, wasHeadshot = false): void {
    if (!this.alive) return;
    this.alive = false;
    this.hp = 0;
    this.deathReason = reason;
    this.deathTimer = 0;
    this.deathSequenceComplete = false;
    this.deathHitLocalX = localX;
    this.deathHitLocalZ = localZ;
    this.deathWasHeadshot = wasHeadshot;
    this.cancelAction();
    this.cancelReload();
    this.chargeTimer = 0;
    this.rig.triggerDeath(localX, localZ, wasHeadshot);
  }

  /**
   * Handles trigger state including XR-9 0.22s capacitor pre-charge, dry-fire click,
   * camera recoil kick, dynamic bloom, and HumanoidAnimRig fire recoil impulse.
   */
  handleTrigger(
    fireHeld: boolean,
    dt: number,
    onChargeStart?: () => void,
    onDryClick?: () => void
  ): { fired: boolean; def: WeaponDef; noiseRadius: number } | null {
    if (!this.alive || this.rollTimer > 0) {
      this.chargeTimer = 0;
      this.chargeSoundPlayed = false;
      return null;
    }

    const slot = this.getActiveSlot();
    const def = WEAPONS[slot.id];

    if (!fireHeld) {
      this.chargeTimer = Math.max(0, this.chargeTimer - dt * 2.5);
      if (this.chargeTimer <= 0.01) this.chargeSoundPlayed = false;
      return null;
    }

    // Firing cancels channeled med/search actions cleanly (#7)
    if (this.activeAction) {
      this.cancelAction();
    }

    if (this.reloadTimer > 0 || this.fireCooldown > 0) return null;

    if (slot.mag <= 0) {
      this.startReload();
      if (this.dryClickCooldown <= 0) {
        this.dryClickCooldown = 0.45;
        this.noiseLevel = Math.max(this.noiseLevel, 16);
        onDryClick?.();
      }
      return null;
    }

    // XR-9 Rail Lance 0.22s capacitor pre-charge
    if (def.chargeTime > 0) {
      if (!this.chargeSoundPlayed && this.chargeTimer <= 0.01) {
        this.chargeSoundPlayed = true;
        onChargeStart?.();
      }
      this.chargeTimer += dt;
      if (this.chargeTimer < def.chargeTime) {
        return null;
      }
      this.chargeTimer = 0;
      this.chargeSoundPlayed = false;
    }

    slot.mag -= 1;
    this.fireCooldown = 1 / def.fireRate;

    // Camera recoil kick + dynamic bloom (reduced in crouch & ADS)
    const stanceRecoilMult = (this.isCrouching ? 0.65 : 1.0) * (this.isAds ? 0.8 : 1.0);
    this.camRecoilPitch = clamp(this.camRecoilPitch + def.recoilPitch * stanceRecoilMult, 0, 0.28);
    this.camRecoilYaw = clamp(
      this.camRecoilYaw + (Math.random() * 2 - 1) * def.recoilYaw * stanceRecoilMult,
      -0.12,
      0.12
    );
    this.bloomRad = clamp(this.bloomRad + def.bloomPerShot * (this.isCrouching ? 0.72 : 1.0), 0, 0.14);

    // Physical upper-body / weapon recoil spring + shotgun pump on HumanoidAnimRig
    this.rig.triggerFireRecoil(
      def.id === 'xr9' ? 0.18 : def.id === 'viper12' ? 0.15 : def.id === 'm24' ? 0.12 : 0.06,
      def.recoilPitch * 4.2,
      def.id === 'viper12'
    );

    this.addShake(def.id === 'xr9' ? 0.34 : def.id === 'viper12' ? 0.24 : def.id === 'm24' ? 0.16 : 0.07);
    if (def.noiseRadius > 45) {
      // Unsuppressed gunfire spikes acoustic signature to 95..100%
      const loudPct = clamp(Math.round(80 + def.noiseRadius * 0.2), 95, 100);
      this.noiseLevel = Math.max(this.noiseLevel, loudPct);
      this.lastLoudShotAge = 0;
    } else {
      // Suppressed M9-S stays whisper-quiet around 24%
      this.noiseLevel = Math.max(this.noiseLevel, 24);
    }
    return { fired: true, def, noiseRadius: def.noiseRadius };
  }

  /**
   * 3-Layer Touch Aim Assist (Layers 1 & 2 here: Sticky Friction + Soft ADS Snap <= 4.5 deg).
   * Layer 3 (Micro Bullet Magnetism) runs in CombatSystem.
   */
  private applyAimAssist(
    lookDX: number,
    lookDY: number,
    enteringAds: boolean,
    camera: THREE.PerspectiveCamera,
    candidates: AimAssistCandidate[],
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    isTouch: boolean
  ): { dx: number; dy: number } {
    this.aimFrictionActive = false;
    const mode = this.save.get().settings.aimAssist;
    if (mode === 'off' || candidates.length === 0) {
      this.adsSnapTimer = 0;
      return { dx: lookDX, dy: lookDY };
    }
    // Full strength on touch; subtle friction on desktop only if user specifically uses touch overlay
    if (!isTouch) {
      this.adsSnapTimer = 0;
      return { dx: lookDX, dy: lookDY };
    }

    const fovRad = (camera.fov * Math.PI) / 180;
    const halfFovTan = Math.tan(fovRad * 0.5);
    const aspect = camera.aspect || 1.77;
    const frictionConeRad = mode === 'standard' ? (5.5 * Math.PI) / 180 : (3.6 * Math.PI) / 180;
    const snapConeRad = mode === 'standard' ? (4.5 * Math.PI) / 180 : (3.0 * Math.PI) / 180;
    const frictionScale = mode === 'standard' ? 0.56 : 0.74;

    let bestAngle = Infinity;
    let bestTargetPos: THREE.Vector3 | null = null;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const dist = camera.position.distanceTo(c.pos);
      if (dist < 1.5 || dist > 145) continue;

      this._vAimProj.copy(c.pos).project(camera);
      if (this._vAimProj.z < -1 || this._vAimProj.z > 1) continue;

      const angX = Math.atan(this._vAimProj.x * halfFovTan * aspect);
      const angY = Math.atan(this._vAimProj.y * halfFovTan);
      const ang = Math.hypot(angX, angY);
      if (ang < bestAngle && ang <= Math.max(frictionConeRad, snapConeRad)) {
        if (hasLineOfSight(camera.position, c.pos, colliders, getHeightAt)) {
          bestAngle = ang;
          bestTargetPos = c.pos;
        }
      }
    }

    // Layer 2: Soft ADS Snap (<= 4.5 deg over 0.13s, never snaps through cover)
    if (enteringAds && bestTargetPos && bestAngle <= snapConeRad) {
      const toTgt = this._vForwardPt.subVectors(bestTargetPos, camera.position);
      const horiz = Math.hypot(toTgt.x, toTgt.z);
      if (horiz > 0.2) {
        const desiredYaw = Math.atan2(-toTgt.x, -toTgt.z);
        const desiredPitch = clamp(Math.atan2(toTgt.y, horiz), PITCH_MIN, PITCH_MAX);
        let dyaw = desiredYaw - this.yaw;
        while (dyaw > Math.PI) dyaw -= Math.PI * 2;
        while (dyaw < -Math.PI) dyaw += Math.PI * 2;
        const dpitch = desiredPitch - this.pitch;
        const snapFrac = mode === 'standard' ? 0.65 : 0.42;
        this.adsSnapYawDelta = clamp(dyaw, -snapConeRad, snapConeRad) * snapFrac;
        this.adsSnapPitchDelta = clamp(dpitch, -snapConeRad, snapConeRad) * snapFrac;
        this.adsSnapTimer = 0.13;
      }
    }

    // Cancel ADS snap immediately if player actively drags aim away
    if (Math.hypot(lookDX, lookDY) > 0.014) {
      this.adsSnapTimer = 0;
    }

    // Layer 1: Sticky Friction slowdown near valid visible enemy
    if (bestTargetPos && bestAngle <= frictionConeRad) {
      this.aimFrictionActive = true;
      const t = 1 - bestAngle / frictionConeRad;
      const mult = 1 - (1 - frictionScale) * (0.4 + 0.6 * t);
      return { dx: lookDX * mult, dy: lookDY * mult };
    }

    return { dx: lookDX, dy: lookDY };
  }

  private evaluateLowCover(
    colliders: WorldCollider[],
    nearestThreatPos: THREE.Vector3 | null
  ): boolean {
    if (!this.isCrouching) return false;
    const probeR = 1.45;
    let hasNearbyCover = false;
    let threatDirX = 0;
    let threatDirZ = 0;
    let hasThreat = false;
    if (nearestThreatPos) {
      const dx = nearestThreatPos.x - this.pos.x;
      const dz = nearestThreatPos.z - this.pos.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.5) {
        threatDirX = dx / len;
        threatDirZ = dz / len;
        hasThreat = true;
      }
    }

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const cMinY = c.minY ?? 0;
      const cMaxY = c.maxY ?? c.height;
      // Cover must stand at waist-to-head level relative to player's feet
      if (cMinY > this.pos.y + 0.55 || cMaxY < this.pos.y + 0.95) continue;

      const closestX = clamp(this.pos.x, c.minX, c.maxX);
      const closestZ = clamp(this.pos.z, c.minZ, c.maxZ);
      const dx = closestX - this.pos.x;
      const dz = closestZ - this.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > probeR) continue;

      if (c.isLowCover || cMaxY >= this.pos.y + 1.15) {
        if (!hasThreat) return true;
        if (dist < 0.95) hasNearbyCover = true;
        const dot = (dx * threatDirX + dz * threatDirZ) / Math.max(0.05, dist);
        if (dot > 0.12) return true;
      }
    }
    return hasNearbyCover;
  }

  update(
    dt: number,
    timeSec: number,
    input: InputState,
    camera: THREE.PerspectiveCamera,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number,
    nearestHarvesterDist: number,
    nearestThreatPos: THREE.Vector3 | null,
    aimCandidates: AimAssistCandidate[],
    isTouch: boolean,
    callbacks: {
      onBleedPulse?: () => void;
      onFootstep?: (footPos: THREE.Vector3, isLeft: boolean) => void;
      onReloadComplete?: () => void;
    } = {},
    harvesterAlertLevel = 0
  ): void {
    // 1.6s Physical KIA Death Sequence (Gate 3 / #9)
    if (!this.alive) {
      this.deathTimer += dt;
      if (this.deathTimer >= KIA_SEQUENCE_DURATION) {
        this.deathSequenceComplete = true;
      }
      this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.4);
      this.root.position.copy(this.pos);
      this.root.rotation.y = this.yaw + Math.PI;
      this.rig.update({
        dt,
        timeSec,
        velX: 0,
        velZ: 0,
        yaw: this.yaw,
        pitch: this.pitch,
        alive: false,
        deathElapsed: this.deathTimer,
        deathHitLocalX: this.deathHitLocalX,
        deathHitLocalZ: this.deathHitLocalZ,
        deathWasHeadshot: this.deathWasHeadshot,
        groundHeightAt: getHeightAt,
      });
      return;
    }

    const activeDef = this.getActiveWeapon();
    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.dryClickCooldown = Math.max(0, this.dryClickCooldown - dt);
    this.lastLoudShotAge += dt;
    this.lastDamageTakenAge += dt;
    this.adrenalineTimer = Math.max(0, this.adrenalineTimer - dt);
    this.wellFedTimer = Math.max(0, this.wellFedTimer - dt);
    this.nearDeathAdrenalineCd = Math.max(0, this.nearDeathAdrenalineCd - dt);
    this.suppression = Math.max(0, this.suppression - dt * 0.38);
    this.shakeTrauma = Math.max(0, this.shakeTrauma * Math.exp(-3.2 * dt) - dt * 0.04);

    // Smooth camera recoil & bloom recovery
    const recRate = activeDef.recoilRecovery * (this.isCrouching ? 1.18 : 1.0);
    const recDecay = Math.exp(-recRate * dt);
    this.camRecoilPitch *= recDecay;
    this.camRecoilYaw *= recDecay;
    this.bloomRad = Math.max(0, this.bloomRad - dt * (this.isAds ? 0.14 : 0.1));

    // Reload timer — strictly consumes reserveAmmo across ALL weapons (0 free M9-S bullets!)
    if (this.reloadTimer > 0 && this.reloadingWeapon) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const s = this.reloadingWeapon;
        const def = WEAPONS[s.id];
        const targetMag = this.isDryReload ? def.magSize : def.magSize + 1;
        const needed = Math.max(0, targetMag - s.mag);
        const take = Math.min(needed, Math.max(0, s.reserve));
        s.mag += take;
        s.reserve = Math.max(0, s.reserve - take);
        this.reloadTimer = 0;
        this.reloadingWeapon = null;
        this.isDryReload = false;
        callbacks.onReloadComplete?.();
      }
    }

    // Two-tier Bleeding damage tick
    if (this.bleeding > 0) {
      const slowMult = this.save.get().upgrades.medbay >= 2 ? 0.75 : 1.0;
      const baseDps = this.bleeding === 2 ? 3.2 : 1.35;
      this.hp = Math.max(0, this.hp - baseDps * slowMult * dt);
      this.bleedTickTimer -= dt;
      if (this.bleedTickTimer <= 0) {
        this.bleedTickTimer = this.bleeding === 2 ? 0.78 : 1.25;
        callbacks.onBleedPulse?.();
      }
      if (this.hp <= 0) {
        this.triggerDeath('Exsanguinated from untreated arterial wounds');
        return;
      }
    }

    // Stance & ADS edge detection
    this.wasAds = this.isAds;
    const enteringAds = input.ads && !input.sprint && !this.wasAds && this.rollTimer <= 0;

    // Look + 3-Layer Touch Aim Assist
    const assisted = this.applyAimAssist(
      input.lookDeltaX,
      input.lookDeltaY,
      enteringAds,
      camera,
      aimCandidates,
      colliders,
      getHeightAt,
      isTouch
    );
    this.prevYaw = this.yaw;
    this.yaw -= assisted.dx;
    this.pitch = clamp(this.pitch - assisted.dy, PITCH_MIN, PITCH_MAX);

    if (this.adsSnapTimer > 0) {
      const step = Math.min(dt, this.adsSnapTimer);
      const frac = step / 0.13;
      this.yaw += this.adsSnapYawDelta * frac;
      this.pitch = clamp(this.pitch + this.adsSnapPitchDelta * frac, PITCH_MIN, PITCH_MAX);
      this.adsSnapTimer = Math.max(0, this.adsSnapTimer - dt);
    }

    // Forward/Right basis
    this._vForward.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._vRight.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    // Encumbrance, Adrenaline & Well-Fed (canned_rations: -25% sprint drain, +15% stamina regen) modifiers
    const encTier = this.getEncumbranceTier();
    const adrenaline = this.adrenalineTimer > 0;
    const wellFed = this.wellFedTimer > 0;
    const limpActive = this.legTrauma && !adrenaline;
    const weightSpeedMult = adrenaline
      ? 1.15
      : encTier === 'overburdened'
      ? 0.72
      : encTier === 'loaded'
      ? 0.87
      : 1.0;
    const sprintDrainMult = (encTier === 'loaded' ? 1.32 : 1.0) * (wellFed ? 0.75 : 1.0);
    const encRegenMult =
      (encTier === 'overburdened' ? 0.68 : encTier === 'loaded' ? 0.82 : 1.0) *
      (wellFed ? 1.15 : 1.0);
    const rollStaminaCost = encTier === 'overburdened' && !adrenaline ? 34 : 24;

    // Dive-Roll (clears crouch cleanly via inputManager.setCrouch(false) — fixes P1-2!)
    if (input.rollPressed && this.rollTimer <= 0 && !this.staminaExhausted && this.stamina >= rollStaminaCost) {
      this.stamina = Math.max(0, this.stamina - rollStaminaCost);
      if (this.stamina < 4) this.staminaExhausted = true;
      this.rollTimer = ROLL_DURATION;
      this.isCrouching = false;
      this.isAds = false;
      inputManager.setCrouch(false);
      this.cancelAction();
      this.cancelReload();
      this.chargeTimer = 0;
      this.chargeSoundPlayed = false;

      this.rollDir
        .set(0, 0, 0)
        .addScaledVector(this._vForward, input.moveZ)
        .addScaledVector(this._vRight, input.moveX);
      if (this.rollDir.lengthSq() < 0.05) this.rollDir.copy(this._vForward);
      else this.rollDir.normalize();
      this.noiseLevel = Math.max(this.noiseLevel, 38);
    }

    // Crouch / ADS flags
    if (this.rollTimer <= 0) {
      this.isCrouching = input.crouch;
      this.isAds = input.ads && !input.sprint && !this.activeAction;
    } else {
      this.isCrouching = false;
      this.isAds = false;
    }

    // Movement & Stamina (P1-2 fix: stamina ALWAYS regens when not sprinting/rolling — including crouched & ADS!)
    const prevX = this.pos.x;
    const prevZ = this.pos.z;
    this.isSprinting = false;
    this.sprintLocked = false;

    if (this.rollTimer > 0) {
      this.rollTimer = Math.max(0, this.rollTimer - dt);
      const rollSpd = 9.8 * (adrenaline ? 1.1 : 1.0);
      this.pos.addScaledVector(this.rollDir, rollSpd * dt);
      if (this.rollTimer <= 0) {
        // Ensure crouch does not re-trap after roll completes (P1-2!)
        inputManager.setCrouch(false);
        this.isCrouching = false;
      }
    } else {
      this._vMove
        .set(0, 0, 0)
        .addScaledVector(this._vForward, input.moveZ)
        .addScaledVector(this._vRight, input.moveX);
      const moveLen = this._vMove.length();
      const moving = moveLen > 0.05;
      if (moving) this._vMove.multiplyScalar(1 / moveLen);

      const canSprint =
        moving &&
        input.sprint &&
        !this.isCrouching &&
        !this.isAds &&
        !this.staminaExhausted &&
        this.stamina > 2 &&
        !limpActive &&
        (encTier !== 'overburdened' || adrenaline);

      let speed = 5.15;
      if (canSprint) {
        // Sprinting cancels channeled actions cleanly (#7)
        if (this.activeAction) this.cancelAction();
        speed = 8.25;
        this.isSprinting = true;
        this.sprintLocked = input.sprintLocked;
        this.stamina = Math.max(0, this.stamina - 16.5 * sprintDrainMult * dt);
        if (this.stamina < 4) {
          this.staminaExhausted = true;
        }
      } else {
        if (this.isCrouching) speed = 3.2;
        else if (this.isAds) speed = 3.55;
        if (limpActive) speed *= 0.72;
        if (this.activeAction) speed *= 0.55;

        // Crisp stamina regen out of combat (~25/s light non-sprint) while keeping firefights & loaded bags tense
        const inCombat = this.lastLoudShotAge < 4.0 || this.lastDamageTakenAge < 4.0 || this.suppression > 0.15;
        const baseRegen = inCombat
          ? this.isCrouching || !moving
            ? 22
            : 17
          : this.isCrouching || !moving
          ? 28
          : 25;
        const regenRate = baseRegen * encRegenMult * (adrenaline ? 1.5 : 1.0);
        this.stamina = Math.min(this.maxStamina, this.stamina + regenRate * dt);
        if (this.staminaExhausted && this.stamina >= 25) {
          this.staminaExhausted = false;
        }
      }

      if (moving) {
        const clampedInputMag = Math.min(1, moveLen);
        const effSpeed = speed * weightSpeedMult * clampedInputMag;
        this.pos.addScaledVector(this._vMove, effSpeed * dt);
        const encNoiseBonus = encTier === 'overburdened' ? 12 : encTier === 'loaded' ? 6 : 0;
        let moveNoise: number;
        if (this.isSprinting) {
          // Open-street sprinting: 76..88% acoustic signature (62..74% indoors under roof)
          moveNoise = (this.underRoof ? 62 : 76) + encNoiseBonus;
        } else if (this.isCrouching) {
          // Crouched slow-sneak (< 2.2 m/s) -> 9..13%; full crouch-walk -> 12..16%
          moveNoise = (effSpeed < 2.2 ? 9 : 12) + Math.round(encNoiseBonus * 0.34);
        } else if (effSpeed < 2.2 && (this.inCover || this.underRoof)) {
          // Slow-sneak indoors / hugging cover -> 12..16%
          moveNoise = 12 + Math.round(encNoiseBonus * 0.34);
        } else {
          // Upright patrol walk/jog -> 24..36% indoors, 30..42% open street
          moveNoise = (this.underRoof ? 24 : 30) + encNoiseBonus;
        }
        this.noiseLevel = Math.max(this.noiseLevel, moveNoise);
      }
    }

    // 3D Cylinder Collisions & Terrain Grounding
    const playerHeight = this.isCrouching ? 1.15 : 1.75;
    resolveCylinderCollisions(this.pos, 0.46, colliders, mapHalfSize, playerHeight);
    this.pos.y = getHeightAt(this.pos.x, this.pos.z);

    this.velX = (this.pos.x - prevX) / Math.max(0.0001, dt);
    this.velZ = (this.pos.z - prevZ) / Math.max(0.0001, dt);
    const actualSpeed = Math.hypot(this.velX, this.velZ);
    this.isMoving = actualSpeed > 0.25;

    // Update roof shelter & low-cover concealment
    this.underRoof = isUnderRoof(this.pos, colliders);
    this.inCover = this.evaluateLowCover(colliders, nearestThreatPos);

    // Tick active channeled survival/world action
    if (this.activeAction) {
      if (this.activeAction.anchorPos && this.activeAction.maxAnchorDist) {
        const distAnchor = this.pos.distanceTo(this.activeAction.anchorPos);
        if (distAnchor > this.activeAction.maxAnchorDist) {
          this.cancelAction();
        }
      }
      if (this.activeAction) {
        this.noiseLevel = Math.max(
          this.noiseLevel,
          this.activeAction.kind === 'breach'
            ? 56
            : this.activeAction.kind === 'hack'
            ? 24
            : this.activeAction.kind === 'eat_ration'
            ? 14
            : 18
        );
        this.activeAction.elapsed += dt;
        if (this.activeAction.elapsed >= this.activeAction.duration) {
          const done = this.activeAction.onComplete;
          this.activeAction = null;
          done();
        }
      }
    }

    // Decay acoustic signature smoothly (6% quiet crouched/sheltered floor, 8% open-street upright floor)
    const idleFloor = this.isCrouching || this.inCover || this.underRoof ? 6 : 8;
    this.noiseLevel = Math.max(idleFloor, this.noiseLevel - dt * 34);

    // Sync world root & run 4-pass procedural IK HumanoidAnimRig!
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI;

    let yawRate = (this.yaw - this.prevYaw) / Math.max(0.001, dt);
    if (yawRate > 12) yawRate = 12;
    else if (yawRate < -12) yawRate = -12;

    const rollProgress = this.rollTimer > 0 ? clamp(1 - this.rollTimer / ROLL_DURATION, 0, 1) : 0;
    const actionSnap = this.getActionState();
    const recentCombat =
      this.lastLoudShotAge < 3.5 || this.lastDamageTakenAge < 4.0 || this.suppression > 0.18;

    this.rig.update({
      dt,
      timeSec,
      velX: this.velX,
      velZ: this.velZ,
      yaw: this.yaw,
      pitch: this.pitch + this.camRecoilPitch * 0.6,
      yawRate,
      isMoving: this.isMoving,
      isSprinting: this.isSprinting,
      isCrouching: this.isCrouching,
      isInCover: this.inCover,
      isAds: this.isAds,
      rollProgress,
      rollDirX: this.rollDir.x,
      rollDirZ: this.rollDir.z,
      reloadProgress: this.getReloadProgress(),
      isDryReload: this.isDryReload,
      actionKind: actionSnap?.kind ?? null,
      actionProgress: actionSnap?.progress ?? 0,
      weaponCharge: this.getChargeProgress(),
      limping: limpActive,
      stamina: this.stamina,
      hpRatio: this.hp / Math.max(1, this.maxHp),
      alive: true,
      groundHeightAt: getHeightAt,
      onFootstep: callbacks.onFootstep,
      isCombatAlert: harvesterAlertLevel > 0.35 || recentCombat,
    });

    // Adaptive FOV (never alters aim pitch — fixes P0-5/P0-6!)
    const activeWeapon = this.getActiveWeapon();
    const adsFov = activeWeapon.id === 'm24' || activeWeapon.id === 'xr9' ? 38 : 46;
    const harvFactor = nearestHarvesterDist < 68 ? clamp(1 - (nearestHarvesterDist - 16) / 52, 0, 1) : 0;
    const targetFov =
      (this.isAds ? adsFov : this.isSprinting ? 67 : 62) + (this.isAds ? harvFactor * 3 : harvFactor * 8);
    this.adaptiveFov += (targetFov - this.adaptiveFov) * Math.min(1, dt * 7);
    this.cameraPhase += dt * (this.isSprinting ? 12 : this.isMoving ? 8 : this.shakeTrauma > 0.01 ? 5.5 : 2);
  }

  updateCamera(
    camera: THREE.PerspectiveCamera,
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    dt: number
  ): void {
    camera.fov = this.adaptiveFov;
    camera.updateProjectionMatrix();

    // 1.6s KIA Cinematic Death Orbit Camera
    if (!this.alive) {
      const p = clamp(this.deathTimer / KIA_SEQUENCE_DURATION, 0, 1);
      const orbitAngle = this.yaw + p * 0.85;
      const dist = 2.6 + p * 2.4;
      const height = 1.45 + p * 1.9;
      this._vDesiredCam.set(
        this.pos.x + Math.sin(orbitAngle) * dist,
        this.pos.y + height,
        this.pos.z + Math.cos(orbitAngle) * dist
      );
      const groundFloor = getHeightAt(this._vDesiredCam.x, this._vDesiredCam.z) + 0.45;
      this._vDesiredCam.y = Math.max(groundFloor, this._vDesiredCam.y);
      this.camCurrentPos.lerp(this._vDesiredCam, Math.min(1, dt * 6));
      camera.position.copy(this.camCurrentPos);
      this._vLookTarget.set(this.pos.x, this.pos.y + 0.45, this.pos.z);
      camera.lookAt(this._vLookTarget);
      return;
    }

    const effectiveYaw = this.yaw + this.camRecoilYaw;
    const effectivePitch = clamp(this.pitch + this.camRecoilPitch, PITCH_MIN, PITCH_MAX);

    // Steep upward sky-aim framing (for 34m Harvesters — fixes P0-5 torso occlusion!)
    const skyRatio = clamp((effectivePitch - 0.5) / 0.74, 0, 1);
    const shoulderOffset = (this.isAds ? 0.54 : 0.68) + skyRatio * 0.14;
    const baseDist = this.isAds ? 2.05 : 3.75;
    const camDist = baseDist + skyRatio * 0.65;
    const baseHeight = this.isCrouching ? (this.isAds ? 1.38 : 1.04) : 1.62;
    const limpBob = this.legTrauma && this.adrenalineTimer <= 0 && this.isMoving
      ? Math.sin(this.cameraPhase * 1.1) * 0.055
      : this.isMoving
      ? Math.sin(this.cameraPhase * 1.2) * 0.022
      : 0;
    const targetHeight = baseHeight - skyRatio * 0.24 + limpBob;

    this._vLookTarget.set(
      this.pos.x + Math.cos(effectiveYaw) * shoulderOffset,
      this.pos.y + targetHeight,
      this.pos.z - Math.sin(effectiveYaw) * shoulderOffset
    );

    const cosP = Math.cos(effectivePitch);
    const sinP = Math.sin(effectivePitch);
    // Exact inverse of forward aim direction (ZERO artificial vertical bias so crosshair == aim ray!)
    this._vCamBack.set(
      Math.sin(effectiveYaw) * cosP,
      -sinP,
      Math.cos(effectiveYaw) * cosP
    ).normalize();

    const camHit = raycastWorld(this._vLookTarget, this._vCamBack, camDist, colliders, getHeightAt);
    const safeDist = camHit ? Math.max(0.75, camHit.distance - 0.28) : camDist;
    this._vDesiredCam.copy(this._vLookTarget).addScaledVector(this._vCamBack, safeDist);

    // Never sink camera below local terrain height
    const minCamY = getHeightAt(this._vDesiredCam.x, this._vDesiredCam.z) + 0.36;
    if (this._vDesiredCam.y < minCamY) {
      this._vDesiredCam.y = minCamY;
    }

    if (!this.camInitialized) {
      this.camCurrentPos.copy(this._vDesiredCam);
      this.camInitialized = true;
    } else {
      this.camCurrentPos.lerp(this._vDesiredCam, Math.min(1, dt * 20));
    }

    // Escalating distance camera tremor curve (0.35*tr + 0.65*tr^2 so 100m-140m Harvester steps shiver palpably)
    const tr = this.shakeTrauma;
    const trCurve = 0.35 * tr + 0.65 * tr * tr;
    const t = this.cameraPhase * 4.5;
    const shakeX = (Math.sin(t * 2.7) * 0.6 + Math.sin(t * 5.9) * 0.4) * trCurve * 0.16;
    const shakeY = (Math.cos(t * 3.3) * 0.6 + Math.sin(t * 7.1) * 0.4) * trCurve * 0.14;
    const shakeZ = Math.sin(t * 4.1) * trCurve * 0.08;

    camera.position.set(
      this.camCurrentPos.x + shakeX,
      this.camCurrentPos.y + shakeY,
      this.camCurrentPos.z + shakeZ
    );

    // Look strictly along manual yaw + pitch + recoil (exact crosshair parity!)
    this._vForwardPt
      .copy(this._vLookTarget)
      .addScaledVector(
        this._vForward.set(-Math.sin(effectiveYaw) * cosP, sinP, -Math.cos(effectiveYaw) * cosP),
        60
      );
    camera.lookAt(this._vForwardPt);
  }

  dispose(scene: THREE.Scene): void {
    this.cancelAction();
    this.rig.dispose();
    // Explicitly dispose SkinnedMesh skeleton boneTextures (fixes Gate 7 / P1-1 texture leak!)
    this.model.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton) {
        sm.skeleton.dispose();
      }
    });
    this.weaponMeshes.clear();
    scene.remove(this.root);
    this.root.clear();
  }
}
