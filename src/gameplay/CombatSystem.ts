import * as THREE from 'three';
import { audioManager } from '../audio/AudioManager';
import { saveManager } from '../core/SaveManager';
import { WEAPONS } from '../data/weapons';
import { PlayerController } from '../entities/PlayerController';
import { RivalSquadAI } from '../entities/RivalSquadAI';
import { HumanTarget, TriPodAI, TriPodWeakpointKind } from '../entities/TriPodAI';
import { LootContainer, WorldCollider } from '../rendering/MapBuilder';
import { CombatVFX, ImpactSurface } from '../rendering/CombatVFX';
import { FactionId, WeaponDef, WeaponId } from '../types/game';
import { hasLineOfSight, raycastWorld } from './PhysicsHelper';

export type HitmarkerKind = 'none' | 'normal' | 'crit' | 'kill' | 'armor';

export interface ShotFeedback {
  hit: boolean;
  crit: boolean;
  armorHit: boolean;
  armorBroken: boolean;
  killed: boolean;
  hitmarkerKind: HitmarkerKind;
  killedLabel?: string;
  eventToast?: string;
}

const UP_VEC = new THREE.Vector3(0, 1, 0);
const RIGHT_FALLBACK = new THREE.Vector3(1, 0, 0);

// Reusable scratch vectors to minimize per-shot GC churn alongside zero-alloc SpatialColliderGrid
const _coneRight = new THREE.Vector3();
const _coneUp = new THREE.Vector3();
const _aimCamPos = new THREE.Vector3();
const _aimCamDir = new THREE.Vector3();
const _scratchHead = new THREE.Vector3();
const _scratchBody = new THREE.Vector3();
const _scratchTo = new THREE.Vector3();
const _scratchBestDir = new THREE.Vector3();
const _scratchPelletDir = new THREE.Vector3();

function sampleConeDirection(
  baseDir: THREE.Vector3,
  spreadRad: number,
  out: THREE.Vector3
): THREE.Vector3 {
  if (spreadRad <= 1e-5) {
    return out.copy(baseDir);
  }
  const ref = Math.abs(baseDir.y) > 0.96 ? RIGHT_FALLBACK : UP_VEC;
  _coneRight.crossVectors(baseDir, ref).normalize();
  _coneUp.crossVectors(_coneRight, baseDir).normalize();
  const angle = Math.random() * Math.PI * 2;
  const radius = Math.sqrt(Math.random()) * spreadRad;
  return out
    .copy(baseDir)
    .addScaledVector(_coneRight, Math.cos(angle) * radius)
    .addScaledVector(_coneUp, Math.sin(angle) * radius)
    .normalize();
}

export class CombatSystem {
  /** Open-world engagement range supporting 260m Harvester weakpoint shots across avenues & craters. */
  static getEffectiveRange(def: WeaponDef): number {
    if (def.id === 'xr9') return Math.max(def.range, 260);
    if (def.id === 'm24') return Math.max(def.range, 240);
    if (def.id === 'k47') return Math.max(def.range, 135);
    return def.range;
  }

  static raySphereDist(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    center: THREE.Vector3,
    radius: number,
    maxDist: number
  ): number | null {
    const ocX = origin.x - center.x;
    const ocY = origin.y - center.y;
    const ocZ = origin.z - center.z;
    const b = ocX * dir.x + ocY * dir.y + ocZ * dir.z;
    const c = ocX * ocX + ocY * ocY + ocZ * ocZ - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const sqrtD = Math.sqrt(disc);
    const t = -b - sqrtD;
    if (t >= 0 && t <= maxDist) return t;
    const t2 = -b + sqrtD;
    if (t < 0 && t2 >= 0 && t2 <= maxDist) return 0.05;
    return null;
  }

