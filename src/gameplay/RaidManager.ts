import * as THREE from 'three';
import { audioManager } from '../audio/AudioManager';
import { inputManager } from '../core/InputManager';
import { saveManager } from '../core/SaveManager';
import { CHAPTERS } from '../data/chapters';
import { LOOT_ITEMS } from '../data/items';
import { STORY_LOGS } from '../data/storyLogs';
import { PlayerController } from '../entities/PlayerController';
import { RivalFaction, RivalSquadAI } from '../entities/RivalSquadAI';
import { HumanTarget, TriPodAI } from '../entities/TriPodAI';
import { BuiltMap, ExtractPoint, LootContainer, MapBuilder } from '../rendering/MapBuilder';
import { SceneRenderer } from '../rendering/SceneRenderer';
import { WeatherFX } from '../rendering/WeatherFX';
import { ChapterDef, ChapterId, ItemStack, RadarBlip, RaidResult } from '../types/game';
import { CombatSystem } from './CombatSystem';

export interface RaidHudSnapshot {
  chapter: ChapterDef;
  blackoutMode: boolean;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  bleedStacks: number;
  stamina: number;
  noise: number;
  crouching: boolean;
  ads: boolean;
  weaponName: string;
  mag: number;
  magSize: number;
  reserve: number;
  reloading: boolean;
  weight: number;
  maxWeight: number;
  consumables: Record<string, number>;
  yaw: number;
  playerPos: { x: number; z: number };
  mapSize: number;
  radarRange: number;
  blips: RadarBlip[];
  objectives: { label: string; done: boolean }[];
  tutorialPrompt: string | null;
  interactPrompt: { label: string; kind: 'loot' | 'extract' } | null;
  extracting: { name: string; secondsLeft: number; pausedOutOfZone: boolean } | null;
  bossStatus: { name: string; hp: number; maxHp: number } | null;
  radioCaption: { speaker: string; text: string } | null;
  hitMarker: { crit: boolean; timer: number };
  backpack: ItemStack[];
  lockbox: (ItemStack | null)[];
  openContainer: LootContainer | null;
  fps: number;
}

export class RaidManager {
  readonly chapter: ChapterDef;
  readonly blackoutMode: boolean;
  private sceneRenderer: SceneRenderer;
  private weather: WeatherFX;
  private map: BuiltMap;
  readonly player: PlayerController;
  readonly tripods: TriPodAI[] = [];
  readonly rivals: RivalSquadAI[] = [];

  private timeSec = 0;
  private raidDuration = 0;
  private paused = false;
  private finished = false;
  private activeExtract: ExtractPoint | null = null;
  private extractAlarmCooldown = 0;
  private openContainer: LootContainer | null = null;
  private logsFound: string[] = [];

  private kills = { harvesters: 0, stalkers: 0, ashRunners: 0, ironChoir: 0 };
  private radioCaption: { speaker: string; text: string; ttl: number } | null = null;
  private hitMarker = { crit: false, timer: 0 };
  private tutorialStep = 0;
  private tutorialMovedDist = 0;
  private tutorialFlareThrown = false;
  private lastPlayerPos = new THREE.Vector3();

  private fpsCounter = 60;
  private fpsFrames = 0;
  private fpsTimer = 0;

  private onFinish: (result: RaidResult) => void;

