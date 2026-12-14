import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assetLoader, ModelKey } from '../core/AssetLoader';
import { FactionId, ItemStack, PlayerActionKind, WeaponId } from '../types/game';
import { LootContainer, MapShelterZone, WorldCollider } from '../rendering/MapBuilder';
import { ActiveFlare } from '../rendering/WeatherFX';
import {
  hasLineOfSight,
  isUnderRoof,
  raycastWorld,
  resolveCylinderCollisions,
} from '../gameplay/PhysicsHelper';
import { HumanoidAnimRig } from './HumanoidAnimRig';
import { HumanTarget, TriPodAI } from './TriPodAI';

export type RivalFaction = 'ash_runner' | 'iron_choir';
export type AshRunnerState = 'patrol' | 'scavenge' | 'ambush' | 'vulture' | 'flee' | 'defend_stalker';
export type ChoirRole = 'suppressor' | 'flanker';

export interface RivalDamageResult {
  hpDmg: number;
  armorHit: boolean;
  armorBroken: boolean;
  killed: boolean;
}

export interface PlayerContextForAI {
  pos: THREE.Vector3;
  hpRatio: number;
  isReloading: boolean;
  isLooting: boolean;
  alive: boolean;
}

const WEAPON_MODEL_MAP: Record<WeaponId, ModelKey> = {
  m9s: 'weapon_pistol',
  k47: 'weapon_carbine',
  viper12: 'weapon_shotgun',
  m24: 'weapon_dmr',
  xr9: 'weapon_rail',
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Collapses a multi-primitive weapon GLB (5-7 draw calls) into a single 1-draw-call merged
 * mesh while keeping exact Grip_L, Muzzle_Point, and Eject_Port Empty sockets for 2-hand IK!
 */
function createMergedRivalWeapon(
  weaponId: WeaponId,
  ownedGeos: THREE.BufferGeometry[]
): { group: THREE.Group; visualMesh: THREE.Mesh | null } {
  const tmpl = assetLoader.getTemplate(WEAPON_MODEL_MAP[weaponId]);
  tmpl.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(tmpl.matrixWorld).invert();
  const gunmetalMat = assetLoader.getSharedMaterial('pbr_gunmetal');

  const group = new THREE.Group();
  group.name = `RivalWeapon_${weaponId}`;

  // Preserve exact socket Empties for HumanoidAnimRig 2-hand IK & muzzle VFX
  for (const sockName of ['Grip_L', 'Muzzle_Point', 'Eject_Port']) {
    const srcSock = tmpl.getObjectByName(sockName);
    if (srcSock) {
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, srcSock.matrixWorld);
      const sock = new THREE.Object3D();
      sock.name = sockName;
      rel.decompose(sock.position, sock.quaternion, sock.scale);
      group.add(sock);
    }
  }

  const parts: THREE.BufferGeometry[] = [];
  tmpl.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry?.attributes.position) return;
    const rel = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(rel);
    const count = g.attributes.position.count;
    if (count === 0) {
      g.dispose();
      return;
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));

    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial | undefined;
    const col = mat?.color ?? new THREE.Color(1, 1, 1);
    const tr = clamp(col.r / Math.max(0.15, gunmetalMat.color.r), 0.3, 1.3);
    const tg = clamp(col.g / Math.max(0.15, gunmetalMat.color.g), 0.3, 1.3);
    const tb = clamp(col.b / Math.max(0.15, gunmetalMat.color.b), 0.3, 1.3);
    const oldCol = g.attributes.color;
    const colArr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      colArr[i * 3] = (oldCol ? oldCol.getX(i) : 1) * tr;
      colArr[i * 3 + 1] = (oldCol ? oldCol.getY(i) : 1) * tg;
      colArr[i * 3 + 2] = (oldCol ? oldCol.getZ(i) : 1) * tb;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
    }
    g.clearGroups();
    parts.push(g);
  });

  let visualMesh: THREE.Mesh | null = null;
  if (parts.length > 0) {
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (merged) {
      ownedGeos.push(merged);
      visualMesh = new THREE.Mesh(merged, gunmetalMat);
      visualMesh.castShadow = false;
      visualMesh.receiveShadow = true;
      group.add(visualMesh);
    }
  }
  return { group, visualMesh };
}

export class RivalSquadAI implements HumanTarget {
  readonly id: string;
  readonly faction: RivalFaction;
  readonly squadRole: ChoirRole;
  readonly weaponId: WeaponId;
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  pitch = 0;

  // HumanTarget fields
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  armorReduction: number;
  alive = true;
  noiseLevel = 16;
  eyeHeight = 1.54;
  isCrouching = false;
  inCover = false;
  underRoof = false;
  lastLoudShotAge = 99;

  // Attribution & extraction hijack flags
  lastDamagedByFaction: FactionId | null = null;
  stolenPack: ItemStack[] = [];
  isHijacking = false;
  hasHijackedExtract = false;
  hijackProgress = 0; // 0..1 over 4.0s
  aiState: AshRunnerState = 'patrol';

  // Animation & procedural rig
  readonly rig: HumanoidAnimRig;
  private model: THREE.Group;
  private weaponVisualMesh: THREE.Mesh | null = null;
  private ownedGeometries: THREE.BufferGeometry[] = [];
  private deathTimer = 0;
  private deathHitLocalX = 0;
  private deathHitLocalZ = 1;
  private deathWasHeadshot = false;
  private velX = 0;
  private velZ = 0;

