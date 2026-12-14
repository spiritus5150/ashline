import * as THREE from 'three';
import { audioManager } from '../audio/AudioManager';
import { saveManager } from '../core/SaveManager';
import { PlayerController } from '../entities/PlayerController';
import { RivalSquadAI } from '../entities/RivalSquadAI';
import { TriPodAI } from '../entities/TriPodAI';
import { LootContainer, WorldCollider } from '../rendering/MapBuilder';
import { WeatherFX } from '../rendering/WeatherFX';
import { raycastWorld } from './PhysicsHelper';

export interface ShotFeedback {
  hit: boolean;
  crit: boolean;
  killedLabel?: string;
}

export class CombatSystem {
  static raySphereDist(origin: THREE.Vector3, dir: THREE.Vector3, center: THREE.Vector3, radius: number, maxDist: number): number | null {
    const oc = new THREE.Vector3().subVectors(origin, center);
    const b = oc.dot(dir);
    const c = oc.dot(oc) - radius * radius;
    const disc = b * b - c;
    if (disc < 0) return null;
    const t = -b - Math.sqrt(disc);
    if (t >= 0 && t <= maxDist) return t;
    return null;
  }

  static firePlayerShot(
    player: PlayerController,
    camera: THREE.PerspectiveCamera,
    colliders: WorldCollider[],
    rivals: RivalSquadAI[],
    tripods: TriPodAI[],
    fx: WeatherFX,
    onRivalKilled: (r: RivalSquadAI) => void,
    onTriPodKilled: (tp: TriPodAI) => void
  ): ShotFeedback | null {
    const fire = player.tryFire();
    if (!fire) return null;

    const { def, noiseRadius } = fire;
    audioManager.playSfx(def.sfxKey, 0.92, 0.05);

    const muzzle = player.getMuzzlePosition();
    const baseDir = player.getAimDirection(camera, colliders);
    const spread = player.isAds ? def.adsSpread : def.spread;
    const armoryBonus = saveManager.get().upgrades.armory >= 3 ? 1.15 : 1.0;

    let anyHit = false;
    let anyCrit = false;
    let killedLabel: string | undefined;

    for (let p = 0; p < def.pellets; p++) {
      const dir = baseDir.clone();
      dir.x += (Math.random() * 2 - 1) * spread;
      dir.y += (Math.random() * 2 - 1) * spread;
      dir.z += (Math.random() * 2 - 1) * spread;
      dir.normalize();

      const worldHit = raycastWorld(muzzle, dir, def.range, colliders);
      let bestDist = worldHit ? worldHit.distance : def.range;
      let hitTarget: { kind: 'rival'; r: RivalSquadAI; crit: boolean } | { kind: 'tripod'; tp: TriPodAI; pt: THREE.Vector3 } | null = null;

      // Test Rival Humans
      for (const r of rivals) {
        if (!r.alive) continue;
        const bodyCenter = new THREE.Vector3(r.pos.x, 0.95, r.pos.z);
        const headCenter = new THREE.Vector3(r.pos.x, 1.54, r.pos.z);
        const tHead = this.raySphereDist(muzzle, dir, headCenter, 0.34, bestDist);
        if (tHead !== null && tHead < bestDist) {
          bestDist = tHead;
          hitTarget = { kind: 'rival', r, crit: true };
          continue;
        }
        const tBody = this.raySphereDist(muzzle, dir, bodyCenter, 0.58, bestDist);
        if (tBody !== null && tBody < bestDist) {
          bestDist = tBody;
          hitTarget = { kind: 'rival', r, crit: false };
        }
      }

      // Test TriPods (Eye Core, Vent Core, Main Hull)
      for (const tp of tripods) {
        if (!tp.alive) continue;
        const eyeR = tp.kind === 'harvester' ? 2.4 : 0.95;
        const ventR = tp.kind === 'harvester' ? 2.5 : 0.95;
        const hullR = tp.kind === 'harvester' ? 5.6 : 1.75;

        const tEye = this.raySphereDist(muzzle, dir, tp.eyeWorldPos, eyeR, bestDist);
        if (tEye !== null && tEye < bestDist) {
          bestDist = tEye;
          hitTarget = { kind: 'tripod', tp, pt: muzzle.clone().addScaledVector(dir, tEye) };
        }
        const tVent = this.raySphereDist(muzzle, dir, tp.ventWorldPos, ventR, bestDist);
        if (tVent !== null && tVent < bestDist) {
          bestDist = tVent;
          hitTarget = { kind: 'tripod', tp, pt: muzzle.clone().addScaledVector(dir, tVent) };
        }
        const tHull = this.raySphereDist(muzzle, dir, tp.hullWorldPos, hullR, bestDist);
        if (tHull !== null && tHull < bestDist) {
          bestDist = tHull;
          hitTarget = { kind: 'tripod', tp, pt: muzzle.clone().addScaledVector(dir, tHull) };
        }
      }

      const endPoint = muzzle.clone().addScaledVector(dir, bestDist);
      fx.spawnTracer(muzzle, endPoint, def.id === 'xr9');

      if (hitTarget?.kind === 'rival') {
        anyHit = true;
        const dmg = def.damage * (hitTarget.crit ? 1.85 : 1.0) * (hitTarget.crit ? armoryBonus : 1.0);
        if (hitTarget.crit) anyCrit = true;
        const wasAlive = hitTarget.r.alive;
        hitTarget.r.applyDamage(dmg, def.armorPen, 0.2, 'Player');
        fx.spawnImpactSparks(endPoint, false);
        audioManager.playSfx('hit_flesh', 0.72);
        if (wasAlive && !hitTarget.r.alive) {
          killedLabel = hitTarget.r.faction === 'iron_choir' ? 'Iron Choir Raider Eliminated' : 'Ash-Runner Eliminated';
          onRivalKilled(hitTarget.r);
        }
      } else if (hitTarget?.kind === 'tripod') {
        anyHit = true;
        const wasAlive = hitTarget.tp.alive;
        const res = hitTarget.tp.applyHitDamage(hitTarget.pt, def.damage * armoryBonus, def.armorPen);
        if (res.isCrit) anyCrit = true;
        fx.spawnImpactSparks(hitTarget.pt, true);
        audioManager.playSfx('hit_metal', res.isCrit ? 0.95 : 0.65);
        if (wasAlive && !hitTarget.tp.alive) {
          killedLabel = hitTarget.tp.kind === 'harvester' ? 'HARVESTER TRIPOD DESTROYED' : 'STALKER-PROBE DESTROYED';
          onTriPodKilled(hitTarget.tp);
        }
      } else if (worldHit) {
        fx.spawnImpactSparks(worldHit.point, true);
      }
    }

    // Broadcast gunshot acoustics to TriPods
    for (const tp of tripods) {
      tp.alertToNoise(player.pos, noiseRadius);
    }

    return { hit: anyHit, crit: anyCrit, killedLabel };
  }

  static createFallenPack(rival: RivalSquadAI, scene: THREE.Scene): LootContainer | null {
    if (rival.stolenPack.length === 0) return null;
    const mesh = new THREE.Group();
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.65, 0.24, 0.48),
      new THREE.MeshStandardMaterial({ color: 0x3b352e, roughness: 0.8 })
    );
    box.position.y = 0.12;
    box.castShadow = true;
    mesh.add(box);
    mesh.position.set(rival.pos.x, 0, rival.pos.z);
    scene.add(mesh);
    return {
      id: `pack_${rival.id}`,
      name: rival.faction === 'iron_choir' ? 'Fallen Iron Choir Pack' : 'Fallen Runner Pack',
      pos: rival.pos.clone(),
      items: [...rival.stolenPack],
      opened: false,
      isObjective: false,
      mesh,
    };
  }
}