  constructor(
    chapterId: ChapterId,
    blackoutMode: boolean,
    sceneRenderer: SceneRenderer,
    onFinish: (result: RaidResult) => void
  ) {
    this.chapter = CHAPTERS[chapterId];
    this.blackoutMode = blackoutMode;
    this.sceneRenderer = sceneRenderer;
    this.onFinish = onFinish;

    saveManager.applyRaidStartBonuses();
    sceneRenderer.applyChapterAtmosphere(this.chapter, blackoutMode);
    sceneRenderer.applyGraphicsPreset(saveManager.get().settings.graphics);

    this.weather = new WeatherFX(sceneRenderer.scene, (pos) => {
      audioManager.playSpatial('thunder', pos, this.player.pos, this.player.yaw, 0.85, 160);
    });
    this.weather.setGraphicsPreset(saveManager.get().settings.graphics);

    this.map = MapBuilder.build(this.chapter, this.weather);
    sceneRenderer.scene.add(this.map.root);

    this.player = new PlayerController(this.map.spawnPlayer);
    this.lastPlayerPos.copy(this.player.pos);
    sceneRenderer.scene.add(this.player.root);

    // Spawn Harvesters
    this.map.harvesterRoutes.forEach((route, i) => {
      const isBoss = this.chapter.id === 'ch4' && i === 0;
      const tp = new TriPodAI(`harv_${i}`, 'harvester', route, sceneRenderer.scene, blackoutMode, isBoss);
      this.tripods.push(tp);
    });

    // Spawn Stalker-Probes with patrol triangles around spawn
    this.map.stalkerSpawns.forEach((sp, i) => {
      const route = [
        sp.clone(),
        sp.clone().add(new THREE.Vector3(16, 0, -12)),
        sp.clone().add(new THREE.Vector3(-14, 0, -16)),
      ];
      const st = new TriPodAI(`stalk_${i}`, 'stalker', route, sceneRenderer.scene, blackoutMode, false);
      this.tripods.push(st);
    });

    // Spawn Ash-Runners & Iron Choir
    this.map.runnerSpawns.forEach((sp, i) => {
      this.rivals.push(new RivalSquadAI(`run_${i}`, 'ash_runner', sp, sceneRenderer.scene, blackoutMode));
    });
    this.map.choirSpawns.forEach((sp, i) => {
      this.rivals.push(new RivalSquadAI(`choir_${i}`, 'iron_choir', sp, sceneRenderer.scene, blackoutMode));
    });

    audioManager.setRainActive(true);
    audioManager.setMusicMood('raid_calm');
    this.showRadio(
      'DR. MARA VANCE // STATION 14',
      this.chapter.isTutorial
        ? 'Insertion complete. Keep your head down behind wrecked cars — the Harvester walks the overpass ahead.'
        : `Surface insertion confirmed at ${this.chapter.title}. Watch your noise signature and check your radar.`
    );
  }

  setPaused(p: boolean): void {
    this.paused = p;
  }

  isPaused(): boolean {
    return this.paused;
  }

  closeContainer(): void {
    this.openContainer = null;
  }

  private showRadio(speaker: string, text: string, dur = 6.5): void {
    this.radioCaption = { speaker, text, ttl: dur };
  }

  takeItemFromContainer(idx: number, toLockbox: boolean): { ok: boolean; msg: string } {
    if (!this.openContainer) return { ok: false, msg: 'No container open' };
    const item = this.openContainer.items[idx];
    if (!item) return { ok: false, msg: 'Slot empty' };

    if (toLockbox) {
      const freeSlot = this.player.lockbox.findIndex((x) => x === null);
      if (freeSlot < 0) return { ok: false, msg: 'Titanium Lockbox full!' };
      this.player.lockbox[freeSlot] = { itemId: item.itemId, qty: 1 };
      item.qty -= 1;
      if (item.qty <= 0) this.openContainer.items.splice(idx, 1);
      if (this.openContainer.items.length === 0) this.openContainer.opened = true;
      audioManager.playSfx('ui_click', 0.8);
      return { ok: true, msg: `Secured ${LOOT_ITEMS[item.itemId]?.name} in Lockbox` };
    }

    if (!this.player.addLootToBackpack(item.itemId, 1)) {
      return { ok: false, msg: 'Backpack overweight! Secure in Lockbox or drop scrap.' };
    }
    item.qty -= 1;
    if (item.qty <= 0) this.openContainer.items.splice(idx, 1);
    if (this.openContainer.items.length === 0) this.openContainer.opened = true;
    audioManager.playSfx('ui_click', 0.8);
    return { ok: true, msg: `Looted ${LOOT_ITEMS[item.itemId]?.name}` };
  }

  secureBackpackToLockbox(bpIdx: number): boolean {
    const ok = this.player.secureItemInLockbox(bpIdx);
    if (ok) audioManager.playSfx('ui_click', 0.85);
    return ok;
  }

  dropBackpackItem(bpIdx: number): void {
    const st = this.player.backpack[bpIdx];
    if (!st) return;
    st.qty -= 1;
    if (st.qty <= 0) this.player.backpack.splice(bpIdx, 1);
    audioManager.playSfx('ui_click', 0.6);
  }

  private getItemCount(itemId: string): number {
    let n = 0;
    for (const s of this.player.backpack) if (s.itemId === itemId) n += s.qty;
    for (const s of this.player.lockbox) if (s && s.itemId === itemId) n += s.qty;
    return n;
  }