  // Combat & tactical state
  private homePos = new THREE.Vector3();
  private districtId: string | null = null;
  private districtAnchor = new THREE.Vector3();
  private districtRadius = 32;
  private patrolTarget = new THREE.Vector3();
  private patrolWait = 0;
  private fireCd = 0;
  private burstLeft = 0;
  private staggerTimer = 0;
  private peekTimer = 0;
  private isPeeking = true;
  private scavengeTimer = 0;
  private scavengeCrateId: string | null = null;
  private flankSide: 1 | -1;
  private lastKnownEnemyPos: THREE.Vector3 | null = null;
  private lkpTimer = 0;
  private targetCampPos = new THREE.Vector3();
  private targetCampTimer = 0;
  private flushFlareCd = 12;
  private panicLevel = 0;
  private isAds = false;
  private isSprinting = false;
  private activeActionKind: PlayerActionKind | null = null;
  private activeActionProgress = 0;
  private cachedCoverSpot: THREE.Vector3 | null = null;
  private coverSearchCd = 0;
  private isCulledFar = false;
  private trackingPlayerTimer = 0;

  // Scratch vectors
  private readonly _v0 = new THREE.Vector3();
  private readonly _v1 = new THREE.Vector3();
  private readonly _v2 = new THREE.Vector3();
  private readonly _vEye = new THREE.Vector3();
  private readonly _vMuzzle = new THREE.Vector3();

  constructor(
    id: string,
    faction: RivalFaction,
    spawnPos: THREE.Vector3,
    scene: THREE.Scene,
    blackoutMode: boolean,
    index = 0,
    getHeightAt?: (x: number, z: number) => number
  ) {
    this.id = id;
    this.faction = faction;
    this.squadRole = index % 2 === 0 ? 'suppressor' : 'flanker';
    this.flankSide = index % 2 === 0 ? 1 : -1;

    this.pos.copy(spawnPos);
    if (getHeightAt) {
      this.pos.y = getHeightAt(this.pos.x, this.pos.z);
    }
    this.homePos.copy(this.pos);
    this.districtAnchor.copy(this.pos);
    this.patrolTarget.copy(this.pos);

    const mult = blackoutMode ? 1.24 : 1.0;
    if (faction === 'iron_choir') {
      this.maxHp = Math.round(115 * mult);
      this.maxArmor = Math.round(58 * mult);
      this.armorReduction = 0.46;
      this.weaponId = index % 3 === 1 ? 'm24' : index % 3 === 2 ? 'viper12' : 'k47';
      this.stolenPack.push({ itemId: 'armor_plate', qty: 1 }, { itemId: 'ammo_tin', qty: 1 });
    } else {
      this.maxHp = Math.round(74 * mult);
      this.maxArmor = 0;
      this.armorReduction = 0;
      this.weaponId = index % 3 === 2 ? 'viper12' : 'k47';
      this.stolenPack.push({ itemId: 'scrap_alloy', qty: 1 }, { itemId: 'water_filter', qty: 1 });
    }
    this.hp = this.maxHp;
    this.armor = this.maxArmor;

    // Distinct 24-bone articulated faction GLB + HumanoidAnimRig (#17 & #20)
    const modelKey: ModelKey = faction === 'iron_choir' ? 'rival_iron_choir' : 'rival_ash_runner';
    this.model = assetLoader.cloneModel(modelKey);
    this.root.add(this.model);
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI;

    this.rig = new HumanoidAnimRig(this.model, faction);
    // 1-draw-call merged weapon preserving Grip_L/Muzzle_Point/Eject_Port (Blocker #1B!)
    const builtGun = createMergedRivalWeapon(this.weaponId, this.ownedGeometries);
    this.weaponVisualMesh = builtGun.visualMesh;
    this.rig.attachWeapon(builtGun.group, this.weaponId);

    scene.add(this.root);
  }

  /** Anchors this rival to a neighborhood POI district for open-world scavenging/garrison ecology. */
  setDistrictAnchor(districtId: string, anchor: THREE.Vector3, radius: number): void {
    this.districtId = districtId;
    this.districtAnchor.copy(anchor);
    this.districtRadius = clamp(radius, 18, 64);
  }

  getDistrictId(): string | null {
    return this.districtId;
  }

  isTrackingPlayer(): boolean {
    return this.alive && this.trackingPlayerTimer > 0;
  }

  getMuzzleWorldPos(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    this.root.updateMatrixWorld(true);
    return this.rig.getMuzzleWorldPos(target);
  }

  getEjectWorldPos(out?: THREE.Vector3): THREE.Vector3 {
    const target = out ?? new THREE.Vector3();
    this.root.updateMatrixWorld(true);
    return this.rig.getEjectWorldPos(target);
  }

  /**
   * Implements HumanTarget.applyDamage and returns detailed feedback for CombatSystem.
   * Properly applies armorPen mitigation on Iron Choir armor + triggers stagger on armor break!
   */
  applyDamage(
    rawDmg: number,
    armorPen: number,
    _bleedChance: number,
    source: string,
    attackerPos?: THREE.Vector3,
    isHeavyOrHeadshot = false
  ): void {
    this.applyDetailedDamage(rawDmg, armorPen, source, attackerPos, isHeavyOrHeadshot, null);
  }

