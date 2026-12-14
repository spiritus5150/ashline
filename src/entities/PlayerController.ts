import * as THREE from 'three';
import { assetLoader } from '../core/AssetLoader';
import { InputState } from '../core/InputManager';
import { saveManager } from '../core/SaveManager';
import { ARMOR_TIERS, CONSUMABLES, WEAPONS } from '../data/weapons';
import { LOOT_ITEMS } from '../data/items';
import { ConsumableId, ItemStack, WeaponDef, WeaponId } from '../types/game';
import { WorldCollider } from '../rendering/MapBuilder';
import { raycastWorld, resolveCylinderCollisions } from '../gameplay/PhysicsHelper';

export interface WeaponSlotState {
  id: WeaponId;
  mag: number;
  reserve: number;
}

export class PlayerController {
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  pitch = 0.06;

  // Survival vitals
  hp = 100;
  maxHp = 100;
  armor = 0;
  maxArmor = 0;
  armorReduction = 0;
  bleedStacks = 0;
  stamina = 100;
  alive = true;
  deathReason = '';

  // Movement & animation state
  isCrouching = false;
  isSprinting = false;
  isAds = false;
  noiseLevel = 8; // 0..100 acoustic signature
  rollTimer = 0;
  private rollDir = new THREE.Vector3();
  private stridePhase = 0;
  private fireCooldown = 0;
  reloadTimer = 0;
  reloadingWeapon: WeaponSlotState | null = null;
  private bleedTickTimer = 0;

  // Camera shake & adaptive TriPod scale framing
  private shakeTrauma = 0;
  private recoilOffset = 0;
  private adaptiveFov = 62;
  private adaptivePitchLift = 0;
  private camCurrentPos = new THREE.Vector3();

  // Equipment & Loot
  slots: WeaponSlotState[] = [];
  activeSlotIndex = 0;
  consumables: Record<ConsumableId, number>;
  backpack: ItemStack[] = [];
  lockbox: (ItemStack | null)[] = [];

  // Visual sub-meshes
  private model: THREE.Group;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private armL: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;
  private torso: THREE.Object3D | null = null;
  private head: THREE.Object3D | null = null;
  private carbineMesh: THREE.Group;
  private railMesh: THREE.Group;

  constructor(spawnPos: THREE.Vector3) {
    this.pos.copy(spawnPos);
    const save = saveManager.get();

    this.maxHp = 100 + save.upgrades.medbay * 15;
    this.hp = this.maxHp;

    const armorDef = ARMOR_TIERS[save.loadout.armorTier] ?? ARMOR_TIERS[0];
    this.maxArmor = armorDef.maxArmor;
    this.armor = this.maxArmor;
    this.armorReduction = armorDef.reduction;

    const ammoBonus = 1 + save.upgrades.armory * 0.15;

    if (save.loadout.primary) {
      const pDef = WEAPONS[save.loadout.primary];
      this.slots.push({
        id: pDef.id,
        mag: pDef.magSize,
        reserve: Math.round(pDef.reserveStart * ammoBonus),
      });
    }
    const sDef = WEAPONS[save.loadout.sidearm];
    this.slots.push({
      id: sDef.id,
      mag: sDef.magSize,
      reserve: Math.round(sDef.reserveStart * ammoBonus),
    });

    this.consumables = { ...save.loadout.consumables };
    this.lockbox = save.loadout.lockbox.map((x) => (x ? { ...x } : null));
    this.backpack = [];

    // Instantiate Blender survivor + weapons
    this.model = assetLoader.cloneModel('survivor_character');
    this.root.add(this.model);
    this.root.position.copy(this.pos);

    this.legL = this.model.getObjectByName('Leg_L') ?? null;
    this.legR = this.model.getObjectByName('Leg_R') ?? null;
    this.armL = this.model.getObjectByName('Arm_L') ?? null;
    this.armR = this.model.getObjectByName('Arm_R') ?? null;
    this.torso = this.model.getObjectByName('Torso') ?? null;
    this.head = this.model.getObjectByName('Head') ?? null;

    this.carbineMesh = assetLoader.cloneModel('weapon_carbine');
    this.railMesh = assetLoader.cloneModel('weapon_rail');
    if (this.armR) {
      this.carbineMesh.position.set(-0.04, -0.44, 0.25);
      this.carbineMesh.rotation.set(Math.PI * 0.45, 0, 0);
      this.railMesh.position.set(-0.04, -0.44, 0.25);
      this.railMesh.rotation.set(Math.PI * 0.45, 0, 0);
      this.armR.add(this.carbineMesh);
      this.armR.add(this.railMesh);
    }
    this.syncWeaponVisual();
  }

  getActiveSlot(): WeaponSlotState {
    return this.slots[this.activeSlotIndex];
  }