  getObjectivesStatus(): { label: string; done: boolean }[] {
    return this.chapter.objectives.map((obj) => {
      if (obj.type === 'recover' && obj.itemId) {
        const have = this.getItemCount(obj.itemId);
        return { label: `${obj.label} (${Math.min(have, obj.count)}/${obj.count})`, done: have >= obj.count };
      }
      if (obj.type === 'kill_tripod') {
        const aliveHarv = this.tripods.filter((t) => t.kind === 'harvester' && t.alive).length;
        return { label: obj.label, done: aliveHarv === 0 };
      }
      return { label: obj.label, done: false };
    });
  }

  private areMainObjectivesDone(): boolean {
    return this.chapter.objectives.every((obj) => {
      if (obj.type === 'extract') return true;
      if (obj.type === 'recover' && obj.itemId) return this.getItemCount(obj.itemId) >= obj.count;
      if (obj.type === 'kill_tripod') return this.tripods.every((t) => t.kind !== 'harvester' || !t.alive);
      return true;
    });
  }

  update(dtRaw: number): void {
    if (this.finished) return;
    const dt = Math.min(0.05, dtRaw);

    this.fpsFrames += 1;
    this.fpsTimer += dtRaw;
    if (this.fpsTimer >= 0.5) {
      this.fpsCounter = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }

    if (this.paused) {
      this.sceneRenderer.render();
      return;
    }

    this.timeSec += dt;
    this.raidDuration += dt;
    this.hitMarker.timer = Math.max(0, this.hitMarker.timer - dt);
    if (this.radioCaption) {
      this.radioCaption.ttl -= dt;
      if (this.radioCaption.ttl <= 0) this.radioCaption = null;
    }

    const input = inputManager.consumeFrame();

    // Nearest Harvester distance for Adaptive Camera & Music tension
    let nearestHarv = 999;
    let anyTripodAlerted = false;
    for (const tp of this.tripods) {
      if (!tp.alive) continue;
      if (tp.alerted) anyTripodAlerted = true;
      if (tp.kind === 'harvester') {
        const d = tp.pos.distanceTo(this.player.pos);
        if (d < nearestHarv) nearestHarv = d;
      }
    }

    // Update Player
    this.player.update(dt, input, this.map.colliders, this.map.size * 0.5, nearestHarv, () => {
      audioManager.playSfx('bleed_heartbeat', 0.72);
    });
    this.tutorialMovedDist += this.player.pos.distanceTo(this.lastPlayerPos);
    this.lastPlayerPos.copy(this.player.pos);

    if (!this.player.alive) {
      this.completeRaid(false);
      return;
    }

    // Actions: Weapon Swap, Reload, Heal, Flare, EMP, Fire, Interact
    if (input.swapPressed) {
      this.player.swapWeapon();
      audioManager.playSfx('ui_click', 0.7);
    }
    if (input.reloadPressed) {
      if (this.player.startReload()) audioManager.playSfx('reload', 0.82);
    }
    if (input.healPressed) {
      const res = this.player.useHeal();
      if (res.used) {
        audioManager.playSfx('heal', 0.85);
        inputManager.haptic('medium');
      }
    }
    if (input.flarePressed && (this.player.consumables.decoy_flare ?? 0) > 0) {
      this.player.consumables.decoy_flare -= 1;
      const aimDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.sceneRenderer.camera.quaternion).normalize();
      this.weather.spawnFlare(this.player.getMuzzlePosition(), aimDir);
      audioManager.playSfx('flare_throw', 0.9);
      this.tutorialFlareThrown = true;
      this.showRadio('TACTICAL', 'Acoustic Decoy Flare deployed — thermal pulse drawing TriPods & rivals.');
    }
    if (input.empPressed && (this.player.consumables.emp_charge ?? 0) > 0) {
      this.player.consumables.emp_charge -= 1;
      const aimDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.sceneRenderer.camera.quaternion).setY(0).normalize();
      const empPos = this.player.pos.clone().addScaledVector(aimDir, 9);
      this.weather.spawnEmpBlast(empPos);
      audioManager.playSfx('emp_blast', 0.95);
      inputManager.haptic('heavy');