  applyDetailedDamage(
    rawDmg: number,
    armorPen: number,
    source: string,
    attackerPos?: THREE.Vector3,
    wasHeadshot = false,
    attackerFaction: FactionId | null = null
  ): RivalDamageResult {
    if (!this.alive) {
      return { hpDmg: 0, armorHit: false, armorBroken: false, killed: false };
    }

    if (attackerFaction) {
      this.lastDamagedByFaction = attackerFaction;
    } else if (source === 'Player') {
      this.lastDamagedByFaction = 'player';
    } else if (source.includes('Harvester') || source.includes('Stalker')) {
      this.lastDamagedByFaction = 'tripod';
    } else if (source.includes('Iron Choir')) {
      this.lastDamagedByFaction = 'iron_choir';
    } else if (source.includes('Ash-Runner')) {
      this.lastDamagedByFaction = 'ash_runner';
    }

    let hpDmg = rawDmg;
    let armorHit = false;
    let armorBroken = false;

    // Iron Choir ballistic plate mitigation (bypassed on headshots or high armorPen)
    if (this.armor > 0.01 && !wasHeadshot) {
      armorHit = true;
      const maxAbsorb = rawDmg * this.armorReduction * (1 - clamp(armorPen, 0, 1));
      const armorCost = maxAbsorb * 1.1;
      const actualArmorLoss = Math.min(this.armor, armorCost);
      const actualAbsorb = actualArmorLoss / 1.1;
      this.armor = Math.max(0, this.armor - actualArmorLoss);
      hpDmg = Math.max(1, rawDmg - actualAbsorb);
      if (this.armor <= 0.01) {
        this.armor = 0;
        armorBroken = true;
        // Heavy armor break stagger! Interrupts firing & extraction hijack (#7)
        this.staggerTimer = Math.max(this.staggerTimer, 0.65);
        this.isHijacking = false;
        this.hijackProgress = Math.max(0, this.hijackProgress - 0.35);
      }
    }

    // Compute local hit direction for directional flinch & death collapse
    let localX = 0;
    let localZ = 1;
    if (attackerPos) {
      this.lastKnownEnemyPos = attackerPos.clone();
      this.lkpTimer = 8.0;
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

    this.rig.triggerHitFlinch(localX, localZ, wasHeadshot ? 1.7 : armorBroken ? 1.85 : 0.95);
    this.hp = Math.max(0, this.hp - hpDmg);

    // Heavy damage interrupts active hijack channel
    if (hpDmg >= 24 && this.isHijacking) {
      this.isHijacking = false;
      this.staggerTimer = Math.max(this.staggerTimer, 0.35);
    }

    let killed = false;
    if (this.hp <= 0) {
      this.alive = false;
      this.hp = 0;
      this.isHijacking = false;
      this.hasHijackedExtract = false;
      this.deathTimer = 0;
      this.deathHitLocalX = localX;
      this.deathHitLocalZ = localZ;
      this.deathWasHeadshot = wasHeadshot;
      this.rig.triggerDeath(localX, localZ, wasHeadshot);
      killed = true;
    }

    return { hpDmg, armorHit, armorBroken, killed };
  }

  private findNearestShelter(shelters: MapShelterZone[]): MapShelterZone | null {
    let best: MapShelterZone | null = null;
    let bestD = Infinity;
    for (let i = 0; i < shelters.length; i++) {
      const sh = shelters[i];
      const d = Math.hypot(sh.center.x - this.pos.x, sh.center.z - this.pos.z);
      if (d < bestD) {
        bestD = d;
        best = sh;
      }
    }
    return best;
  }

  private findLowCoverNear(
    anchor: THREE.Vector3,
    threat: THREE.Vector3,
    colliders: WorldCollider[],
    maxSearchR: number
  ): THREE.Vector3 | null {
    let bestPos: THREE.Vector3 | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const h = (c.maxY ?? c.height) - (c.minY ?? 0);
      if (!c.isLowCover && (h < 1.0 || h > 2.4)) continue;
      const cx = (c.minX + c.maxX) * 0.5;
      const cz = (c.minZ + c.maxZ) * 0.5;
      const dAnchor = Math.hypot(cx - anchor.x, cz - anchor.z);
      if (dAnchor > maxSearchR) continue;

      const tx = cx - threat.x;
      const tz = cz - threat.z;
      const tLen = Math.hypot(tx, tz);
      if (tLen < 5.5 || tLen > 34) continue;

      // Stand on the far side of the cover away from threat
      const halfW = (c.maxX - c.minX) * 0.5 + 0.72;
      const halfD = (c.maxZ - c.minZ) * 0.5 + 0.72;
      const nx = tx / tLen;
      const nz = tz / tLen;
      const spotX = cx + nx * halfW;
      const spotZ = cz + nz * halfD;
      const dMe = Math.hypot(spotX - this.pos.x, spotZ - this.pos.z);
      const score = -dMe - Math.abs(tLen - 18) * 0.6;
      if (score > bestScore) {
        bestScore = score;
        bestPos = new THREE.Vector3(spotX, this.pos.y, spotZ);
      }
    }
    return bestPos;
  }

  /** Whisker raycast obstacle avoidance + 3D cylinder collision so rivals steer cleanly around walls! */
  private steerToward(
    target: THREE.Vector3,
    speed: number,
    dt: number,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number,
    faceTarget?: THREE.Vector3
  ): void {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.2) return;

    const baseAng = Math.atan2(dx, dz);
    const probeOrigin = this._v0.set(this.pos.x, this.pos.y + 0.95, this.pos.z);
    const probeDist = Math.min(3.6, dist);
    const offsets = [0, 0.52, -0.52, 1.05, -1.05, 1.55, -1.55];

    let chosenAng = baseAng;
    let bestClearance = -1;
    for (let i = 0; i < offsets.length; i++) {
      const ang = baseAng + offsets[i];
      const dir = this._v1.set(Math.sin(ang), 0, Math.cos(ang));
      const hit = raycastWorld(probeOrigin, dir, probeDist, colliders);
      const clearance = hit ? hit.distance : probeDist + 1.5;
      if (!hit) {
        chosenAng = ang;
        break;
      }
      if (clearance > bestClearance) {
        bestClearance = clearance;
        chosenAng = ang;
      }
    }