  /**
   * True camera-center convergence raycast against BOTH world geometry/terrain AND enemy hitboxes/weakpoints
   * (eliminates right-shoulder TPS parallax misses at close/mid range — fixes P0-6!).
   */
  static resolveCameraAimPoint(
    camera: THREE.PerspectiveCamera,
    maxRange: number,
    colliders: WorldCollider[],
    rivals: RivalSquadAI[],
    tripods: TriPodAI[],
    getHeightAt: (x: number, z: number) => number
  ): THREE.Vector3 {
    _aimCamPos.copy(camera.position);
    _aimCamDir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();

    const worldHit = raycastWorld(_aimCamPos, _aimCamDir, maxRange, colliders, getHeightAt);
    let bestDist = worldHit ? worldHit.distance : maxRange;

    // Test alive Rivals (head + torso)
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (!r.alive) continue;
      const headY = r.pos.y + (r.isCrouching ? 1.02 : 1.56);
      const bodyY = r.pos.y + (r.isCrouching ? 0.65 : 1.04);
      const tH = this.raySphereDist(_aimCamPos, _aimCamDir, _scratchHead.set(r.pos.x, headY, r.pos.z), 0.32, bestDist);
      if (tH !== null && tH < bestDist) bestDist = tH;
      const tB = this.raySphereDist(_aimCamPos, _aimCamDir, _scratchBody.set(r.pos.x, bodyY, r.pos.z), 0.52, bestDist);
      if (tB !== null && tB < bestDist) bestDist = tB;
    }

    // Test alive TriPods (weakpoints + hull, out to 260m for Harvesters!)
    for (let i = 0; i < tripods.length; i++) {
      const tp = tripods[i];
      if (!tp.alive) continue;
      const radii = tp.getWeakpointRadii();
      const tEye = this.raySphereDist(_aimCamPos, _aimCamDir, tp.eyeWorldPos, radii.eye, bestDist);
      if (tEye !== null && tEye < bestDist) bestDist = tEye;
      const tVent = this.raySphereDist(_aimCamPos, _aimCamDir, tp.ventWorldPos, radii.vent, bestDist);
      if (tVent !== null && tVent < bestDist) bestDist = tVent;
      for (let k = 0; k < tp.kneeWorldPositions.length; k++) {
        const tKnee = this.raySphereDist(_aimCamPos, _aimCamDir, tp.kneeWorldPositions[k], radii.knee, bestDist);
        if (tKnee !== null && tKnee < bestDist) bestDist = tKnee;
      }
      const tHull = this.raySphereDist(_aimCamPos, _aimCamDir, tp.hullWorldPos, radii.hull, bestDist);
      if (tHull !== null && tHull < bestDist) bestDist = tHull;
    }