  getActiveWeapon(): WeaponDef {
    return WEAPONS[this.getActiveSlot().id];
  }

  private syncWeaponVisual(): void {
    const modelType = this.getActiveWeapon().modelType;
    this.carbineMesh.visible = modelType !== 'rail';
    this.railMesh.visible = modelType === 'rail';
    const scale = modelType === 'pistol' ? 0.55 : modelType === 'dmr' ? 1.15 : 1.0;
    this.carbineMesh.scale.setScalar(scale);
  }

  getEyeHeight(): number {
    return this.isCrouching ? 0.88 : 1.54;
  }

  getEyePosition(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + this.getEyeHeight(), this.pos.z);
  }

  getMuzzlePosition(): THREE.Vector3 {
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    return new THREE.Vector3(this.pos.x, this.pos.y + (this.isCrouching ? 0.92 : 1.32), this.pos.z)
      .addScaledVector(forward, 0.72)
      .addScaledVector(right, 0.24);
  }

  getAimDirection(camera: THREE.PerspectiveCamera, colliders: WorldCollider[]): THREE.Vector3 {
    const camPos = camera.position.clone();
    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const hit = raycastWorld(camPos, camDir, 220, colliders);
    const target = hit ? hit.point : camPos.addScaledVector(camDir, 150);
    return target.sub(this.getMuzzlePosition()).normalize();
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

  addLootToBackpack(itemId: string, qty: number): boolean {
    const def = LOOT_ITEMS[itemId];
    if (!def) return false;
    const maxW = saveManager.getMaxBackpackWeight();
    if (this.getBackpackWeight() + def.weight * qty > maxW && !def.isQuest) {
      return false;
    }
    const ex = this.backpack.find((x) => x.itemId === itemId);
    if (ex) ex.qty += qty;
    else this.backpack.push({ itemId, qty });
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

  swapWeapon(): void {
    if (this.slots.length <= 1) return;
    this.cancelReload();
    this.activeSlotIndex = (this.activeSlotIndex + 1) % this.slots.length;
    this.syncWeaponVisual();
  }

  startReload(): boolean {
    const slot = this.getActiveSlot();
    const def = WEAPONS[slot.id];
    if (this.reloadTimer > 0 || slot.mag >= def.magSize) return false;
    if (slot.id !== 'm9s' && slot.reserve <= 0) return false;
    const speedMult = 1 - Math.min(0.25, saveManager.get().upgrades.armory * 0.1);
    this.reloadTimer = def.reloadTime * speedMult;
    this.reloadingWeapon = slot;
    return true;
  }

  cancelReload(): void {
    this.reloadTimer = 0;
    this.reloadingWeapon = null;
  }

  useHeal(): { used: ConsumableId | null; healed: number; stoppedBleed: boolean } {
    if (this.bleedStacks === 0 && this.hp >= this.maxHp - 1) {
      return { used: null, healed: 0, stoppedBleed: false };
    }
    if ((this.consumables.bandage ?? 0) > 0 && (this.bleedStacks > 0 || this.hp > this.maxHp - 35)) {
      this.consumables.bandage -= 1;
      const oldHp = this.hp;
      this.hp = Math.min(this.maxHp, this.hp + 24);
      const stopped = this.bleedStacks > 0;
      this.bleedStacks = 0;
      return { used: 'bandage', healed: Math.round(this.hp - oldHp), stoppedBleed: stopped };
    }
    if ((this.consumables.med_injector ?? 0) > 0) {
      this.consumables.med_injector -= 1;
      const oldHp = this.hp;
      this.hp = Math.min(this.maxHp, this.hp + 65);
      const stopped = this.bleedStacks > 0;
      this.bleedStacks = 0;
      return { used: 'med_injector', healed: Math.round(this.hp - oldHp), stoppedBleed: stopped };
    }
    if ((this.consumables.bandage ?? 0) > 0) {
      this.consumables.bandage -= 1;
      const oldHp = this.hp;
      this.hp = Math.min(this.maxHp, this.hp + 24);
      const stopped = this.bleedStacks > 0;
      this.bleedStacks = 0;
      return { used: 'bandage', healed: Math.round(this.hp - oldHp), stoppedBleed: stopped };
    }
    return { used: null, healed: 0, stoppedBleed: false };
  }

  addShake(amount: number): void {
    this.shakeTrauma = Math.min(1.0, this.shakeTrauma + amount);
  }

  applyDamage(rawDamage: number, armorPen: number, causeBleedChance: number, sourceLabel: string): number {
    if (!this.alive || this.rollTimer > 0.14) return 0; // Brief dodge-roll i-frames!
    let dmg = rawDamage;
    if (this.armor > 0) {
      const absorbed = rawDamage * this.armorReduction * (1 - armorPen);
      const armorDmg = Math.min(this.armor, absorbed * 1.15);
      this.armor -= armorDmg;
      dmg -= absorbed;
    }
    this.hp = Math.max(0, this.hp - dmg);
    this.addShake(Math.min(0.6, dmg / 45));
    if (Math.random() < causeBleedChance && this.bleedStacks < 3) {
      this.bleedStacks += 1;
    }
    if (this.hp <= 0) {
      this.alive = false;
      this.deathReason = sourceLabel;
    }
    return dmg;
  }

  tryFire(): { fired: boolean; def: WeaponDef; noiseRadius: number } | null {
    if (!this.alive || this.fireCooldown > 0 || this.reloadTimer > 0 || this.rollTimer > 0) return null;
    const slot = this.getActiveSlot();
    const def = WEAPONS[slot.id];
    if (slot.mag <= 0) {
      this.startReload();
      return null;
    }
    slot.mag -= 1;
    this.fireCooldown = 1 / def.fireRate;
    this.recoilOffset = Math.min(0.18, this.recoilOffset + (def.id === 'xr9' ? 0.12 : 0.045));
    this.addShake(def.id === 'xr9' ? 0.35 : def.id === 'viper12' ? 0.25 : 0.08);
    this.noiseLevel = Math.max(this.noiseLevel, def.noiseRadius);
    return { fired: true, def, noiseRadius: def.noiseRadius };
  }

  update(
    dt: number,
    input: InputState,
    colliders: WorldCollider[],
    mapHalfSize: number,
    nearestHarvesterDist: number,
    onBleedPulse?: () => void
  ): void {
    if (!this.alive) return;

    this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    this.recoilOffset = Math.max(0, this.recoilOffset - dt * 0.45);
    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * 1.7);

    // Reload tick
    if (this.reloadTimer > 0 && this.reloadingWeapon) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        const s = this.reloadingWeapon;
        const def = WEAPONS[s.id];
        const needed = def.magSize - s.mag;
        if (s.id === 'm9s') {
          // Emergency sidearm always scavenges spare 9mm
          s.mag = def.magSize;
          s.reserve = Math.max(0, s.reserve - needed);
        } else {
          const take = Math.min(needed, s.reserve);
          s.mag += take;
          s.reserve -= take;
        }
        this.reloadTimer = 0;
        this.reloadingWeapon = null;
      }
    }

    // Bleed damage tick
    if (this.bleedStacks > 0) {
      const slowMult = saveManager.get().upgrades.medbay >= 2 ? 0.75 : 1.0;
      const dps = this.bleedStacks * 1.65 * slowMult;
      this.hp = Math.max(0, this.hp - dps * dt);
      this.bleedTickTimer -= dt;
      if (this.bleedTickTimer <= 0) {
        this.bleedTickTimer = 1.15;
        onBleedPulse?.();
      }
      if (this.hp <= 0) {
        this.alive = false;
        this.deathReason = 'Exsanguinated from untreated wounds';
        return;
      }
    }

    // Look
    this.yaw -= input.lookDeltaX;
    this.pitch = Math.max(-0.62, Math.min(0.88, this.pitch - input.lookDeltaY));

    // Crouch / ADS / Roll
    this.isCrouching = input.crouch;
    this.isAds = input.ads && !input.sprint;

    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    if (input.rollPressed && this.rollTimer <= 0 && this.stamina >= 24) {
      this.stamina -= 24;
      this.rollTimer = 0.42;
      this.isCrouching = false;
      this.rollDir.set(0, 0, 0).addScaledVector(forward, input.moveZ).addScaledVector(right, input.moveX);
      if (this.rollDir.lengthSq() < 0.05) this.rollDir.copy(forward);
      else this.rollDir.normalize();
      this.noiseLevel = Math.max(this.noiseLevel, 42);
    }

    const overweight = this.getBackpackWeight() > saveManager.getMaxBackpackWeight();
    const weightScale = overweight ? 0.76 : 1.0;

    let speed = 5.4;
    this.isSprinting = false;
    if (this.rollTimer > 0) {
      this.rollTimer = Math.max(0, this.rollTimer - dt);
      this.pos.addScaledVector(this.rollDir, 10.6 * dt);
      speed = 0;
    } else {
      if (this.isCrouching) speed = 3.1;
      else if (this.isAds) speed = 3.5;
      else if (input.sprint && this.stamina > 4 && !overweight) {
        speed = 8.4;
        this.isSprinting = true;
        this.stamina = Math.max(0, this.stamina - 22 * dt);
      } else {
        this.stamina = Math.min(100, this.stamina + 16 * dt);
      }

      const moveVec = new THREE.Vector3()
        .addScaledVector(forward, input.moveZ)
        .addScaledVector(right, input.moveX);
      const moving = moveVec.lengthSq() > 0.01;
      if (moving) {
        moveVec.normalize();
        this.pos.addScaledVector(moveVec, speed * weightScale * dt);
        this.stridePhase += dt * (this.isSprinting ? 13.5 : this.isCrouching ? 6.5 : 9.2);
        const moveNoise = this.isSprinting ? 62 : this.isCrouching ? 12 : 30;
        this.noiseLevel = Math.max(this.noiseLevel, moveNoise);
      } else {
        this.stridePhase = 0;
      }
    }

    // Decay acoustic noise smoothly
    this.noiseLevel = Math.max(6, this.noiseLevel - dt * 36);

    resolveCylinderCollisions(this.pos, 0.48, colliders, mapHalfSize);

    // Update 3D character pose & animations
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI; // Blender model faces -Y (glTF +Z), player faces -Z

    const crouchDrop = this.isCrouching ? -0.38 : 0;
    const rollFlip = this.rollTimer > 0 ? (1 - this.rollTimer / 0.42) * Math.PI * 2 : 0;
    this.model.position.y = crouchDrop;
    this.model.rotation.x = rollFlip;

    const swing = Math.sin(this.stridePhase) * (this.isSprinting ? 0.72 : 0.46);
    if (this.legL && this.legR) {
      this.legL.rotation.x = this.isCrouching ? -0.5 : swing;
      this.legR.rotation.x = this.isCrouching ? 0.35 : -swing;
    }
    if (this.armR) {
      this.armR.rotation.x = (this.isAds ? 1.38 : 1.05) + this.pitch * 0.55 + this.recoilOffset * 2.1;
    }
    if (this.armL) {
      this.armL.rotation.x = 1.0 + this.pitch * 0.4;
      this.armL.rotation.z = -0.22;
    }
    if (this.torso) {
      this.torso.rotation.x = this.isCrouching ? 0.32 : this.isSprinting ? 0.18 : 0;
    }
    if (this.head) {
      this.head.rotation.x = this.pitch * 0.6;
    }

    // Adaptive TriPod Scale Framing
    const scaleFactor = nearestHarvesterDist < 72 ? 1 - (nearestHarvesterDist - 18) / 54 : 0;
    const clampedScale = Math.max(0, Math.min(1, scaleFactor));
    const targetFov = (this.isAds ? 46 : 62) + clampedScale * 11;
    this.adaptiveFov += (targetFov - this.adaptiveFov) * Math.min(1, dt * 5);
    this.adaptivePitchLift += (clampedScale * 0.055 - this.adaptivePitchLift) * Math.min(1, dt * 4);
  }

  updateCamera(camera: THREE.PerspectiveCamera, colliders: WorldCollider[], dt: number): void {
    camera.fov = this.adaptiveFov;
    camera.updateProjectionMatrix();

    const shoulderOffset = this.isAds ? 0.56 : 0.68;
    const camDist = this.isAds ? 2.15 : 3.85;
    const targetHeight = this.isCrouching ? 1.08 : 1.62;

    const lookAtTarget = new THREE.Vector3(
      this.pos.x + Math.cos(this.yaw) * shoulderOffset,
      this.pos.y + targetHeight + this.adaptivePitchLift * 4,
      this.pos.z - Math.sin(this.yaw) * shoulderOffset
    );

    const camBack = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      -Math.sin(this.pitch) + 0.16,
      Math.cos(this.yaw) * Math.cos(this.pitch)
    ).normalize();

    const hit = raycastWorld(lookAtTarget, camBack, camDist, colliders);
    const safeDist = hit ? Math.max(0.85, hit.distance - 0.32) : camDist;
    const desiredCam = lookAtTarget.clone().addScaledVector(camBack, safeDist);
    desiredCam.y = Math.max(0.65, desiredCam.y);

    if (this.camCurrentPos.lengthSq() < 0.01) {
      this.camCurrentPos.copy(desiredCam);
    } else {
      this.camCurrentPos.lerp(desiredCam, Math.min(1, dt * 18));
    }

    const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.24;
    camera.position.set(
      this.camCurrentPos.x + (Math.random() - 0.5) * shakeMag,
      this.camCurrentPos.y + (Math.random() - 0.5) * shakeMag,
      this.camCurrentPos.z + (Math.random() - 0.5) * shakeMag
    );

    const forwardPoint = lookAtTarget
      .clone()
      .addScaledVector(
        new THREE.Vector3(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch) + this.adaptivePitchLift, -Math.cos(this.yaw) * Math.cos(this.pitch)),
        32
      );
    camera.lookAt(forwardPoint);
  }
}