    const moveX = Math.sin(chosenAng);
    const moveZ = Math.cos(chosenAng);
    this.pos.x += moveX * speed * dt;
    this.pos.z += moveZ * speed * dt;
    resolveCylinderCollisions(this.pos, 0.45, colliders, mapHalfSize, this.isCrouching ? 1.15 : 1.75);
    this.pos.y = getHeightAt(this.pos.x, this.pos.z);

    if (faceTarget) {
      this.facePoint(faceTarget, dt * 8);
    } else {
      const desiredYaw = Math.atan2(-moveX, -moveZ);
      this.turnYaw(desiredYaw, dt * 7);
    }
  }

  private turnYaw(desiredYaw: number, maxDelta: number): void {
    let diff = desiredYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += clamp(diff, -maxDelta, maxDelta);
  }

  private facePoint(pt: THREE.Vector3, maxTurn: number): void {
    const dx = pt.x - this.pos.x;
    const dz = pt.z - this.pos.z;
    if (dx * dx + dz * dz < 0.001) return;
    const desiredYaw = Math.atan2(-dx, -dz);
    this.turnYaw(desiredYaw, maxTurn);
  }

  update(
    dt: number,
    timeSec: number,
    allHumans: HumanTarget[],
    playerCtx: PlayerContextForAI,
    tripods: TriPodAI[],
    containers: LootContainer[],
    flares: ActiveFlare[],
    shelters: MapShelterZone[],
    activeLoudExtractPos: THREE.Vector3 | null,
    isDesignatedHijacker: boolean,
    thermalSweepImminentOrActive: boolean,
    supplyDropPos: THREE.Vector3 | null,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number,
    callbacks: {
      onShoot: (
        shooter: RivalSquadAI,
        from: THREE.Vector3,
        to: THREE.Vector3,
        target: HumanTarget | TriPodAI,
        weaponId: WeaponId
      ) => void;
      onLootStolen: (container: LootContainer, thief: RivalFaction) => void;
      onThrowFlushFlare?: (origin: THREE.Vector3, targetPos: THREE.Vector3) => void;
      onHijackStateChange?: (hijacking: boolean, completed: boolean, rival: RivalSquadAI) => void;
      onRadioBark?: (sender: string, text: string) => void;
    },
    distressCachePos: THREE.Vector3 | null = null
  ): void {
    // CRITICAL DRAW-CALL BUDGET (<= 140 total!):
    // Hide far rival SkinnedMesh (> 105m) & weapon (> 52m) while keeping macro neighborhood ecology alive!
    const distToPlayer = Math.hypot(this.pos.x - playerCtx.pos.x, this.pos.z - playerCtx.pos.z);
    this.isCulledFar = distToPlayer > 105;
    this.root.visible = !this.isCulledFar;
    if (this.weaponVisualMesh) {
      this.weaponVisualMesh.visible = this.alive && distToPlayer <= 52;
    }

    // Physical multi-joint death collapse update (plays out cleanly for 1.35s when visible!)
    if (!this.alive) {
      if (this.deathTimer < 1.35) {
        this.deathTimer += dt;
        this.root.position.copy(this.pos);
        this.root.rotation.y = this.yaw + Math.PI;
        if (!this.isCulledFar) {
          this.rig.update({
            dt,
            timeSec,
            velX: 0,
            velZ: 0,
            yaw: this.yaw,
            pitch: 0,
            alive: false,
            deathElapsed: this.deathTimer,
            deathHitLocalX: this.deathHitLocalX,
            deathHitLocalZ: this.deathHitLocalZ,
            deathWasHeadshot: this.deathWasHeadshot,
            groundHeightAt: getHeightAt,
          });
        }
      }
      return;
    }

    const prevX = this.pos.x;
    const prevZ = this.pos.z;
    this.fireCd = Math.max(0, this.fireCd - dt);
    this.staggerTimer = Math.max(0, this.staggerTimer - dt);
    this.flushFlareCd = Math.max(0, this.flushFlareCd - dt);
    this.coverSearchCd = Math.max(0, this.coverSearchCd - dt);
    this.trackingPlayerTimer = Math.max(0, this.trackingPlayerTimer - dt);
    this.lkpTimer = Math.max(0, this.lkpTimer - dt);
    if (this.lkpTimer <= 0) this.lastKnownEnemyPos = null;
    this.lastLoudShotAge += dt;
    this.noiseLevel = Math.max(10, this.noiseLevel - dt * 22);

    this.isCrouching = false;
    this.isSprinting = false;
    this.isAds = false;
    this.panicLevel = Math.max(0, this.panicLevel - dt * 1.4);
    this.activeActionKind = null;
    this.activeActionProgress = 0;

    if (this.staggerTimer > 0) {
      this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
      return;
    }

    // 1. THERMAL SWEEP OR ROAMING HARVESTER ENTERING STREET -> FLEE INDOORS UNDER SOLID ROOF!
    let threateningHarvester: TriPodAI | null = null;
    const harvStreetWarnDist = this.faction === 'ash_runner' ? 46 : 36;
    for (let i = 0; i < tripods.length; i++) {
      const tp = tripods[i];
      if (!tp.alive || tp.kind !== 'harvester') continue;
      const d = Math.hypot(tp.pos.x - this.pos.x, tp.pos.z - this.pos.z);
      if (d < harvStreetWarnDist || (tp.isBeamLocking() && d < 64)) {
        threateningHarvester = tp;
        break;
      }
    }

    const needShelter =
      thermalSweepImminentOrActive ||
      (threateningHarvester !== null &&
        (this.faction === 'ash_runner' || threateningHarvester.isBeamLocking()));

    if (needShelter) {
      this.aiState = 'flee';
      this.isHijacking = false;
      this.panicLevel = 1.0;

      // Already safely indoors under a roof? Hunker down inside until the Harvester passes!
      if (this.underRoof) {
        this.isCrouching = true;
        if (threateningHarvester) this.facePoint(threateningHarvester.pos, dt * 4);
        this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
        return;
      }

      const sh = this.findNearestShelter(shelters);
      if (sh) {
        const dSh = Math.hypot(sh.center.x - this.pos.x, sh.center.z - this.pos.z);
        if (dSh > 2.4) {
          this.isSprinting = true;
          this.steerToward(sh.center, 5.8, dt, colliders, mapHalfSize, getHeightAt);
        } else {
          this.isCrouching = true;
        }
        this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
        return;
      } else if (threateningHarvester) {
        const away = this._v2
          .subVectors(this.pos, threateningHarvester.pos)
          .setY(0)
          .normalize()
          .multiplyScalar(20)
          .add(this.pos);
        this.isSprinting = true;
        this.steerToward(away, 5.7, dt, colliders, mapHalfSize, getHeightAt);
        this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
        return;
      }
    }

    // 2. IRON CHOIR 4.0s EXTRACTION WINCH HIJACK (Priority when designated!)
    if (this.faction === 'iron_choir' && activeLoudExtractPos && isDesignatedHijacker && !this.hasHijackedExtract) {
      const dEx = Math.hypot(activeLoudExtractPos.x - this.pos.x, activeLoudExtractPos.z - this.pos.z);
      if (dEx <= 3.5) {
        const wasHijacking = this.isHijacking;
        this.isHijacking = true;
        this.isCrouching = true;
        this.activeActionKind = 'hack';
        this.hijackProgress = clamp(this.hijackProgress + dt / 4.0, 0, 1);
        this.activeActionProgress = this.hijackProgress;
        this.facePoint(activeLoudExtractPos, dt * 8);
        if (!wasHijacking) {
          callbacks.onHijackStateChange?.(true, false, this);
          callbacks.onRadioBark?.('INTERCEPT // IRON CHOIR', 'Locking the winch! Cut their tether to Station 14!');
        }
        if (this.hijackProgress >= 1.0) {
          this.hasHijackedExtract = true;
          this.isHijacking = false;
          callbacks.onHijackStateChange?.(false, true, this);
        }
        this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
        return;
      } else {
        this.isHijacking = false;
        this.isSprinting = true;
        this.steerToward(activeLoudExtractPos, 5.5, dt, colliders, mapHalfSize, getHeightAt);
        this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
        return;
      }
    } else {
      this.isHijacking = false;
      if (!activeLoudExtractPos) {
        this.hasHijackedExtract = false;
        this.hijackProgress = 0;
      }
    }

    // 3. SENSE VISIBLE HOSTILE HUMANS & STALKERS (Strict LOS via 25x faster SpatialColliderGrid!)
    this._vEye.set(this.pos.x, this.pos.y + 1.48, this.pos.z);
    let enemyHuman: HumanTarget | null = null;
    let bestHumanDist = this.faction === 'iron_choir' ? 50 : 42;

    for (let i = 0; i < allHumans.length; i++) {
      const h = allHumans[i];
      if (!h.alive || h.faction === this.faction) continue;
      const d = Math.hypot(h.pos.x - this.pos.x, h.pos.z - this.pos.z);
      // Respect player stealth crouch/cover/underRoof sight & acoustic reduction!
      let effectiveRange = h.inCover ? bestHumanDist * 0.62 : h.isCrouching ? bestHumanDist * 0.78 : bestHumanDist;
      if (h.underRoof && !this.underRoof) {
        effectiveRange *= 0.72;
      }
      const audible = d < h.noiseLevel * (h.underRoof !== this.underRoof ? 0.52 : 0.68);
      if (d > effectiveRange && !audible) continue;

      const tgtEye = this._v1.set(h.pos.x, h.pos.y + h.eyeHeight, h.pos.z);
      if (hasLineOfSight(this._vEye, tgtEye, colliders, getHeightAt)) {
        if (d < bestHumanDist) {
          bestHumanDist = d;
          enemyHuman = h;
        }
      }
    }

    let enemyStalker: TriPodAI | null = null;
    if (!enemyHuman) {
      for (let i = 0; i < tripods.length; i++) {
        const tp = tripods[i];
        if (!tp.alive || tp.kind !== 'stalker') continue;
        const d = Math.hypot(tp.pos.x - this.pos.x, tp.pos.z - this.pos.z);
        if (d < 36 && hasLineOfSight(this._vEye, tp.eyeWorldPos, colliders, getHeightAt)) {
          enemyStalker = tp;
          break;
        }
      }
    }

    // 4. ASH-RUNNER FLEE WHEN WOUNDED & CARRYING LOOT
    if (
      this.faction === 'ash_runner' &&
      enemyHuman &&
      this.hp < this.maxHp * 0.36 &&
      this.stolenPack.length >= 2
    ) {
      this.aiState = 'flee';
      this.panicLevel = 0.9;
      this.isSprinting = true;
      const away = this._v2
        .subVectors(this.pos, enemyHuman.pos)
        .setY(0)
        .normalize()
        .multiplyScalar(18)
        .add(this.pos);
      this.steerToward(away, 5.4, dt, colliders, mapHalfSize, getHeightAt);
      this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
      return;
    }

    // 5. ENGAGE ENEMY HUMAN (Role-differentiated combat!)
    if (enemyHuman) {
      if (enemyHuman.faction === 'player') {
        this.trackingPlayerTimer = 1.6;
      }
      this.lastKnownEnemyPos = enemyHuman.pos.clone();
      this.lkpTimer = 8.0;
      const dist = Math.hypot(enemyHuman.pos.x - this.pos.x, enemyHuman.pos.z - this.pos.z);
      this.facePoint(enemyHuman.pos, dt * 10);

      // Compute aim pitch toward target
      const dy = enemyHuman.pos.y + enemyHuman.eyeHeight - (this.pos.y + 1.45);
      this.pitch = clamp(Math.atan2(dy, Math.max(0.5, dist)), -0.6, 0.7);

      if (this.faction === 'iron_choir') {
        // Track whether player is camping same cover spot -> throw flush flare!
        if (enemyHuman.faction === 'player') {
          if (this.targetCampPos.distanceTo(enemyHuman.pos) < 3.2) {
            this.targetCampTimer += dt;
            if (this.targetCampTimer >= 6.2 && this.flushFlareCd <= 0 && dist < 34) {
              this.targetCampTimer = 0;
              this.flushFlareCd = 20;
              this.rig.triggerThrow(0.45);
              callbacks.onThrowFlushFlare?.(this.pos.clone().add(new THREE.Vector3(0, 1.45, 0)), enemyHuman.pos.clone());
              callbacks.onRadioBark?.('INTERCEPT // IRON CHOIR', 'Flush them out — lighting up their cover!');
            }
          } else {
            this.targetCampPos.copy(enemyHuman.pos);
            this.targetCampTimer = 0;
          }
        }

        if (this.squadRole === 'suppressor') {
          // Suppressor: hold disciplined crouched cover & lay 4-5 round bursts!
          this.isAds = true;
          this.isCrouching = dist > 10 && dist < 34;
          if (dist > 28) {
            this.steerToward(enemyHuman.pos, 3.8, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
          } else if (dist < 9) {
            const back = this._v2.subVectors(this.pos, enemyHuman.pos).setY(0).normalize().multiplyScalar(8).add(this.pos);
            this.steerToward(back, 3.1, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
          }
        } else {
          // Flanker: orbit laterally +-60 deg around target to break player cover!
          const toTargetX = (enemyHuman.pos.x - this.pos.x) / Math.max(0.1, dist);
          const toTargetZ = (enemyHuman.pos.z - this.pos.z) / Math.max(0.1, dist);
          const perpX = -toTargetZ * this.flankSide;
          const perpZ = toTargetX * this.flankSide;
          const desiredDist = this.weaponId === 'viper12' ? 11 : 17;
          const radialPush = dist > desiredDist + 3 ? 0.55 : dist < desiredDist - 3 ? -0.45 : 0;
          const flankTarget = this._v2.set(
            this.pos.x + (perpX * 0.85 + toTargetX * radialPush) * 8,
            this.pos.y,
            this.pos.z + (perpZ * 0.85 + toTargetZ * radialPush) * 8
          );
          this.isAds = dist < 24;
          this.steerToward(flankTarget, 4.3, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
        }

        // Fire controlled Iron Choir burst (strict LOS verified!)
        if (this.fireCd <= 0) {
          this.fireRivalWeapon(enemyHuman, colliders, getHeightAt, callbacks.onShoot);
        }
      } else {
        // Ash-Runner: Vulture press when player is vulnerable, else Cover Ambush Peek!
        const playerVulnerable =
          enemyHuman.faction === 'player' &&
          (playerCtx.hpRatio < 0.65 || playerCtx.isReloading || playerCtx.isLooting);
        this.aiState = playerVulnerable ? 'vulture' : 'ambush';

        if (playerVulnerable) {
          this.isAds = dist < 20;
          if (dist > 11) {
            this.steerToward(enemyHuman.pos, 4.5, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
          }
          if (this.fireCd <= 0) {
            this.fireRivalWeapon(enemyHuman, colliders, getHeightAt, callbacks.onShoot);
          }
        } else {
          // Cover Peek Cycle (1.4s peek-fire, 1.5s crouch cover)
          this.peekTimer -= dt;
          if (this.peekTimer <= 0) {
            this.isPeeking = !this.isPeeking;
            this.peekTimer = this.isPeeking ? 1.5 : 1.35;
          }
          if (this.coverSearchCd <= 0) {
            this.coverSearchCd = 0.55;
            this.cachedCoverSpot = this.findLowCoverNear(this.pos, enemyHuman.pos, colliders, 12);
          }
          const coverSpot = this.cachedCoverSpot;
          if (coverSpot && coverSpot.distanceTo(this.pos) > 1.8) {
            this.steerToward(coverSpot, 4.1, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
          } else if (dist > 24) {
            this.steerToward(enemyHuman.pos, 3.6, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
          } else if (dist < 8) {
            const back = this._v2.subVectors(this.pos, enemyHuman.pos).setY(0).normalize().multiplyScalar(8).add(this.pos);
            this.steerToward(back, 3.3, dt, colliders, mapHalfSize, getHeightAt, enemyHuman.pos);
          }

          if (!this.isPeeking) {
            this.isCrouching = true;
          } else {
            this.isAds = true;
            if (this.fireCd <= 0) {
              this.fireRivalWeapon(enemyHuman, colliders, getHeightAt, callbacks.onShoot);
            }
          }
        }
      }

      this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
      return;
    }

    // 6. DEFEND AGAINST STALKER-PROBES (Visible 3-Way PvPvE!)
    if (enemyStalker) {
      this.aiState = 'defend_stalker';
      this.facePoint(enemyStalker.pos, dt * 10);
      this.isAds = true;
      const dist = Math.hypot(enemyStalker.pos.x - this.pos.x, enemyStalker.pos.z - this.pos.z);
      if (dist < 10) {
        const back = this._v2.subVectors(this.pos, enemyStalker.pos).setY(0).normalize().multiplyScalar(8).add(this.pos);
        this.steerToward(back, 3.4, dt, colliders, mapHalfSize, getHeightAt, enemyStalker.pos);
      }
      if (this.fireCd <= 0) {
        this.fireRivalWeapon(enemyStalker, colliders, getHeightAt, callbacks.onShoot);
      }
      this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
      return;
    }

    // 7. NON-COMBAT NEIGHBORHOOD ECOLOGY (LKP, Flares, Supply Drop / Distress Cache / Extract Contest, Scavenge, Garrison)
    if (this.lastKnownEnemyPos) {
      const dLkp = Math.hypot(this.lastKnownEnemyPos.x - this.pos.x, this.lastKnownEnemyPos.z - this.pos.z);
      if (dLkp > 3.2) {
        this.steerToward(this.lastKnownEnemyPos, 3.7, dt, colliders, mapHalfSize, getHeightAt);
      } else {
        this.lastKnownEnemyPos = null;
      }
    } else if (flares.length > 0 && this.pos.distanceTo(flares[0].pos) < 38) {
      const dFl = this.pos.distanceTo(flares[0].pos);
      if (dFl > 5.0) {
        this.steerToward(flares[0].pos, 3.5, dt, colliders, mapHalfSize, getHeightAt);
      }
    } else if (
      supplyDropPos &&
      this.pos.distanceTo(supplyDropPos) < (this.faction === 'iron_choir' ? 165 : 92) &&
      this.pos.distanceTo(supplyDropPos) > 6.0
    ) {
      // Iron Choir squads & nearby Ash-Runners march to contest active Supply Pod Drop!
      this.steerToward(
        supplyDropPos,
        this.faction === 'iron_choir' ? 4.4 : 4.0,
        dt,
        colliders,
        mapHalfSize,
        getHeightAt
      );
    } else if (
      distressCachePos &&
      this.pos.distanceTo(distressCachePos) < (this.faction === 'iron_choir' ? 95 : 85) &&
      this.pos.distanceTo(distressCachePos) > 6.5
    ) {
      // Nearby neighborhood scavengers / patrols converge on newly broadcast Distress Caches!
      this.steerToward(
        distressCachePos,
        this.faction === 'iron_choir' ? 4.1 : 3.8,
        dt,
        colliders,
        mapHalfSize,
        getHeightAt
      );
    } else if (
      this.faction === 'iron_choir' &&
      activeLoudExtractPos &&
      Math.hypot(activeLoudExtractPos.x - this.pos.x, activeLoudExtractPos.z - this.pos.z) < 210
    ) {
      // Non-hijacker Iron Choir squadmates converge across neighborhoods to contest active extraction!
      const dEx = Math.hypot(activeLoudExtractPos.x - this.pos.x, activeLoudExtractPos.z - this.pos.z);
      if (dEx > 12) {
        this.steerToward(activeLoudExtractPos, 4.7, dt, colliders, mapHalfSize, getHeightAt);
      }
    } else if (this.faction === 'ash_runner') {
      // Ash-Runner Neighborhood House/Clinic Scavenging State (crouch & channel 2.4s loot!)
      this.aiState = 'scavenge';
      let nearestCrate: LootContainer | null = null;
      let minScore = 66;
      for (let i = 0; i < containers.length; i++) {
        const c = containers[i];
        if (c.opened || c.isObjective || c.items.length === 0) continue;
        const dMe = Math.hypot(c.pos.x - this.pos.x, c.pos.z - this.pos.z);
        if (dMe > 62) continue;
        const dDist = Math.hypot(c.pos.x - this.districtAnchor.x, c.pos.z - this.districtAnchor.z);
        if (dDist > this.districtRadius + 30) continue;
        // Prefer crates inside our neighborhood block
        const effScore = dMe + dDist * 0.15;
        if (effScore < minScore) {
          minScore = effScore;
          nearestCrate = c;
        }
      }
      if (nearestCrate) {
        const dCrate = Math.hypot(nearestCrate.pos.x - this.pos.x, nearestCrate.pos.z - this.pos.z);
        if (dCrate > 2.2) {
          this.scavengeTimer = 0;
          this.scavengeCrateId = null;
          this.steerToward(nearestCrate.pos, 3.7, dt, colliders, mapHalfSize, getHeightAt);
        } else {
          this.isCrouching = true;
          this.facePoint(nearestCrate.pos, dt * 8);
          if (this.scavengeCrateId !== nearestCrate.id) {
            this.scavengeCrateId = nearestCrate.id;
            this.scavengeTimer = 0;
          }
          this.scavengeTimer += dt;
          this.activeActionKind = 'search';
          this.activeActionProgress = clamp(this.scavengeTimer / 2.4, 0, 1);
          if (this.scavengeTimer >= 2.4) {
            this.scavengeTimer = 0;
            const stolen = nearestCrate.items.shift();
            if (stolen) {
              this.stolenPack.push(stolen);
              if (nearestCrate.items.length === 0) nearestCrate.opened = true;
              callbacks.onLootStolen(nearestCrate, this.faction);
            }
          }
        }
      } else {
        this.runPatrol(dt, colliders, mapHalfSize, getHeightAt);
      }
    } else {
      // Iron Choir disciplined perimeter patrol around assigned armory / FOB / university district
      this.runPatrol(dt, colliders, mapHalfSize, getHeightAt);
    }

    this.syncRig(dt, timeSec, prevX, prevZ, getHeightAt, colliders);
  }

  private runPatrol(
    dt: number,
    colliders: WorldCollider[],
    mapHalfSize: number,
    getHeightAt: (x: number, z: number) => number
  ): void {
    this.aiState = 'patrol';
    const dPt = Math.hypot(this.patrolTarget.x - this.pos.x, this.patrolTarget.z - this.pos.z);
    if (dPt < 2.6) {
      this.patrolWait -= dt;
      if (this.patrolWait <= 0) {
        this.patrolWait = 2.4 + Math.random() * 2.8;
        const ang = Math.random() * Math.PI * 2;
        const maxR = clamp(this.districtRadius * 0.72, 12, 32);
        const rad = 8 + Math.random() * Math.max(6, maxR - 8);
        const limit = mapHalfSize - 8;
        this.patrolTarget.set(
          clamp(this.districtAnchor.x + Math.cos(ang) * rad, -limit, limit),
          this.pos.y,
          clamp(this.districtAnchor.z + Math.sin(ang) * rad, -limit, limit)
        );
      }
    } else {
      this.steerToward(this.patrolTarget, this.faction === 'iron_choir' ? 3.0 : 2.9, dt, colliders, mapHalfSize, getHeightAt);
    }
  }

  private fireRivalWeapon(
    target: HumanTarget | TriPodAI,
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    onShoot: (
      shooter: RivalSquadAI,
      from: THREE.Vector3,
      to: THREE.Vector3,
      target: HumanTarget | TriPodAI,
      weaponId: WeaponId
    ) => void
  ): void {
    const muzzle = this.getMuzzleWorldPos(this._vMuzzle);
    const targetPt =
      target instanceof TriPodAI
        ? target.eyeWorldPos.clone()
        : new THREE.Vector3(target.pos.x, target.pos.y + (target.isCrouching ? 0.72 : 1.15), target.pos.z);

    // Final strict LOS verify from actual muzzle before firing (P1-3!)
    if (!hasLineOfSight(muzzle, targetPt, colliders, getHeightAt)) {
      this.fireCd = 0.25;
      return;
    }

    if (this.weaponId === 'm24') {
      this.fireCd = 1.05;
    } else if (this.weaponId === 'viper12') {
      this.fireCd = 1.18;
    } else {
      const burstSize = this.faction === 'iron_choir' ? 4 : 3;
      this.burstLeft = this.burstLeft > 0 ? this.burstLeft - 1 : burstSize - 1;
      this.fireCd = this.burstLeft > 0 ? 0.16 : this.faction === 'iron_choir' ? 1.1 : 1.55;
    }

    this.noiseLevel = 68;
    this.lastLoudShotAge = 0;
    this.rig.triggerFireRecoil(0.08, 0.14, this.weaponId === 'viper12');
    onShoot(this, muzzle.clone(), targetPt, target, this.weaponId);
  }

  private syncRig(
    dt: number,
    timeSec: number,
    prevX: number,
    prevZ: number,
    getHeightAt: (x: number, z: number) => number,
    colliders: WorldCollider[]
  ): void {
    this.velX = (this.pos.x - prevX) / Math.max(0.0001, dt);
    this.velZ = (this.pos.z - prevZ) / Math.max(0.0001, dt);
    const speed = Math.hypot(this.velX, this.velZ);
    if (speed > 0.4) {
      this.noiseLevel = Math.max(this.noiseLevel, this.isSprinting ? 48 : this.isCrouching ? 12 : 24);
    }
    this.eyeHeight = this.isCrouching ? 0.94 : 1.54;
    this.underRoof = isUnderRoof(this.pos, colliders);
    this.inCover = this.isCrouching;

    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI;

    // Skip expensive 24-bone IK when SkinnedMesh is distance-culled (> 105m) while preserving live macro patrol!
    if (this.isCulledFar) return;

    const combatAlert =
      this.isAds ||
      this.lastKnownEnemyPos !== null ||
      this.trackingPlayerTimer > 0 ||
      this.aiState === 'ambush' ||
      this.aiState === 'vulture' ||
      this.aiState === 'defend_stalker';

    this.rig.update({
      dt,
      timeSec,
      velX: this.velX,
      velZ: this.velZ,
      yaw: this.yaw,
      pitch: this.pitch,
      isMoving: speed > 0.25,
      isSprinting: this.isSprinting && speed > 3.5,
      isCrouching: this.isCrouching,
      isInCover: this.inCover,
      isAds: this.isAds,
      actionKind: this.activeActionKind,
      actionProgress: this.activeActionProgress,
      hpRatio: this.hp / Math.max(1, this.maxHp),
      alive: true,
      groundHeightAt: getHeightAt,
      panicLevel: this.panicLevel,
      isCombatAlert: combatAlert,
    });
  }

  dispose(scene: THREE.Scene): void {
    this.rig.dispose();
    // Explicitly dispose SkinnedMesh skeleton boneTextures (fixes Gate 7 / P1-1 texture leak!)
    this.model.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton) {
        sm.skeleton.dispose();
      }
    });
    for (const g of this.ownedGeometries) {
      g.dispose();
    }
    this.ownedGeometries.length = 0;
    this.weaponVisualMesh = null;
    scene.remove(this.root);
    this.root.clear();
  }
}