    // Clamp minimum focal distance so muzzle never shoots backward when hugging cover
    const safeDist = Math.max(3.2, bestDist);
    return new THREE.Vector3().copy(_aimCamPos).addScaledVector(_aimCamDir, safeDist);
  }

  /**
   * Layer 3 Touch Aim Assist: Micro Bullet Magnetism (max 1.5 deg standard / 0.85 deg subtle).
   */
  private static applyTouchMagnetism(
    muzzle: THREE.Vector3,
    baseDir: THREE.Vector3,
    rivals: RivalSquadAI[],
    tripods: TriPodAI[],
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    save: typeof saveManager,
    isTouch: boolean
  ): THREE.Vector3 {
    const mode = save.get().settings.aimAssist;
    if (!isTouch || mode === 'off') return baseDir;

    const searchCos = Math.cos(((mode === 'standard' ? 2.4 : 1.5) * Math.PI) / 180);
    const maxBendRad = ((mode === 'standard' ? 1.5 : 0.85) * Math.PI) / 180;

    let bestDot = searchCos;
    let hasBest = false;

    const checkPoint = (pt: THREE.Vector3, maxD: number) => {
      _scratchTo.subVectors(pt, muzzle);
      const d = _scratchTo.length();
      if (d < 2.0 || d > maxD) return;
      _scratchTo.multiplyScalar(1 / d);
      const dot = _scratchTo.dot(baseDir);
      if (dot > bestDot) {
        if (hasLineOfSight(muzzle, pt, colliders, getHeightAt)) {
          bestDot = dot;
          _scratchBestDir.copy(_scratchTo);
          hasBest = true;
        }
      }
    };

    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (!r.alive) continue;
      checkPoint(_scratchBody.set(r.pos.x, r.pos.y + (r.isCrouching ? 0.72 : 1.15), r.pos.z), 115);
      checkPoint(_scratchHead.set(r.pos.x, r.pos.y + (r.isCrouching ? 1.02 : 1.56), r.pos.z), 115);
    }
    for (let i = 0; i < tripods.length; i++) {
      const tp = tripods[i];
      if (!tp.alive) continue;
      const maxTpDist = tp.kind === 'harvester' ? 260 : 140;
      checkPoint(tp.eyeWorldPos, maxTpDist);
      checkPoint(tp.ventWorldPos, maxTpDist);
    }

    if (!hasBest) return baseDir;
    const ang = Math.acos(Math.max(-1, Math.min(1, bestDot)));
    if (ang <= 1e-4) return baseDir;
    const blend = Math.min(1, maxBendRad / ang);
    return baseDir.clone().lerp(_scratchBestDir, blend).normalize();
  }

  static executePlayerShot(
    def: WeaponDef,
    noiseRadius: number,
    player: PlayerController,
    camera: THREE.PerspectiveCamera,
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    rivals: RivalSquadAI[],
    tripods: TriPodAI[],
    combatVfx: CombatVFX,
    audio: typeof audioManager,
    save: typeof saveManager,
    isTouch: boolean,
    onRivalKilled: (r: RivalSquadAI, killerFaction: FactionId) => void,
    onTriPodKilled: (tp: TriPodAI, killerFaction: FactionId) => void,
    onNoiseEmit?: (pos: THREE.Vector3, radius: number, kind: 'gun') => void
  ): ShotFeedback {
    audio.playSfx(def.sfxKey, 0.92, 0.05);

    const effRange = this.getEffectiveRange(def);
    const muzzle = player.getMuzzlePosition(colliders);
    const ejectPos = player.getEjectPosition();
    const aimPoint = this.resolveCameraAimPoint(camera, effRange, colliders, rivals, tripods, getHeightAt);
    let baseDir = aimPoint.sub(muzzle).normalize();

    // Prevent extreme angle flip if aimPoint sits right beside muzzle
    const camFwd = _aimCamDir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    if (baseDir.dot(camFwd) < 0.4) {
      baseDir.copy(camFwd);
    }

    baseDir = this.applyTouchMagnetism(muzzle, baseDir, rivals, tripods, colliders, getHeightAt, save, isTouch);

    // 3D Muzzle Flash + Ejected Brass Casing once per shot!
    combatVfx.spawnMuzzleFlash(muzzle, baseDir, def.id);
    const rightDir = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    combatVfx.spawnBrassCasing(ejectPos, rightDir, UP_VEC, def.id);

    const spreadRad = player.getCurrentSpreadRad();
    // P1-8 fix: Armory Lv3 +15% bonus applies strictly to weakpoints & crits!
    const critBonus = save.get().upgrades.armory >= 3 ? 1.15 : 1.0;

    let anyHit = false;
    let anyCrit = false;
    let anyArmorHit = false;
    let anyArmorBroken = false;
    let anyKill = false;
    let killedLabel: string | undefined;
    let eventToast: string | undefined;

    const tracerColor = def.id === 'xr9' ? 0x5eeeff : def.id === 'm24' ? 0xffe296 : 0xffcb6b;

    for (let p = 0; p < def.pellets; p++) {
      const dir = sampleConeDirection(baseDir, spreadRad, _scratchPelletDir);

      const worldHit = raycastWorld(muzzle, dir, effRange, colliders, getHeightAt);
      let bestDist = worldHit ? worldHit.distance : effRange;

      type PelletHit =
        | { kind: 'rival'; r: RivalSquadAI; crit: boolean; pt: THREE.Vector3; normal: THREE.Vector3 }
        | {
            kind: 'tripod';
            tp: TriPodAI;
            wp: TriPodWeakpointKind;
            kneeIdx: number;
            pt: THREE.Vector3;
            normal: THREE.Vector3;
          };
      let hitTarget: PelletHit | null = null;

      // 1. Test Rival Humans (Headshot priority!)
      for (let i = 0; i < rivals.length; i++) {
        const r = rivals[i];
        if (!r.alive) continue;
        _scratchHead.set(r.pos.x, r.pos.y + (r.isCrouching ? 1.02 : 1.56), r.pos.z);
        _scratchBody.set(r.pos.x, r.pos.y + (r.isCrouching ? 0.65 : 1.04), r.pos.z);

        const tHead = this.raySphereDist(muzzle, dir, _scratchHead, 0.30, bestDist);
        if (tHead !== null && tHead < bestDist) {
          bestDist = tHead;
          const pt = muzzle.clone().addScaledVector(dir, tHead);
          hitTarget = { kind: 'rival', r, crit: true, pt, normal: pt.clone().sub(_scratchHead).normalize() };
          continue;
        }
        const tBody = this.raySphereDist(muzzle, dir, _scratchBody, 0.48, bestDist);
        if (tBody !== null && tBody < bestDist) {
          bestDist = tBody;
          const pt = muzzle.clone().addScaledVector(dir, tBody);
          hitTarget = { kind: 'rival', r, crit: false, pt, normal: pt.clone().sub(_scratchBody).normalize() };
        }
      }

      // 2. Test TriPods: Weakpoints (Eye, Vent, Knees) tested with priority so hullR NEVER swallows them (fixes P1-3!)
      for (let i = 0; i < tripods.length; i++) {
        const tp = tripods[i];
        if (!tp.alive) continue;
        const radii = tp.getWeakpointRadii();

        let wpHitDist = bestDist;
        let wpHit: PelletHit | null = null;

        const tEye = this.raySphereDist(muzzle, dir, tp.eyeWorldPos, radii.eye, wpHitDist);
        if (tEye !== null && tEye < wpHitDist) {
          wpHitDist = tEye;
          const pt = muzzle.clone().addScaledVector(dir, tEye);
          wpHit = { kind: 'tripod', tp, wp: 'eye', kneeIdx: -1, pt, normal: pt.clone().sub(tp.eyeWorldPos).normalize() };
        }

        const tVent = this.raySphereDist(muzzle, dir, tp.ventWorldPos, radii.vent, wpHitDist);
        if (tVent !== null && tVent < wpHitDist) {
          wpHitDist = tVent;
          const pt = muzzle.clone().addScaledVector(dir, tVent);
          wpHit = { kind: 'tripod', tp, wp: 'vent', kneeIdx: -1, pt, normal: pt.clone().sub(tp.ventWorldPos).normalize() };
        }

        for (let k = 0; k < tp.kneeWorldPositions.length; k++) {
          const kp = tp.kneeWorldPositions[k];
          const tKnee = this.raySphereDist(muzzle, dir, kp, radii.knee, wpHitDist);
          if (tKnee !== null && tKnee < wpHitDist) {
            wpHitDist = tKnee;
            const pt = muzzle.clone().addScaledVector(dir, tKnee);
            wpHit = { kind: 'tripod', tp, wp: 'knee', kneeIdx: k, pt, normal: pt.clone().sub(kp).normalize() };
          }
        }

        if (wpHit) {
          bestDist = wpHitDist;
          hitTarget = wpHit;
        } else {
          const tHull = this.raySphereDist(muzzle, dir, tp.hullWorldPos, radii.hull, bestDist);
          if (tHull !== null && tHull < bestDist) {
            bestDist = tHull;
            const pt = muzzle.clone().addScaledVector(dir, tHull);
            hitTarget = {
              kind: 'tripod',
              tp,
              wp: 'hull',
              kneeIdx: -1,
              pt,
              normal: pt.clone().sub(tp.hullWorldPos).normalize(),
            };
          }
        }
      }

      const endPoint = muzzle.clone().addScaledVector(dir, bestDist);
      combatVfx.spawnTracer(muzzle, endPoint, tracerColor, def.id === 'xr9');

      if (hitTarget?.kind === 'rival') {
        anyHit = true;
        const headMult = def.id === 'm9s' ? 2.2 : 1.9;
        const dmg = def.damage * (hitTarget.crit ? headMult * critBonus : 1.0);
        if (hitTarget.crit) anyCrit = true;

        const res = hitTarget.r.applyDetailedDamage(
          dmg,
          def.armorPen,
          'Player',
          player.pos,
          hitTarget.crit,
          'player'
        );
        if (res.armorHit) anyArmorHit = true;
        if (res.armorBroken) anyArmorBroken = true;

        const surf: ImpactSurface = res.armorBroken ? 'carapace' : res.armorHit ? 'metal' : 'flesh';
        combatVfx.spawnImpact(hitTarget.pt, hitTarget.normal, surf);

        if (res.armorBroken) {
          audio.playSynthCue('armor_break', 0.85);
          eventToast = 'IRON CHOIR ARMOR SHATTERED';
        } else {
          audio.playSfx(res.armorHit ? 'hit_metal' : 'hit_flesh', hitTarget.crit ? 0.85 : 0.68);
        }

        if (res.killed) {
          anyKill = true;
          killedLabel =
            hitTarget.r.faction === 'iron_choir'
              ? 'Iron Choir Raider Eliminated'
              : 'Ash-Runner Eliminated';
          audio.playSynthCue('kill_chime', 0.72);
          onRivalKilled(hitTarget.r, 'player');
        }
      } else if (hitTarget?.kind === 'tripod') {
        anyHit = true;
        const wasAlive = hitTarget.tp.alive;
        const isWeakpoint = hitTarget.wp !== 'hull';
        const res = hitTarget.tp.applyHitDamage(
          hitTarget.pt,
          def.damage * (isWeakpoint ? critBonus : 1.0),
          def.armorPen,
          hitTarget.wp,
          hitTarget.kneeIdx
        );
        if (res.isCrit) anyCrit = true;
        combatVfx.spawnImpact(hitTarget.pt, hitTarget.normal, res.isCrit ? 'carapace' : 'metal');
        audio.playSfx('hit_metal', res.isCrit ? 0.96 : 0.62);

        if (res.interruptedBeam) {
          eventToast = 'OCULAR INTERRUPT — HARVESTER VENTS EXPOSED!';
          audio.playSynthCue('armor_break', 0.95);
        } else if (res.interruptedShriek) {
          eventToast = 'TELEMETRY SHRIEK INTERRUPTED!';
          audio.playSynthCue('armor_break', 0.85);
        } else if (res.crippledKnee) {
          eventToast = 'HYDRAULIC KNEE CRIPPLED — STRIDE SLOWED!';
          audio.playSynthCue('armor_break', 0.88);
        }

        if (wasAlive && !hitTarget.tp.alive) {
          anyKill = true;
          killedLabel =
            hitTarget.tp.kind === 'harvester'
              ? hitTarget.tp.isBoss
                ? 'APEX HARVESTER SOVEREIGN-01 DESTROYED!'
                : 'HARVESTER TRIPOD DESTROYED'
              : 'STALKER-PROBE DESTROYED';
          audio.playSynthCue('kill_chime', 0.92);
          onTriPodKilled(hitTarget.tp, 'player');
        }
      } else if (worldHit) {
        const normal = worldHit.normal ?? UP_VEC;
        const surf: ImpactSurface = worldHit.isGround
          ? 'earth'
          : worldHit.collider?.isLowCover
          ? 'metal'
          : 'concrete';
        combatVfx.spawnImpact(worldHit.point, normal, surf);
      }
    }

    // Broadcast gunshot acoustics to TriPods: nearest Harvester gets 175m+ macro pull while sibling Harvester holds its sector!
    let nearestHarv: TriPodAI | null = null;
    let nearestHarvDist = Infinity;
    for (let i = 0; i < tripods.length; i++) {
      const tp = tripods[i];
      if (!tp.alive || tp.kind !== 'harvester') continue;
      const d = Math.hypot(tp.pos.x - player.pos.x, tp.pos.z - player.pos.z);
      if (d < nearestHarvDist) {
        nearestHarvDist = d;
        nearestHarv = tp;
      }
    }
    const roofMuffle = player.underRoof ? (def.id === 'm9s' ? 0.58 : 0.85) : 1.0;
    const effectiveGunRadius = noiseRadius * roofMuffle;
    for (let i = 0; i < tripods.length; i++) {
      const tp = tripods[i];
      const allowMacro = tp.kind !== 'harvester' || tp === nearestHarv;
      tp.alertToNoise(player.pos, effectiveGunRadius, def.id === 'm9s' ? 8 : 34, true, allowMacro);
    }
    onNoiseEmit?.(player.pos, effectiveGunRadius, 'gun');

    const hitmarkerKind: HitmarkerKind = anyKill
      ? 'kill'
      : anyCrit
      ? 'crit'
      : anyArmorHit || anyArmorBroken
      ? 'armor'
      : anyHit
      ? 'normal'
      : 'none';

    return {
      hit: anyHit,
      crit: anyCrit,
      armorHit: anyArmorHit,
      armorBroken: anyArmorBroken,
      killed: anyKill,
      hitmarkerKind,
      killedLabel,
      eventToast,
    };
  }

  /**
   * Resolves a real 3-way PvPvE shot fired by a Rival (Ash-Runner or Iron Choir) against
   * Player, another Rival, or a Stalker-Probe with real tracers, muzzle flashes, brass & impacts!
   */
  static executeRivalShot(
    shooter: RivalSquadAI,
    from: THREE.Vector3,
    targetPt: THREE.Vector3,
    intendedTarget: HumanTarget | TriPodAI,
    weaponId: WeaponId,
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    combatVfx: CombatVFX,
    onRivalKilled: (r: RivalSquadAI, killerFaction: FactionId) => void,
    onTriPodKilled: (tp: TriPodAI, killerFaction: FactionId) => void
  ): { hitPlayer: boolean } {
    const def = WEAPONS[weaponId];
    const baseDir = targetPt.clone().sub(from).normalize();
    const spreadRad = shooter.faction === 'iron_choir' ? 0.048 : 0.072;
    const pellets = weaponId === 'viper12' ? 4 : 1;

    combatVfx.spawnMuzzleFlash(from, baseDir, weaponId);
    const rightDir = new THREE.Vector3(Math.cos(shooter.yaw), 0, -Math.sin(shooter.yaw));
    combatVfx.spawnBrassCasing(shooter.getEjectWorldPos(), rightDir, UP_VEC, weaponId);

    let hitPlayer = false;
    const tracerCol = shooter.faction === 'iron_choir' ? 0xff6238 : 0xffbe64;

    for (let p = 0; p < pellets; p++) {
      const dir = sampleConeDirection(baseDir, spreadRad, new THREE.Vector3());
      const worldHit = raycastWorld(from, dir, 90, colliders, getHeightAt);
      const maxD = worldHit ? worldHit.distance : 90;

      let hitEntity = false;
      let hitPt = worldHit ? worldHit.point.clone() : from.clone().addScaledVector(dir, maxD);
      let hitNormal = worldHit?.normal ?? UP_VEC;

      if (intendedTarget instanceof TriPodAI) {
        if (intendedTarget.alive) {
          const radii = intendedTarget.getWeakpointRadii();
          const tHull = this.raySphereDist(from, dir, intendedTarget.hullWorldPos, radii.hull * 1.1, maxD);
          if (tHull !== null) {
            hitEntity = true;
            hitPt = from.clone().addScaledVector(dir, tHull);
            hitNormal = hitPt.clone().sub(intendedTarget.hullWorldPos).normalize();
            const wasAlive = intendedTarget.alive;
            intendedTarget.applyHitDamage(hitPt, weaponId === 'm24' ? 32 : 18, def.armorPen, undefined, -1, false);
            combatVfx.spawnImpact(hitPt, hitNormal, 'carapace');
            if (wasAlive && !intendedTarget.alive) {
              // Fixes P0-10: Rival killing a Stalker STILL drops its optic lens!
              onTriPodKilled(intendedTarget, shooter.faction);
            }
          }
        }
      } else if (intendedTarget.alive) {
        const tgtCenter = new THREE.Vector3(
          intendedTarget.pos.x,
          intendedTarget.pos.y + (intendedTarget.isCrouching ? 0.68 : 1.08),
          intendedTarget.pos.z
        );
        // Slightly generous hit sphere against moving targets, zero wall-clip hits
        const hitRadius = intendedTarget.faction === 'player' ? (intendedTarget.inCover ? 0.36 : 0.56) : 0.54;
        const tHit = this.raySphereDist(from, dir, tgtCenter, hitRadius, maxD);
        if (tHit !== null) {
          hitEntity = true;
          hitPt = from.clone().addScaledVector(dir, tHit);
          hitNormal = hitPt.clone().sub(tgtCenter).normalize();
          const dmg =
            shooter.faction === 'iron_choir'
              ? weaponId === 'm24'
                ? 22
                : weaponId === 'viper12'
                ? 7.5
                : 12
              : weaponId === 'viper12'
              ? 6
              : 8.5;
          const srcLabel =
            shooter.faction === 'iron_choir' ? 'Killed by Iron Choir Raider' : 'Killed by Ash-Runner';
          const ap = shooter.faction === 'iron_choir' ? 0.38 : 0.2;
          const bleedCh = shooter.faction === 'iron_choir' ? 0.24 : 0.14;

          if (intendedTarget instanceof RivalSquadAI) {
            const res = intendedTarget.applyDetailedDamage(dmg, ap, srcLabel, shooter.pos, false, shooter.faction);
            combatVfx.spawnImpact(hitPt, hitNormal, res.armorHit ? 'metal' : 'flesh');
            if (res.killed) {
              onRivalKilled(intendedTarget, shooter.faction);
            }
          } else {
            intendedTarget.applyDamage(dmg, ap, bleedCh, srcLabel, shooter.pos, weaponId === 'm24');
            combatVfx.spawnImpact(hitPt, hitNormal, 'flesh');
            if (intendedTarget.faction === 'player') hitPlayer = true;
          }
        }
      }

      combatVfx.spawnTracer(from, hitPt, tracerCol, false);

      if (!hitEntity && worldHit) {
        const surf: ImpactSurface = worldHit.isGround
          ? 'earth'
          : worldHit.collider?.isLowCover
          ? 'metal'
          : 'concrete';
        combatVfx.spawnImpact(worldHit.point, hitNormal, surf);
      }
    }

    return { hitPlayer };
  }

  /**
   * Detonates an EMP Arc Charge with proper LOS/wall raycast check (fixes P2-6 — never pops blindly through walls!).
   */
  static detonateEmp(
    origin: THREE.Vector3,
    aimDir: THREE.Vector3,
    colliders: WorldCollider[],
    getHeightAt: (x: number, z: number) => number,
    tripods: TriPodAI[],
    rivals: RivalSquadAI[],
    combatVfx: CombatVFX,
    onRivalKilled: (r: RivalSquadAI, killerFaction: FactionId) => void
  ): { empPos: THREE.Vector3; stunnedCount: number; rivalsHit: number } {
    const flatDir = new THREE.Vector3(aimDir.x, aimDir.y * 0.25, aimDir.z).normalize();
    const wallHit = raycastWorld(origin, flatDir, 9.5, colliders, getHeightAt);
    const throwDist = wallHit ? Math.max(1.2, wallHit.distance - 0.55) : 9.0;
    const empPos = origin.clone().addScaledVector(flatDir, throwDist);
    empPos.y = getHeightAt(empPos.x, empPos.z) + 0.55;

    const empRadius = 17.5;
    combatVfx.spawnEmpBlast(empPos, empRadius);

    let stunnedCount = 0;
    for (let i = 0; i < tripods.length; i++) {
      const tp = tripods[i];
      if (!tp.alive) continue;
      const checkPt = tp.kind === 'harvester' ? tp.hullWorldPos : tp.eyeWorldPos;
      // Harvesters are tall enough that EMP arc reaches overhead; Stalkers honor wall occlusion
      const blocked =
        tp.kind === 'stalker' &&
        !hasLineOfSight(empPos, checkPt, colliders, getHeightAt) &&
        empPos.distanceTo(tp.pos) > 6.5;
      if (!blocked && tp.applyEmpStun(empPos, empRadius)) {
        stunnedCount += 1;
      }
    }

    let rivalsHit = 0;
    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      if (!r.alive) continue;
      if (r.pos.distanceTo(empPos) < 13.5) {
        const torso = new THREE.Vector3(r.pos.x, r.pos.y + 1.0, r.pos.z);
        if (hasLineOfSight(empPos, torso, colliders, getHeightAt)) {
          rivalsHit += 1;
          const res = r.applyDetailedDamage(48, 1.0, 'EMP Arc Charge', empPos, false, 'player');
          combatVfx.spawnImpact(torso, UP_VEC, 'carapace');
          if (res.killed) onRivalKilled(r, 'player');
        }
      }
    }

    return { empPos, stunnedCount, rivalsHit };
  }

  /**
   * Spawns a fallen rival loot pack inside `mapRoot` (NEVER raw `scene` — fixes P1-1 memory/scene leak!).
   */
  static createFallenPack(
    rival: RivalSquadAI,
    mapRoot: THREE.Group,
    getHeightAt: (x: number, z: number) => number,
    ownedGeos: THREE.BufferGeometry[],
    ownedMats: THREE.Material[]
  ): LootContainer | null {
    if (rival.stolenPack.length === 0) return null;
    const mesh = new THREE.Group();
    const boxGeo = new THREE.BoxGeometry(0.68, 0.24, 0.48);
    const boxMat = new THREE.MeshStandardMaterial({
      color: rival.faction === 'iron_choir' ? 0x3b2424 : 0x453d33,
      roughness: 0.78,
      metalness: 0.15,
    });
    const ledGeo = new THREE.BoxGeometry(0.14, 0.05, 0.14);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xffaa38,
      emissive: 0xffaa38,
      emissiveIntensity: 2.2,
      roughness: 0.3,
    });
    ownedGeos.push(boxGeo, ledGeo);
    ownedMats.push(boxMat, ledMat);

    const box = new THREE.Mesh(boxGeo, boxMat);
    box.position.y = 0.12;
    box.castShadow = true;
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(0, 0.26, 0.14);
    mesh.add(box, led);

    const y = getHeightAt(rival.pos.x, rival.pos.z);
    mesh.position.set(rival.pos.x, y, rival.pos.z);
    mapRoot.add(mesh);

    return {
      id: `pack_${rival.id}`,
      name: rival.faction === 'iron_choir' ? 'Fallen Iron Choir Pack' : 'Fallen Runner Pack',
      pos: new THREE.Vector3(rival.pos.x, y, rival.pos.z),
      items: rival.stolenPack.map((s) => ({ ...s })),
      opened: false,
      searched: false,
      isObjective: false,
      rarity: rival.faction === 'iron_choir' ? 'military' : 'common',
      mesh,
      ledMat,
    };
  }

  /**
   * Spawns a lootable alien wreckage salvage node inside `mapRoot` for felled Stalkers & Harvesters.
   */
  static createTriPodSalvageDrop(
    tp: TriPodAI,
    mapRoot: THREE.Group,
    getHeightAt: (x: number, z: number) => number,
    ownedGeos: THREE.BufferGeometry[],
    ownedMats: THREE.Material[]
  ): LootContainer {
    const mesh = new THREE.Group();
    const coreGeo = new THREE.OctahedronGeometry(tp.kind === 'harvester' ? 0.52 : 0.34, 1);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0x38d8ff,
      emissive: 0x22ccff,
      emissiveIntensity: 3.4,
      roughness: 0.22,
      metalness: 0.5,
    });
    ownedGeos.push(coreGeo);
    ownedMats.push(ledMat);

    const core = new THREE.Mesh(coreGeo, ledMat);
    core.position.y = tp.kind === 'harvester' ? 0.65 : 0.42;
    mesh.add(core);

    const y = getHeightAt(tp.pos.x, tp.pos.z);
    mesh.position.set(tp.pos.x, y, tp.pos.z);
    mapRoot.add(mesh);

    const items =
      tp.kind === 'harvester'
        ? [
            { itemId: 'harmonic_core', qty: 1 },
            { itemId: 'armor_plate', qty: 1 },
            { itemId: 'ammo_tin', qty: 1 },
          ]
        : [
            { itemId: 'stalker_lens', qty: 1 },
            { itemId: 'scrap_alloy', qty: 1 },
          ];

    return {
      id: `salvage_${tp.id}`,
      name: tp.kind === 'harvester' ? 'Harvester Core Wreckage' : 'Shattered Stalker Chassis',
      pos: new THREE.Vector3(tp.pos.x, y, tp.pos.z),
      items,
      opened: false,
      searched: true, // shattered alien chassis opens immediately!
      isObjective: false,
      rarity: 'objective',
      mesh,
      ledMat,
    };
  }
}