      let stunnedCount = 0;
      for (const tp of this.tripods) {
        if (tp.applyEmpStun(empPos, 18)) stunnedCount += 1;
      }
      for (const r of this.rivals) {
        if (r.alive && r.pos.distanceTo(empPos) < 14) {
          r.applyDamage(45, 1.0, 0, 'EMP Blast');
          if (!r.alive) this.handleRivalDeath(r);
        }
      }
      this.showRadio('TACTICAL', stunnedCount > 0 ? `EMP Arc stunned ${stunnedCount} TriPod unit(s) for 8s!` : 'EMP Arc detonated.');
    }

    if (input.fireHeld && !this.openContainer) {
      const fb = CombatSystem.firePlayerShot(
        this.player,
        this.sceneRenderer.camera,
        this.map.colliders,
        this.rivals,
        this.tripods,
        this.weather,
        (r) => this.handleRivalDeath(r),
        (tp) => this.handleTriPodDeath(tp)
      );
      if (fb) {
        inputManager.haptic(this.player.getActiveWeapon().id === 'xr9' ? 'heavy' : 'light');
        if (fb.hit) {
          this.hitMarker = { crit: fb.crit, timer: 0.18 };
        }
        if (fb.killedLabel) {
          this.showRadio('COMBAT LOG', fb.killedLabel, 3.8);
        }
      }
    }

    if (input.interactPressed) {
      this.handleInteract();
    }

    // Build unified 3-way HumanTarget list
    const playerTarget: HumanTarget = {
      id: 'player',
      faction: 'player',
      pos: this.player.pos,
      eyeHeight: this.player.getEyeHeight(),
      noiseLevel: this.player.noiseLevel,
      alive: this.player.alive,
      applyDamage: (d, ap, bc, src) => {
        const dealt = this.player.applyDamage(d, ap, bc, src);
        if (dealt > 1) inputManager.haptic('heavy');
      },
    };
    const allHumans: HumanTarget[] = [playerTarget, ...this.rivals];

    // Update TriPods
    for (const tp of this.tripods) {
      tp.update(dt, this.timeSec, allHumans, this.weather.activeFlares, this.map.colliders, this.blackoutMode, {
        onStep: (footPos, isHarv) => {
          audioManager.playSpatial('tripod_step', footPos, this.player.pos, this.player.yaw, isHarv ? 1.0 : 0.45, isHarv ? 120 : 50);
          if (isHarv) {
            const dist = footPos.distanceTo(this.player.pos);
            if (dist < 62) this.player.addShake(Math.max(0, (1 - dist / 62) * 0.24));
          }
        },
        onHorn: (pos) => {
          audioManager.playSpatial('tripod_horn', pos, this.player.pos, this.player.yaw, 1.15, 165);
          this.player.addShake(0.32);
          this.showRadio('PROXIMITY ALERT', 'HARVESTER WAR-HORN — TAKE HARD COVER IMMEDIATELY!', 4.5);
        },
        onBeamStart: (pos) => {
          audioManager.playSpatial('tripod_beam', pos, this.player.pos, this.player.yaw, 1.0, 140);
        },
        onStalkerBolt: (from, to, target) => {
          this.weather.spawnTracer(from, to, false);
          audioManager.playSpatial('gun_rail', from, this.player.pos, this.player.yaw, 0.55, 75, 0.14);
          target.applyDamage(18, 0.35, 0.25, 'Eliminated by Stalker-Probe Plasma');
        },
        fx: this.weather,
      });
    }

    // Update Rivals (3-Way PvPvE!)
    const activeExtractPos = this.activeExtract ? this.activeExtract.pos : null;
    for (const r of this.rivals) {
      const wasAlive = r.alive;
      r.update(
        dt,
        allHumans,
        this.tripods,
        this.map.containers,
        this.weather.activeFlares,
        activeExtractPos,
        this.map.colliders,
        this.map.size * 0.5,
        {
          onShoot: (from, to, target, dmg, faction) => {
            this.weather.spawnTracer(from, to, false);
            audioManager.playSpatial('gun_carbine', from, this.player.pos, this.player.yaw, 0.65, 85);
            for (const tp of this.tripods) tp.alertToNoise(from, 70);
            if (dmg > 0) {
              if (target instanceof TriPodAI) {
                target.applyHitDamage(to, dmg, 0.4);
              } else {
                target.applyDamage(dmg, 0.25, 0.18, faction === 'iron_choir' ? 'Killed by Iron Choir Raider' : 'Killed by Ash-Runner');
                if (target instanceof RivalSquadAI && !target.alive) {
                  this.handleRivalDeath(target);
                }
              }
            }
          },
          onLootStolen: (_c, thief: RivalFaction) => {
            if (this.player.pos.distanceTo(_c.pos) < 55) {
              this.showRadio('INTERCEPT', `${thief === 'ash_runner' ? 'Ash-Runner' : 'Raider'} just stripped a supply crate nearby!`, 3.5);
            }
          },
        }
      );
      if (wasAlive && !r.alive) this.handleRivalDeath(r);
    }

    // Active Extraction Countdown
    if (this.activeExtract) {
      const dist = this.player.pos.distanceTo(this.activeExtract.pos);
      if (this.activeExtract.valveMesh) {
        this.activeExtract.valveMesh.rotation.y += dt * 4.5;
      }
      if (dist <= 9.5) {
        this.activeExtract.timer -= dt;
        this.extractAlarmCooldown -= dt;
        if (this.extractAlarmCooldown <= 0) {
          this.extractAlarmCooldown = 5.5;
          audioManager.playSpatial('extract_siren', this.activeExtract.pos, this.player.pos, this.player.yaw, 0.72, 120);
        }
        if (this.activeExtract.timer <= 0) {
          this.completeRaid(true);
          return;
        }
      }
    }

    // Dynamic Adaptive Music State!
    if (this.activeExtract) {
      audioManager.setMusicMood('extracting');
    } else if (anyTripodAlerted || nearestHarv < 46) {
      audioManager.setMusicMood('raid_alert');
    } else {
      audioManager.setMusicMood('raid_calm');
    }

    // Tutorial progression checks
    if (this.chapter.isTutorial) {
      this.updateTutorialProgress();
    }

    // Weather, Camera & Post FX
    this.weather.update(dt, this.timeSec, this.player.pos);
    this.player.updateCamera(this.sceneRenderer.camera, this.map.colliders, dt);

    const bloodFrac = Math.min(1, this.player.bleedStacks * 0.38 + Math.max(0, (45 - this.player.hp) / 45) * 0.65);
    const supprFrac = anyTripodAlerted && nearestHarv < 52 ? 0.55 : 0;
    this.sceneRenderer.updatePostAndLights(
      this.player.pos,
      this.timeSec,
      bloodFrac,
      supprFrac,
      this.weather.lightningIntensity
    );
    this.sceneRenderer.render();
  }

  private handleRivalDeath(r: RivalSquadAI): void {
    if (r.faction === 'iron_choir') this.kills.ironChoir += 1;
    else this.kills.ashRunners += 1;
    const pack = CombatSystem.createFallenPack(r, this.sceneRenderer.scene);
    if (pack) this.map.containers.push(pack);
  }

  private handleTriPodDeath(tp: TriPodAI): void {
    if (tp.kind === 'harvester') {
      this.kills.harvesters += 1;
      audioManager.playSfx('emp_blast', 1.0);
      this.weather.spawnEmpBlast(tp.pos);
      this.showRadio('DR. MARA VANCE // STATION 14', 'Direct structural collapse! The Harvester is down!', 5.5);
    } else {
      this.kills.stalkers += 1;
      const drop: LootContainer = {
        id: `core_${tp.id}`,
        name: 'Shattered Stalker Chassis',
        pos: tp.pos.clone(),
        items: [{ itemId: 'stalker_lens', qty: 1 }, { itemId: 'scrap_alloy', qty: 1 }],
        opened: false,
        isObjective: false,
        mesh: tp.root,
      };
      this.map.containers.push(drop);
    }
  }

  private handleInteract(): void {
    if (this.openContainer) {
      this.openContainer = null;
      return;
    }

    // Check containers within 3.2m
    for (const c of this.map.containers) {
      if (this.player.pos.distanceTo(c.pos) < 3.4) {
        this.openContainer = c;
        audioManager.playSfx('loot_open', 0.8);
        if (c.logId && !this.logsFound.includes(c.logId)) {
          this.logsFound.push(c.logId);
          const log = STORY_LOGS.find((l) => l.id === c.logId);
          if (log) this.showRadio(`BLACK-BOX RECOVERED // ${log.code}`, log.title, 5.5);
        }
        return;
      }
    }

    // Check Extraction Hatch within 4.5m
    for (const ex of this.map.extracts) {
      if (this.player.pos.distanceTo(ex.pos) < 4.5 && !ex.active) {
        if (!this.areMainObjectivesDone()) {
          this.showRadio('STATION 14', 'Complete your primary mission objective before triggering extraction!', 4.2);
          return;
        }
        ex.active = true;
        this.activeExtract = ex;
        audioManager.playSfx('extract_siren', 0.95);
        this.weather.spawnExtractionBeaconSmoke(ex.pos);
        // Pull nearest Harvester closer!
        for (const tp of this.tripods) {
          tp.alertToNoise(ex.pos, 110);
        }
        this.showRadio('EXTRACTION LIVE', `Winch unlocked — hold within 9m of ${ex.name} for ${Math.ceil(ex.timer)}s!`, 6.5);
        return;
      }
    }
  }

  private updateTutorialProgress(): void {
    if (this.tutorialStep === 0 && (this.tutorialMovedDist > 5 || this.player.isCrouching)) {
      this.tutorialStep = 1;
    } else if (this.tutorialStep === 1 && this.getItemCount('blackbox_01') > 0) {
      this.tutorialStep = 2;
    } else if (this.tutorialStep === 2 && this.player.lockbox.some((s) => s?.itemId === 'blackbox_01')) {
      this.tutorialStep = 3;
    } else if (this.tutorialStep === 3 && this.kills.ashRunners > 0) {
      this.tutorialStep = 4;
    } else if (this.tutorialStep === 4 && this.tutorialFlareThrown) {
      this.tutorialStep = 5;
    }
  }

  private getTutorialPrompt(): string | null {
    if (!this.chapter.isTutorial) return null;
    const prompts = [
      'STEP 1/6: Move forward [WASD / Stick] and Crouch [C] behind the wrecked car to stay quiet.',
      'STEP 2/6: Approach the cyan-lit Vanguard Pack ahead and Loot [F] Black-Box #01.',
      'STEP 3/6: Tap "LOCK IN SAFE" inside your inventory to protect Black-Box #01 even if you die.',
      'STEP 4/6: Eliminate the Ash-Runner scavengers [Fire / ADS] and use Wrap [H] if bleeding.',
      'STEP 5/6: Throw an Acoustic Decoy Flare [G] to pull the Harvester TriPod off the highway.',
      'STEP 6/6: Reach the green Metro Maintenance Hatch, trigger EXTRACT [F], and survive!',
    ];
    return prompts[this.tutorialStep] ?? prompts[5];
  }

  getHudSnapshot(): RaidHudSnapshot {
    let interactPrompt: { label: string; kind: 'loot' | 'extract' } | null = null;
    for (const c of this.map.containers) {
      if (this.player.pos.distanceTo(c.pos) < 3.4) {
        interactPrompt = { label: `LOOT ${c.name.toUpperCase()}`, kind: 'loot' };
        break;
      }
    }
    if (!interactPrompt) {
      for (const ex of this.map.extracts) {
        if (this.player.pos.distanceTo(ex.pos) < 4.5 && !ex.active) {
          interactPrompt = { label: `EXTRACT: ${ex.name.toUpperCase()}`, kind: 'extract' };
          break;
        }
      }
    }

    const blips: RadarBlip[] = [];
    const radarRange = 68 + saveManager.get().upgrades.decrypter * 24;
    const showStealth = saveManager.get().upgrades.decrypter >= 2;

    for (const tp of this.tripods) {
      if (!tp.alive) continue;
      blips.push({
        x: tp.pos.x,
        z: tp.pos.z,
        type: tp.kind,
        yaw: tp.yaw,
        alerted: tp.alerted,
      });
    }
    for (const r of this.rivals) {
      if (!r.alive) continue;
      if (r.noiseLevel > 28 || showStealth || r.pos.distanceTo(this.player.pos) < 28) {
        blips.push({ x: r.pos.x, z: r.pos.z, type: r.faction === 'iron_choir' ? 'choir' : 'runner' });
      }
    }
    for (const ex of this.map.extracts) {
      blips.push({ x: ex.pos.x, z: ex.pos.z, type: 'extract' });
    }
    for (const c of this.map.containers) {
      if (c.isObjective && !c.opened && c.items.length > 0) {
        blips.push({ x: c.pos.x, z: c.pos.z, type: 'objective' });
      }
    }
    for (const f of this.weather.activeFlares) {
      blips.push({ x: f.pos.x, z: f.pos.z, type: 'flare' });
    }

    const boss = this.tripods.find((t) => t.isBoss && t.alive);
    const activeSlot = this.player.getActiveSlot();
    const weaponDef = this.player.getActiveWeapon();

    return {
      chapter: this.chapter,
      blackoutMode: this.blackoutMode,
      hp: Math.ceil(this.player.hp),
      maxHp: this.player.maxHp,
      armor: Math.ceil(this.player.armor),
      maxArmor: this.player.maxArmor,
      bleedStacks: this.player.bleedStacks,
      stamina: Math.round(this.player.stamina),
      noise: Math.round(this.player.noiseLevel),
      crouching: this.player.isCrouching,
      ads: this.player.isAds,
      weaponName: weaponDef.name,
      mag: activeSlot.mag,
      magSize: weaponDef.magSize,
      reserve: activeSlot.reserve,
      reloading: this.player.reloadTimer > 0,
      weight: this.player.getBackpackWeight(),
      maxWeight: saveManager.getMaxBackpackWeight(),
      consumables: { ...this.player.consumables },
      yaw: this.player.yaw,
      playerPos: { x: this.player.pos.x, z: this.player.pos.z },
      mapSize: this.map.size,
      radarRange,
      blips,
      objectives: this.getObjectivesStatus(),
      tutorialPrompt: this.getTutorialPrompt(),
      interactPrompt,
      extracting: this.activeExtract
        ? {
            name: this.activeExtract.name,
            secondsLeft: Math.max(0, Math.ceil(this.activeExtract.timer)),
            pausedOutOfZone: this.player.pos.distanceTo(this.activeExtract.pos) > 9.5,
          }
        : null,
      bossStatus: boss ? { name: this.chapter.bossName ?? 'SOVEREIGN-01', hp: Math.ceil(boss.hp), maxHp: boss.maxHp } : null,
      radioCaption: this.radioCaption ? { speaker: this.radioCaption.speaker, text: this.radioCaption.text } : null,
      hitMarker: { ...this.hitMarker },
      backpack: [...this.player.backpack],
      lockbox: [...this.player.lockbox],
      openContainer: this.openContainer,
      fps: this.fpsCounter,
    };
  }

  abortToShelter(): void {
    this.completeRaid(false, 'Emergency Tunnel Signal Cut (Aborted)');
  }

  private completeRaid(extracted: boolean, customReason?: string): void {
    if (this.finished) return;
    this.finished = true;
    inputManager.setActive(false);
    audioManager.setRainActive(false);
    audioManager.setMusicMood('shelter');

    const objDone = this.areMainObjectivesDone();
    const mult = this.blackoutMode ? 1.8 : 1.0;

    let scripEarned = 0;
    if (extracted) {
      scripEarned += Math.round((objDone ? this.chapter.rewardScrip : 150) * mult);
      scripEarned += this.kills.harvesters * 450 + this.kills.stalkers * 180 + this.kills.ironChoir * 90 + this.kills.ashRunners * 45;
    }

    const lockboxSaved: ItemStack[] = [];
    for (const s of this.player.lockbox) {
      if (s) lockboxSaved.push({ ...s });
    }

    const result: RaidResult = {
      extracted,
      chapterId: this.chapter.id,
      blackoutMode: this.blackoutMode,
      durationSec: Math.round(this.raidDuration),
      extractedItems: extracted ? [...this.player.backpack] : [],
      lostItems: extracted ? [] : [...this.player.backpack],
      lockboxSaved,
      scripEarned,
      kills: { ...this.kills },
      logsFound: [...this.logsFound],
      objectiveComplete: objDone,
      deathReason: customReason || this.player.deathReason,
    };

    saveManager.applyRaidResult(result, this.player.consumables, this.player.lockbox);
    this.onFinish(result);
  }

  dispose(): void {
    this.weather.dispose();
    this.sceneRenderer.scene.remove(this.map.root);
    this.sceneRenderer.scene.remove(this.player.root);
    for (const tp of this.tripods) tp.dispose(this.sceneRenderer.scene);
    for (const r of this.rivals) r.dispose(this.sceneRenderer.scene);
  }
}
