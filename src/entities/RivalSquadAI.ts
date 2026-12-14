import * as THREE from 'three';
import { assetLoader } from '../core/AssetLoader';
import { ItemStack } from '../types/game';
import { LootContainer, WorldCollider } from '../rendering/MapBuilder';
import { ActiveFlare } from '../rendering/WeatherFX';
import { hasLineOfSight, resolveCylinderCollisions } from '../gameplay/PhysicsHelper';
import { HumanTarget, TriPodAI } from './TriPodAI';

export type RivalFaction = 'ash_runner' | 'iron_choir';

export class RivalSquadAI implements HumanTarget {
  readonly id: string;
  readonly faction: RivalFaction;
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;

  hp: number;
  maxHp: number;
  alive = true;
  noiseLevel = 22;
  eyeHeight = 1.5;

  stolenPack: ItemStack[] = [];
  private homePos = new THREE.Vector3();
  private fireCd = 0;
  private stridePhase = 0;
  private burstLeft = 0;
  private legL: THREE.Object3D | null = null;
  private legR: THREE.Object3D | null = null;
  private armR: THREE.Object3D | null = null;

  constructor(id: string, faction: RivalFaction, spawnPos: THREE.Vector3, scene: THREE.Scene, blackoutMode: boolean) {
    this.id = id;
    this.faction = faction;
    this.pos.copy(spawnPos);
    this.homePos.copy(spawnPos);

    const mult = blackoutMode ? 1.25 : 1.0;
    this.maxHp = Math.round((faction === 'iron_choir' ? 125 : 72) * mult);
    this.hp = this.maxHp;

    // Seed initial pack loot
    if (faction === 'iron_choir') {
      this.stolenPack.push({ itemId: 'armor_plate', qty: 1 }, { itemId: 'ammo_tin', qty: 1 });
    } else {
      this.stolenPack.push({ itemId: 'scrap_alloy', qty: 1 }, { itemId: 'water_filter', qty: 1 });
    }

    const model = assetLoader.cloneModel('survivor_character', true);
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const mesh = o as THREE.Mesh;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mesh.name.includes('Torso') || mesh.name.includes('Arm')) {
          mat.color.setHex(faction === 'iron_choir' ? 0x261414 : 0x5c4a38);
        } else if (mesh.name.includes('Visor')) {
          mat.emissive.setHex(faction === 'iron_choir' ? 0xff2b16 : 0xe59c38);
          mat.emissiveIntensity = 2.2;
        }
      }
    });

    this.legL = model.getObjectByName('Leg_L') ?? null;
    this.legR = model.getObjectByName('Leg_R') ?? null;
    this.armR = model.getObjectByName('Arm_R') ?? null;
    if (this.armR) {
      const gun = assetLoader.cloneModel('weapon_carbine');
      gun.position.set(-0.04, -0.44, 0.25);
      gun.rotation.set(Math.PI * 0.45, 0, 0);
      this.armR.add(gun);
    }

    this.root.add(model);
    this.root.position.copy(this.pos);
    scene.add(this.root);
  }

  applyDamage(dmg: number, _armorPen: number, _bleedChance: number, _source: string): void {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    if (this.hp <= 0) {
      this.alive = false;
      this.root.rotation.x = Math.PI / 2;
      this.root.position.y = 0.22;
    }
  }

  update(
    dt: number,
    allHumans: HumanTarget[],
    tripods: TriPodAI[],
    containers: LootContainer[],
    flares: ActiveFlare[],
    extractPos: THREE.Vector3 | null,
    colliders: WorldCollider[],
    mapHalfSize: number,
    callbacks: {
      onShoot: (from: THREE.Vector3, to: THREE.Vector3, target: HumanTarget | TriPodAI, dmg: number, faction: RivalFaction) => void;
      onLootStolen: (container: LootContainer, thief: RivalFaction) => void;
    }
  ): void {
    if (!this.alive) return;

    this.fireCd = Math.max(0, this.fireCd - dt);
    this.noiseLevel = Math.max(12, this.noiseLevel - dt * 20);

    // 1. Check if a Harvester TriPod is threateningly close -> Ash-Runners panic & scatter!
    let panicAway: THREE.Vector3 | null = null;
    for (const tp of tripods) {
      if (!tp.alive) continue;
      if (tp.kind === 'harvester' && tp.pos.distanceTo(this.pos) < 32) {
        panicAway = new THREE.Vector3().subVectors(this.pos, tp.pos).setY(0).normalize();
        break;
      }
    }

    if (panicAway && this.faction === 'ash_runner') {
      this.moveDir(panicAway, 5.8, dt, colliders, mapHalfSize);
      return;
    }

    // 2. Find hostile Human or Stalker-Probe target with LOS
    let enemyHuman: HumanTarget | null = null;
    let bestD = 44;
    const myEye = new THREE.Vector3(this.pos.x, 1.45, this.pos.z);

    for (const h of allHumans) {
      if (!h.alive || h.faction === this.faction) continue;
      const d = Math.hypot(h.pos.x - this.pos.x, h.pos.z - this.pos.z);
      if (d < bestD && hasLineOfSight(myEye, new THREE.Vector3(h.pos.x, h.eyeHeight, h.pos.z), colliders)) {
        bestD = d;
        enemyHuman = h;
      }
    }

    let enemyStalker: TriPodAI | null = null;
    if (!enemyHuman) {
      for (const tp of tripods) {
        if (!tp.alive || tp.kind !== 'stalker') continue;
        const d = Math.hypot(tp.pos.x - this.pos.x, tp.pos.z - this.pos.z);
        if (d < 36 && hasLineOfSight(myEye, tp.eyeWorldPos, colliders)) {
          enemyStalker = tp;
          break;
        }
      }
    }

    // 3. Engage target or perform Faction Role!
    if (enemyHuman) {
      const dist = Math.hypot(enemyHuman.pos.x - this.pos.x, enemyHuman.pos.z - this.pos.z);
      const dirTo = new THREE.Vector3(enemyHuman.pos.x - this.pos.x, 0, enemyHuman.pos.z - this.pos.z).normalize();
      this.yaw = Math.atan2(-dirTo.x, -dirTo.z);

      if (dist > (this.faction === 'iron_choir' ? 16 : 20)) {
        this.moveDir(dirTo, this.faction === 'iron_choir' ? 4.3 : 3.6, dt, colliders, mapHalfSize);
      } else if (dist < 8) {
        this.moveDir(dirTo.clone().negate(), 3.2, dt, colliders, mapHalfSize);
      }

      if (this.fireCd <= 0) {
        this.burstLeft = this.burstLeft > 0 ? this.burstLeft - 1 : this.faction === 'iron_choir' ? 3 : 2;
        this.fireCd = this.burstLeft > 0 ? 0.16 : this.faction === 'iron_choir' ? 1.15 : 1.65;
        this.noiseLevel = 65;
        const hitPt = new THREE.Vector3(enemyHuman.pos.x, enemyHuman.eyeHeight - 0.15, enemyHuman.pos.z);
        const accuracy = this.faction === 'iron_choir' ? 0.62 : 0.42;
        const hitDmg = Math.random() < accuracy ? (this.faction === 'iron_choir' ? 13 : 9) : 0;
        callbacks.onShoot(myEye.clone(), hitPt, enemyHuman, hitDmg, this.faction);
      }
    } else if (enemyStalker) {
      const dirTo = new THREE.Vector3(enemyStalker.pos.x - this.pos.x, 0, enemyStalker.pos.z - this.pos.z).normalize();
      this.yaw = Math.atan2(-dirTo.x, -dirTo.z);
      if (this.fireCd <= 0) {
        this.fireCd = 0.85;
        this.noiseLevel = 65;
        callbacks.onShoot(myEye.clone(), enemyStalker.hullWorldPos.clone(), enemyStalker, 24, this.faction);
      }
    } else if (flares.length > 0 && this.pos.distanceTo(flares[0].pos) < 34) {
      const d = new THREE.Vector3().subVectors(flares[0].pos, this.pos).setY(0);
      if (d.length() > 4) this.moveDir(d.normalize(), 3.6, dt, colliders, mapHalfSize);
    } else if (extractPos && this.faction === 'iron_choir') {
      // Iron Choir actively converges to hijack an active extraction!
      const d = new THREE.Vector3().subVectors(extractPos, this.pos).setY(0);
      if (d.length() > 8) {
        this.moveDir(d.normalize(), 4.9, dt, colliders, mapHalfSize);
      }
    } else if (this.faction === 'ash_runner') {
      // Ash-Runners scavenge unlooted non-objective crates and steal an item!
      let nearestCrate: LootContainer | null = null;
      let minD = 42;
      for (const c of containers) {
        if (c.opened || c.isObjective || c.items.length === 0) continue;
        const d = this.pos.distanceTo(c.pos);
        if (d < minD) {
          minD = d;
          nearestCrate = c;
        }
      }
      if (nearestCrate) {
        if (minD > 2.2) {
          const d = new THREE.Vector3().subVectors(nearestCrate.pos, this.pos).setY(0).normalize();
          this.moveDir(d, 3.8, dt, colliders, mapHalfSize);
        } else {
          // Steal an item into their carry pack!
          const stolen = nearestCrate.items.shift();
          if (stolen) {
            this.stolenPack.push(stolen);
            if (nearestCrate.items.length === 0) nearestCrate.opened = true;
            callbacks.onLootStolen(nearestCrate, this.faction);
          }
        }
      } else {
        const back = new THREE.Vector3().subVectors(this.homePos, this.pos).setY(0);
        if (back.length() > 6) this.moveDir(back.normalize(), 2.8, dt, colliders, mapHalfSize);
      }
    } else {
      // Iron Choir patrols around vault post
      const back = new THREE.Vector3().subVectors(this.homePos, this.pos).setY(0);
      if (back.length() > 8) this.moveDir(back.normalize(), 3.0, dt, colliders, mapHalfSize);
    }

    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI;
    if (this.armR) this.armR.rotation.x = 1.08;
  }

  private moveDir(dir: THREE.Vector3, speed: number, dt: number, colliders: WorldCollider[], mapHalfSize: number): void {
    this.yaw = Math.atan2(-dir.x, -dir.z);
    this.pos.addScaledVector(dir, speed * dt);
    resolveCylinderCollisions(this.pos, 0.45, colliders, mapHalfSize);
    this.stridePhase += dt * 8.5;
    const sw = Math.sin(this.stridePhase) * 0.45;
    if (this.legL && this.legR) {
      this.legL.rotation.x = sw;
      this.legR.rotation.x = -sw;
    }
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw + Math.PI;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.root);
  }
}
