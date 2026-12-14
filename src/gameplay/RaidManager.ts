import * as THREE from 'three';
import { audioManager } from '../audio/AudioManager';
import { assetLoader } from '../core/AssetLoader';
import { inputManager } from '../core/InputManager';
import { saveManager } from '../core/SaveManager';
import {
  CONTAINER_ARCHETYPE_META,
  FIELD_CRAFT_RECIPES,
  LOOT_ITEMS,
} from '../data/items';
import { STORY_LOGS } from '../data/storyLogs';
import { WEAPONS } from '../data/weapons';
import { AimAssistCandidate, PlayerController } from '../entities/PlayerController';
import { PlayerContextForAI, RivalFaction, RivalSquadAI } from '../entities/RivalSquadAI';
import { HumanTarget, TriPodAI, TriPodLegBatcher } from '../entities/TriPodAI';
import { CombatVFX } from '../rendering/CombatVFX';
import {
  BuiltMap,
  LootContainer,
  MapBuilder,
  MapExtractPoint,
  MapStoryLogNode,
  MapTerminal,
  MapVault,
} from '../rendering/MapBuilder';
import { SceneRenderer } from '../rendering/SceneRenderer';
import { WeatherFX } from '../rendering/WeatherFX';
import {
  AcousticPing,
  ChapterDef,
  ChapterId,
  ConcealmentState,
  ContainerArchetype,
  DamageArc,
  FactionId,
  FieldCraftRecipeId,
  GraphicsPreset,
  ItemStack,
  MapLayoutData,
  OptionalObjectiveProgress,
  PatrolGraphNode,
  PlayerActionState,
  PoiDiscoveryToast,
  RadarBlip,
  RaidResult,
  WeaponId,
  WorldMarker,
  WorldMarkerKind,
} from '../types/game';
import { CombatSystem, HitmarkerKind } from './CombatSystem';
import { isUnderRoof } from './PhysicsHelper';

type ExpandedBuiltMap = BuiltMap & {
  patrolGraph?: PatrolGraphNode[];
  distressCacheSpots?: Array<{ pos: THREE.Vector3; poiId: string; poiName: string }>;
};

type ContextualLootContainer = LootContainer & {
  containerKind?: ContainerArchetype;
  searchDuration?: number;
  searchNoiseDb?: number;
};

export interface LootPromptInfo {
  kind: 'crate' | 'vault' | 'terminal' | 'extract' | 'extract_conduit' | 'log' | 'supply_drop' | 'pack';
  id: string;
  label: string;
  sublabel?: string;
  requiresKeycard?: boolean;
  hasKeycard?: boolean;
  canEarlyExfil?: boolean;
  needsHold?: boolean;
}

export interface ActiveLootDrawerState {
  containerId: string;
  title: string;
  items: ItemStack[];
  isSearching: boolean;
  searchProgress: number; // 0..1
  revealedCount: number;
  containerKind?: ContainerArchetype;
  searchNoiseDb?: number;
}

export interface RaidHudSnapshot {
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  stamina: number;
  maxStamina: number;
  staminaExhausted: boolean;
  bleeding: 0 | 1 | 2;
  legTrauma: boolean;
  underRoof: boolean;
  inCover: boolean;
  encumbranceTier: 'light' | 'loaded' | 'overburdened';
  weightKg: number;
  maxWeightKg: number;
  adrenalineActive: boolean;

  activeWeaponName: string;
  activeWeaponId: WeaponId;
  activeSlot: 0 | 1;
  secondaryWeaponName: string | null;
  magAmmo: number;
  magSize: number;
  reserveAmmo: number;
  isReloading: boolean;
  reloadProgress: number;
  isAds: boolean;
  isCrouching: boolean;
  isSprinting: boolean;
  sprintLocked: boolean;
  spreadDeg: number;
  chargeProgress: number;
  hitmarkerKind: 'none' | 'normal' | 'crit' | 'kill' | 'armor';
  hitmarkerAlpha: number;

  action: PlayerActionState;
  bandageCount: number;
  medkitCount: number;
  armorPlateCount: number;
  sutureCount: number;
  ammoTinCount: number;
  flareCount: number;
  empCount: number;
  hasKeycard: boolean;

  chapterId: ChapterId;
  chapterTitle: string;
  poiName: string;
  objectiveText: string;
  objectiveProgress: string;
  objectiveComplete: boolean;
  extractActive: boolean;
  extractProgress: number;
  extractTimeLeft: number;
  extractHijacked: boolean;
  extractHijackerAlive: boolean;
  raidTimeSec: number;
  thermalSweepCountdown: number;
  thermalSweepActive: boolean;
  supplyDropActive: boolean;
  tutorialStepText: string | null;

  playerX: number;
  playerY: number;
  playerZ: number;
  playerYaw: number;
  mapSize: number;
  mapLayout: MapLayoutData;
  radarBlips: RadarBlip[];
  worldMarkers: WorldMarker[];
  acousticPings: AcousticPing[];
  damageArcs: DamageArc[];
  harvesterAlertLevel: number;
  harvesterBeamLock: boolean;
  customWaypoint: { x: number; z: number } | null;

  interactPrompt: LootPromptInfo | null;
  lootDrawer: ActiveLootDrawerState | null;
  bagItems: ItemStack[];
  lockboxItems: ItemStack[];
  lockboxSlots: number;

  radioMessage: { sender: string; text: string; urgent?: boolean } | null;
  statusToast: string | null;
  bossBar?: { name: string; hp: number; maxHp: number; phase: string } | null;
  isDead: boolean;
  isPaused: boolean;
  blackoutMode: boolean;

  // Open-World Expansion frozen contract with hud-map
  discoveredPoiIds: string[];
  totalPoiCount: number;
  discoveryToast: PoiDiscoveryToast | null;
  buildingsLootedCount: number;
  totalCratesCount: number;
  openedCratesCount: number;

  // v4 Stealth-Terror, Sustenance, Field Crafting & Sandbox Contracts frozen contract with ui-v4
  stealthNoisePct: number; // 0..100 live player acoustic signature
  stealthHearingRadiusM: number; // effective TriPod hearing radius in meters
  concealmentState: ConcealmentState; // 'HIDDEN' | 'CONCEALED' | 'EXPOSED' | 'SPOTTED'
  nearestHarvesterDistM: number; // meters to nearest alive Harvester (999 if none)
  wellFedRemainingSec: number; // >0 while canned_rations buff active
  optionalObjectives: OptionalObjectiveProgress[];
  craftableRecipeIds: FieldCraftRecipeId[];
}

export interface RaidManagerCallbacks {
  onHudUpdate: (snap: RaidHudSnapshot) => void;
  onRaidComplete: (result: RaidResult) => void;
  onPauseToggle: (paused: boolean) => void;
}

type OpenLootTarget =
  | { kind: 'crate'; ref: LootContainer }
  | { kind: 'vault'; ref: MapVault }
  | { kind: 'supply_drop'; ref: LootContainer }
  | { kind: 'distress_cache'; ref: LootContainer };

interface TimedPing {
  sourceX: number;
  sourceZ: number;
  intensity: number;
  kind: AcousticPing['kind'];
  ttl: number;
  maxTtl: number;
}

interface TimedDamageArc {
  sourceX: number;
  sourceZ: number;
  intensity: number;
  ttl: number;
  maxTtl: number;
}

interface SupplyDropState {
  triggered: boolean;
  landed: boolean;
  pos: THREE.Vector3;
  landingY: number;
  mesh: THREE.Group | null;
  doorMesh: THREE.Object3D | null;
  container: LootContainer | null;
}

interface DistressCacheState {
  triggered: boolean;
  pos: THREE.Vector3;
  poiId: string;
  poiName: string;
  mesh: THREE.Group | null;
  lidMesh: THREE.Object3D | null;
  ledMat: THREE.MeshStandardMaterial | null;
  container: LootContainer | null;
}

const EMPTY_LAYOUT: MapLayoutData = {
  roads: [],
  buildings: [],
  waterZones: [],
  zoneLabels: [],
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class RaidManager {
  private sceneRenderer: SceneRenderer;
  private input: typeof inputManager;
  private audio: typeof audioManager;
  private save: typeof saveManager;
  private callbacks: RaidManagerCallbacks;

  private chapter: ChapterDef | null = null;
  private blackoutMode = false;
  private map: BuiltMap | null = null;
  private weather: WeatherFX | null = null;
  private combatVfx: CombatVFX | null = null;
  private legBatcher: TriPodLegBatcher | null = null;
  private player: PlayerController | null = null;
  private tripods: TriPodAI[] = [];
  private rivals: RivalSquadAI[] = [];

  // Dynamic GPU resources created by RaidManager/CombatSystem (disposed cleanly on end!)
  private dynamicGeos: THREE.BufferGeometry[] = [];
  private dynamicMats: THREE.Material[] = [];

  // Raid runtime state
  private active = false;
  private finished = false;
  private paused = false;
  private modalBlocking = false;
  private timeSec = 0;
  private raidTimeSec = 0;

  // Extraction & Iron Choir hijack state
  private activeExtract: MapExtractPoint | null = null;
  private activeExtractDuration = 16;
  private extractAlarmCooldown = 0;
  private extractHijacked = false;
  private hijackerRival: RivalSquadAI | null = null;

  // Looting & Search Tension state
  private openLoot: OpenLootTarget | null = null;
  private lootSearchElapsed = 0;
  private lootSearchDuration = 0;
  private lootRevealedCount = 0;
  private openContainerAnchor = new THREE.Vector3();
  private openLootArchetype: ContainerArchetype = 'civilian_duffel';
  private openLootNoiseDb = 15;

  // Dynamic world events
  private thermalSweepNextTriggerSec = 112;
  private thermalSweepCountdown = 0;
  private thermalSweepActive = false;
  private thermalSweepRemaining = 0;
  private thermalSweepBurnToastCd = 0;
  private mapRevealedTimer = 0;
  private supplyDropTriggerSec = 64;
  private supplyDrop: SupplyDropState = {
    triggered: false,
    landed: false,
    pos: new THREE.Vector3(),
    landingY: 0,
    mesh: null,
    doorMesh: null,
    container: null,
  };
  private distressCacheTriggerSec = 48;
  private distressCache: DistressCacheState = {
    triggered: false,
    pos: new THREE.Vector3(),
    poiId: '',
    poiName: '',
    mesh: null,
    lidMesh: null,
    ledMat: null,
    container: null,
  };

  // Open-World Neighborhood Discovery, Stealth & Optional Sandbox Objectives Tracking
  private discoveredPoiIds = new Set<string>();
  private discoveryToast: (PoiDiscoveryToast & { ttl: number }) | null = null;
  private explorationScripBonus = 0;
  private initialCrateIds = new Set<string>();
  private playerOpenedContainerIds = new Set<string>();
  private lootedBuildingIndices = new Set<number>();
  private containerToBuildingIdx = new Map<string, number>();
  private playerLootedContainersById = new Map<string, ContainerArchetype>();
  private hackedTerminalIds = new Set<string>();
  private openedVaultIds = new Set<string>();
  private fieldCraftCount = 0;
  private completedOptionalIds = new Set<string>();
  private prevConcealmentState: ConcealmentState = 'CONCEALED';
  private stealthAlertCooldown = 0;
  private sprintAcousticPulseCd = 0;
  private acousticSpikeRadius = 0;

  // Spatial HUD & feedback feeds
  private hitmarkerKind: HitmarkerKind = 'none';
  private hitmarkerTimer = 0;
  private hitmarkerMaxTimer = 0.22;
  private radioMessage: { sender: string; text: string; urgent?: boolean; ttl: number } | null = null;
  private statusToast: { text: string; ttl: number } | null = null;
  private timedPings: TimedPing[] = [];
  private timedDamageArcs: TimedDamageArc[] = [];
  private customWaypoint: { x: number; z: number } | null = null;
  private currentPoiName = '';

  // Telemetry & Prologue Tutorial
  private logsFound: string[] = [];
  private kills = { harvesters: 0, stalkers: 0, ashRunners: 0, ironChoir: 0 };
  private processedDeadRivals = new Set<string>();
  private processedDeadTriPods = new Set<string>();
  private tutorialStep = 0;
  private tutorialMovedDist = 0;
  private tutorialFlareThrown = false;
  private lastPlayerPos = new THREE.Vector3();
  private lastCachedPrompt: LootPromptInfo | null = null;

  // Reusable projection scratch vector
  private readonly _projVec = new THREE.Vector3();

  constructor(
    sceneRenderer: SceneRenderer,
    input: typeof inputManager,
    audio: typeof audioManager,
    save: typeof saveManager,
    callbacks: RaidManagerCallbacks
  ) {
    this.sceneRenderer = sceneRenderer;
    this.input = input;
    this.audio = audio;
    this.save = save;
    this.callbacks = callbacks;
  }

  startRaid(chapter: ChapterDef, opts?: { blackoutMode?: boolean }): void {
    this.cleanupActiveRaid();

    this.chapter = chapter;
    // P0-13 safeguard: Prologue never runs in Blackout Mode
    this.blackoutMode = chapter.isTutorial ? false : Boolean(opts?.blackoutMode);
    this.active = true;
    this.finished = false;
    this.paused = false;
    this.modalBlocking = false;
    this.timeSec = 0;
    this.raidTimeSec = 0;

    this.activeExtract = null;
    this.activeExtractDuration = chapter.extractDelaySec;
    this.extractAlarmCooldown = 0;
    this.extractHijacked = false;
    this.hijackerRival = null;

    this.openLoot = null;
    this.lootSearchElapsed = 0;
    this.lootSearchDuration = 0;
    this.lootRevealedCount = 0;
    this.openLootArchetype = 'civilian_duffel';
    this.openLootNoiseDb = 15;

    this.thermalSweepNextTriggerSec = chapter.hasThermalSweep ? 115 : Infinity;
    this.thermalSweepCountdown = 0;
    this.thermalSweepActive = false;
    this.thermalSweepRemaining = 0;
    this.mapRevealedTimer = 0;

    this.supplyDropTriggerSec = chapter.hasSupplyDrop ? 64 : Infinity;
    this.supplyDrop = {
      triggered: false,
      landed: false,
      pos: new THREE.Vector3(),
      landingY: 0,
      mesh: null,
      doorMesh: null,
      container: null,
    };

    // Mid-raid Radio Distress Cache (~52s on Ch1-Ch4, ~65s on Prologue if exploring)
    this.distressCacheTriggerSec = chapter.isTutorial ? 65 : 52;
    this.distressCache = {
      triggered: false,
      pos: new THREE.Vector3(),
      poiId: '',
      poiName: '',
      mesh: null,
      lidMesh: null,
      ledMat: null,
      container: null,
    };

    // Reset neighborhood discovery, stealth & optional objective tracking
    this.discoveredPoiIds.clear();
    this.discoveryToast = null;
    this.explorationScripBonus = 0;
    this.initialCrateIds.clear();
    this.playerOpenedContainerIds.clear();
    this.lootedBuildingIndices.clear();
    this.containerToBuildingIdx.clear();
    this.playerLootedContainersById.clear();
    this.hackedTerminalIds.clear();
    this.openedVaultIds.clear();
    this.fieldCraftCount = 0;
    this.completedOptionalIds.clear();
    this.prevConcealmentState = 'CONCEALED';
    this.stealthAlertCooldown = 0;
    this.sprintAcousticPulseCd = 0;
    this.acousticSpikeRadius = 0;

    this.hitmarkerKind = 'none';
    this.hitmarkerTimer = 0;
    this.radioMessage = null;
    this.statusToast = null;
    this.timedPings = [];
    this.timedDamageArcs = [];
    this.customWaypoint = null;
    this.logsFound = [];
    this.kills = { harvesters: 0, stalkers: 0, ashRunners: 0, ironChoir: 0 };
    this.tutorialStep = 0;
    this.tutorialMovedDist = 0;
    this.tutorialFlareThrown = false;
    this.currentPoiName = chapter.pois[0]?.name ?? chapter.title;

    this.save.applyRaidStartBonuses();
    this.sceneRenderer.applyChapterAtmosphere(chapter, this.blackoutMode);
    this.sceneRenderer.applyGraphicsPreset(this.save.get().settings.graphics);

    // Build 3D World Map
    this.map = MapBuilder.build(chapter, this.sceneRenderer);
    this.sceneRenderer.scene.add(this.map.root);

    // Guarantee interior keycards in residential/clinic/office crates & index buildings/crates for exploration HUD
    this.ensureKeycardsInInteriorCrates(chapter);
    this.indexExplorationContainers();

    // WeatherFX & CombatVFX (wired to SceneRenderer's 6-light pool — ZERO extra PointLights!)
    this.weather = new WeatherFX(this.sceneRenderer.scene, this.sceneRenderer, (pos) => {
      if (this.player) {
        this.audio.playSpatial('thunder', pos, this.player.pos, this.player.yaw, 0.82, 170);
      }
    });
    this.weather.setFireSites(this.map.fireSites, this.map.shelterZones);
    this.weather.setGraphicsPreset(this.save.get().settings.graphics);

    this.combatVfx = new CombatVFX(this.sceneRenderer.scene, (pos, color, intensity, distance, ttl) => {
      this.sceneRenderer.pulseLight(pos, color, intensity, distance, ttl);
    });

    // Spawn Player (configure one-time Prologue tutorial +15 ammo safety net with Mara Vance warning)
    this.player = new PlayerController(this.map.playerSpawn, this.map.getHeightAt, this.save);
    this.player.setTutorialMode(Boolean(chapter.isTutorial), () => {
      this.showRadio(
        'DR. MARA VANCE // STATION 14',
        'Emergency 9mm clip — you burned through all your ammo! Scavenge homes and car trunks or field-craft ammo in your Pack [B]!',
        6.2,
        true
      );
    });
    this.lastPlayerPos.copy(this.player.pos);
    this.sceneRenderer.scene.add(this.player.root);

    // Initialize discoveredPoiIds with spawn district (calm Frame 1, no spawn toast spam!)
    this.initSpawnDistrictDiscovery(chapter);

    // Shared 6-draw-call InstancedMesh batcher for ALL TriPod legs across the raid (Blocker #1B!)
    const totalTriPods = this.map.harvesterSpawns.length + this.map.stalkerSpawns.length;
    this.legBatcher = new TriPodLegBatcher(Math.max(3, totalTriPods * 3), this.sceneRenderer.scene);

    const patrolGraph = (this.map as ExpandedBuiltMap).patrolGraph;

    // Spawn Harvesters (wired to city-wide PatrolGraph for true cross-neighborhood roaming!)
    this.map.harvesterSpawns.forEach((route, i) => {
      const isBoss = chapter.id === 'ch4' && i === 0;
      const tp = new TriPodAI(
        `harv_${i}`,
        'harvester',
        route,
        this.sceneRenderer.scene,
        this.blackoutMode,
        isBoss,
        this.map!.getHeightAt,
        this.legBatcher,
        patrolGraph
      );
      this.tripods.push(tp);
    });

    // Spawn Stalker-Probes (wired to city-wide PatrolGraph for neighborhood hunting packs!)
    this.map.stalkerSpawns.forEach((sp, i) => {
      const limit = this.map!.size * 0.5 - 10;
      const p1 = new THREE.Vector3(clamp(sp.x + 16, -limit, limit), 0, clamp(sp.z - 12, -limit, limit));
      const p2 = new THREE.Vector3(clamp(sp.x - 14, -limit, limit), 0, clamp(sp.z - 16, -limit, limit));
      const st = new TriPodAI(
        `stalk_${i}`,
        'stalker',
        [sp.clone(), p1, p2],
        this.sceneRenderer.scene,
        this.blackoutMode,
        false,
        this.map!.getHeightAt,
        this.legBatcher,
        patrolGraph
      );
      this.tripods.push(st);
    });

    // Enable dual-Harvester & Stalker-pack peer de-confliction so they spread across opposite halves of the city!
    for (let i = 0; i < this.tripods.length; i++) {
      this.tripods[i].setPeerTripods(this.tripods);
    }
    this.legBatcher.commit();

    // Spawn Ash-Runners & Iron Choir anchored to their respective neighborhoods
    let runnerIdx = 0;
    let choirIdx = 0;
    this.map.rivalSpawns.forEach((rs) => {
      const idx = rs.faction === 'iron_choir' ? choirIdx++ : runnerIdx++;
      const id = rs.faction === 'iron_choir' ? `choir_${idx}` : `run_${idx}`;
      const rival = new RivalSquadAI(
        id,
        rs.faction,
        rs.pos,
        this.sceneRenderer.scene,
        this.blackoutMode,
        idx,
        this.map!.getHeightAt
      );
      // Anchor each rival to its nearest neighborhood district for cohesive scavenging & garrison patrols
      let bestPoi = chapter.pois[0];
      let bestPoiD = Infinity;
      for (let p = 0; p < chapter.pois.length; p++) {
        const poi = chapter.pois[p];
        const d = Math.hypot(rs.pos.x - poi.x, rs.pos.z - poi.z);
        if (d < bestPoiD) {
          bestPoiD = d;
          bestPoi = poi;
        }
      }
      if (bestPoi) {
        rival.setDistrictAnchor(
          bestPoi.id,
          new THREE.Vector3(bestPoi.x, this.map!.getHeightAt(bestPoi.x, bestPoi.z), bestPoi.z),
          Math.max(26, bestPoi.radius * 0.72)
        );
      }
      this.rivals.push(rival);
    });

    // Prime camera immediately so frame 0 has crisp framing
    this.player.updateCamera(this.sceneRenderer.camera, this.map.colliders, this.map.getHeightAt, 0.016);

    this.input.setActive(true);
    this.audio.setSuppression(0);
    this.audio.setRainActive(true);
    void this.audio.setMusicMood('raid_calm');

    this.showRadio(
      'DR. MARA VANCE // STATION 14',
      chapter.isTutorial
        ? 'Insertion complete — Oakridge Suburbs. Move house to house and stay low — a Harvester patrols the North Timberline arterial.'
        : `Surface insertion confirmed at ${chapter.title}. Stay quiet, check your compass, and watch the sky.`,
      6.5,
      false
    );

    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  /**
   * Ensures at least 1-2 residential/clinic/office interior crates per chapter carry a
   * `conduit_keycard` so scavenging houses & clinics directly unlocks Vaults & Silent Conduits!
   */
  private ensureKeycardsInInteriorCrates(chapter: ChapterDef): void {
    if (!this.map) return;
    const targetCount = chapter.isTutorial ? 1 : 2;
    let existingCount = 0;
    for (let i = 0; i < this.map.crates.length; i++) {
      if (this.map.crates[i].items.some((s) => s.itemId === 'conduit_keycard')) {
        existingCount += 1;
      }
    }
    if (existingCount >= targetCount) return;

    const needed = targetCount - existingCount;
    const enterableBuildings = this.map.mapLayout.buildings.filter((b) => b.enterable);

    // Rank eligible non-objective crates: prefer indoor residential/clinic/office crates in distinct neighborhoods
    const candidates: { crate: LootContainer; score: number; districtKey: string }[] = [];
    for (let i = 0; i < this.map.crates.length; i++) {
      const c = this.map.crates[i];
      if (c.isObjective || c.items.some((s) => s.itemId === 'conduit_keycard')) continue;

      let insideEnterable = false;
      let catBonus = 0;
      for (let b = 0; b < enterableBuildings.length; b++) {
        const bld = enterableBuildings[b];
        const dx = c.pos.x - bld.x;
        const dz = c.pos.z - bld.z;
        const rot = -(bld.rotY ?? 0);
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;
        if (Math.abs(lx) <= bld.w * 0.5 + 1.2 && Math.abs(lz) <= bld.d * 0.5 + 1.2) {
          insideEnterable = true;
          if (bld.lootCategory === 'med' || bld.lootCategory === 'salvage') catBonus = 25;
          else catBonus = 15;
          break;
        }
      }
      const underRoof = insideEnterable || isUnderRoof(c.pos, this.map.colliders);
      const distSpawn = Math.hypot(c.pos.x - this.map.playerSpawn.x, c.pos.z - this.map.playerSpawn.z);

      let nearestPoiId = 'none';
      let nearestPoiD = Infinity;
      for (let p = 0; p < chapter.pois.length; p++) {
        const d = Math.hypot(c.pos.x - chapter.pois[p].x, c.pos.z - chapter.pois[p].z);
        if (d < nearestPoiD) {
          nearestPoiD = d;
          nearestPoiId = chapter.pois[p].id;
        }
      }

      const score =
        (insideEnterable ? 60 : underRoof ? 35 : 0) +
        catBonus +
        (c.rarity === 'medical' ? 14 : 0) +
        (distSpawn > 45 && distSpawn < 240 ? 12 : 0);
      candidates.push({ crate: c, score, districtKey: nearestPoiId });
    }

    candidates.sort((a, b) => b.score - a.score);
    const usedDistricts = new Set<string>();
    let added = 0;

    for (let pass = 0; pass < 2 && added < needed; pass++) {
      for (let i = 0; i < candidates.length && added < needed; i++) {
        const cand = candidates[i];
        if (cand.crate.items.some((s) => s.itemId === 'conduit_keycard')) continue;
        if (pass === 0 && usedDistricts.has(cand.districtKey)) continue;
        cand.crate.items.push({ itemId: 'conduit_keycard', qty: 1 });
        usedDistricts.add(cand.districtKey);
        added += 1;
      }
    }
  }

  /** Indexes initial world crates/vaults and maps indoor containers to enterable building indices. */
  private indexExplorationContainers(): void {
    if (!this.map) return;
    const buildings = this.map.mapLayout.buildings;

    const mapToBuilding = (id: string, pos: THREE.Vector3) => {
      this.initialCrateIds.add(id);
      for (let b = 0; b < buildings.length; b++) {
        const bld = buildings[b];
        if (!bld.enterable) continue;
        const dx = pos.x - bld.x;
        const dz = pos.z - bld.z;
        const rot = -(bld.rotY ?? 0);
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);
        const lx = dx * cosR - dz * sinR;
        const lz = dx * sinR + dz * cosR;
        if (Math.abs(lx) <= bld.w * 0.5 + 1.25 && Math.abs(lz) <= bld.d * 0.5 + 1.25) {
          this.containerToBuildingIdx.set(id, b);
          return;
        }
      }
    };

    for (let i = 0; i < this.map.crates.length; i++) {
      const c = this.map.crates[i];
      mapToBuilding(c.id, c.pos);
    }
    for (let i = 0; i < this.map.vaults.length; i++) {
      const v = this.map.vaults[i];
      mapToBuilding(v.id, v.pos);
    }
  }

  private initSpawnDistrictDiscovery(chapter: ChapterDef): void {
    if (!this.player || !this.map || chapter.pois.length === 0) return;
    let startPoi = chapter.pois[0];
    let bestD = Infinity;
    for (let i = 0; i < chapter.pois.length; i++) {
      const poi = chapter.pois[i];
      const d = Math.hypot(this.player.pos.x - poi.x, this.player.pos.z - poi.z);
      if (d < bestD) {
        bestD = d;
        startPoi = poi;
      }
    }
    this.discoveredPoiIds.add(startPoi.id);
    this.currentPoiName = startPoi.name;
    this.map.mapLayout.discoveredPoiIds = Array.from(this.discoveredPoiIds);
  }

  private recordContainerLooted(containerId: string): void {
    if (this.initialCrateIds.has(containerId)) {
      this.playerOpenedContainerIds.add(containerId);
    }
    const bIdx = this.containerToBuildingIdx.get(containerId);
    if (bIdx !== undefined) {
      this.lootedBuildingIndices.add(bIdx);
    }
  }

  private getOpenedCratesCount(): number {
    if (!this.map) return 0;
    let count = this.playerOpenedContainerIds.size;
    // Also count any initial crates fully emptied/opened if not already recorded
    for (let i = 0; i < this.map.crates.length; i++) {
      const c = this.map.crates[i];
      if (this.initialCrateIds.has(c.id) && !this.playerOpenedContainerIds.has(c.id) && (c.opened || c.items.length === 0)) {
        count += 1;
      }
    }
    for (let i = 0; i < this.map.vaults.length; i++) {
      const v = this.map.vaults[i];
      if (this.initialCrateIds.has(v.id) && !this.playerOpenedContainerIds.has(v.id) && (v.opened || v.items.length === 0)) {
        count += 1;
      }
    }
    return Math.min(this.initialCrateIds.size, count);
  }

  /** Alerts local TriPods and diverts the nearest alive Harvester across neighborhoods (175m+ pull!). */
  private alertNearestHarvesterMacro(
    noisePos: THREE.Vector3,
    radius: number,
    boostAwareness: number,
    fromPlayer = false
  ): void {
    let nearestHarv: TriPodAI | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive || tp.kind !== 'harvester') continue;
      const d = Math.hypot(tp.pos.x - noisePos.x, tp.pos.z - noisePos.z);
      if (d < bestD) {
        bestD = d;
        nearestHarv = tp;
      }
    }
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      const allowMacro = tp.kind !== 'harvester' || tp === nearestHarv;
      tp.alertToNoise(noisePos, radius, boostAwareness, fromPlayer, allowMacro);
    }
  }

  setPaused(paused: boolean): void {
    if (!this.active || this.finished) return;
    if (this.paused === paused) return;
    this.paused = paused;
    this.syncInputActive();
    if (paused) {
      this.input.exitPointerLock();
      this.audio.stopHarvesterPresence();
    }
    this.callbacks.onPauseToggle(paused);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  setModalBlocking(blocked: boolean): void {
    this.modalBlocking = blocked;
    if (blocked) {
      this.input.exitPointerLock();
      this.input.setActive(false);
    } else {
      this.syncInputActive();
    }
  }

  setGraphicsPreset(preset: GraphicsPreset): void {
    this.weather?.setGraphicsPreset(preset);
  }

  private syncInputActive(): void {
    const canControl = this.active && !this.finished && !this.paused && !this.modalBlocking;
    this.input.setActive(canControl);
  }

  private showRadio(sender: string, text: string, ttl = 5.5, urgent = false): void {
    this.radioMessage = { sender, text, urgent, ttl };
  }

  private showToast(text: string, ttl = 2.6): void {
    this.statusToast = { text, ttl };
  }

  private pushAcousticPing(sourcePos: THREE.Vector3, intensity: number, kind: AcousticPing['kind'], ttl = 0.85): void {
    if (!this.player) return;
    const dist = Math.hypot(sourcePos.x - this.player.pos.x, sourcePos.z - this.player.pos.z);
    if (dist < 1.2) return;
    this.timedPings.push({
      sourceX: sourcePos.x,
      sourceZ: sourcePos.z,
      intensity: clamp(intensity, 0.15, 1.0),
      kind,
      ttl,
      maxTtl: ttl,
    });
    if (this.timedPings.length > 16) this.timedPings.shift();
  }

  private pushDamageArc(sourcePos: THREE.Vector3 | undefined, intensity: number): void {
    if (!this.player || !sourcePos) return;
    this.timedDamageArcs.push({
      sourceX: sourcePos.x,
      sourceZ: sourcePos.z,
      intensity: clamp(intensity, 0.25, 1.0),
      ttl: 0.9,
      maxTtl: 0.9,
    });
    if (this.timedDamageArcs.length > 8) this.timedDamageArcs.shift();
  }

  private computeRelativeBearing(worldX: number, worldZ: number): number {
    if (!this.player) return 0;
    const dx = worldX - this.player.pos.x;
    const dz = worldZ - this.player.pos.z;
    const yaw = this.player.yaw;
    // Player forward = (-sin(yaw), -cos(yaw)), Player right = (cos(yaw), -sin(yaw))
    // bearingRad = 0 straight ahead (top), +PI/2 right, -PI/2 left, +-PI behind
    const fwdDot = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
    const rightDot = dx * Math.cos(yaw) + dz * -Math.sin(yaw);
    return Math.atan2(rightDot, fwdDot);
  }

  // ===========================================================================
  // LOOT DRAWER, BAG & QUICK-USE PUBLIC API (Frozen Contract #22)
  // ===========================================================================

  private getOpenItems(): ItemStack[] | null {
    if (!this.openLoot) return null;
    return this.openLoot.ref.items;
  }

  private markOpenContainerEmptyIfNeeded(): void {
    if (!this.openLoot) return;
    if (this.openLoot.ref.items.length === 0) {
      this.openLoot.ref.opened = true;
      if (this.openLoot.ref.ledMat) {
        this.openLoot.ref.ledMat.emissiveIntensity = 0.25;
      }
      this.closeLootDrawer();
    }
  }

  takeLootItem(index: number): void {
    if (!this.player || !this.openLoot) return;
    const items = this.getOpenItems();
    if (!items || index < 0 || index >= items.length || index >= this.lootRevealedCount) return;

    const stack = items[index];
    if (!this.player.addLootToBackpack(stack.itemId, 1)) {
      this.showToast('PACK AT MAX CAPACITY — SECURE IN SAFE OR DROP SCRAP');
      this.audio.playSynthCue('dry_click', 0.5);
      return;
    }

    stack.qty -= 1;
    if (stack.qty <= 0) {
      items.splice(index, 1);
      this.lootRevealedCount = Math.max(0, Math.min(this.lootRevealedCount - 1, items.length));
    }
    this.audio.playSfx('ui_click', 0.8);
    this.showToast(`LOOTED ${LOOT_ITEMS[stack.itemId]?.name?.toUpperCase() ?? stack.itemId}`);
    this.markOpenContainerEmptyIfNeeded();
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  takeLootToLockbox(index: number): void {
    if (!this.player || !this.openLoot) return;
    const items = this.getOpenItems();
    if (!items || index < 0 || index >= items.length || index >= this.lootRevealedCount) return;

    const stack = items[index];
    if (!this.player.addItemToLockbox(stack.itemId, 1)) {
      this.showToast('TITANIUM SAFE LOCKBOX FULL');
      this.audio.playSynthCue('dry_click', 0.5);
      return;
    }

    stack.qty -= 1;
    if (stack.qty <= 0) {
      items.splice(index, 1);
      this.lootRevealedCount = Math.max(0, Math.min(this.lootRevealedCount - 1, items.length));
    }
    this.audio.playSfx('ui_click', 0.85);
    this.showToast(`SECURED ${LOOT_ITEMS[stack.itemId]?.name?.toUpperCase() ?? stack.itemId} IN LOCKBOX`);
    this.markOpenContainerEmptyIfNeeded();
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  useLootItemImmediately(index: number): void {
    if (!this.player || !this.openLoot) return;
    const items = this.getOpenItems();
    if (!items || index < 0 || index >= items.length || index >= this.lootRevealedCount) return;

    const stack = items[index];
    const def = LOOT_ITEMS[stack.itemId];
    if (!def?.usableInRaid || def.usableInRaid === 'keycard') {
      this.takeLootItem(index);
      return;
    }

    const consumedItemId = stack.itemId;
    stack.qty -= 1;
    if (stack.qty <= 0) {
      items.splice(index, 1);
      this.lootRevealedCount = Math.max(0, Math.min(this.lootRevealedCount - 1, items.length));
    }
    this.markOpenContainerEmptyIfNeeded();
    this.closeLootDrawer();
    this.startUsableLootChannel(consumedItemId);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  takeAllLoot(): void {
    if (!this.player || !this.openLoot) return;
    const items = this.getOpenItems();
    if (!items) return;

    let taken = 0;
    let blocked = false;
    // Take all currently revealed items (or if already searched, all items)
    let i = 0;
    while (i < items.length && i < this.lootRevealedCount) {
      const stack = items[i];
      let stackFullyTaken = true;
      while (stack.qty > 0) {
        if (this.player.addLootToBackpack(stack.itemId, 1)) {
          stack.qty -= 1;
          taken += 1;
        } else {
          stackFullyTaken = false;
          blocked = true;
          break;
        }
      }
      if (stackFullyTaken) {
        items.splice(i, 1);
        this.lootRevealedCount = Math.max(0, this.lootRevealedCount - 1);
      } else {
        i += 1;
      }
    }

    if (taken > 0) {
      this.audio.playSfx('ui_click', 0.85);
      this.showToast(blocked ? `LOOTED ${taken} ITEM(S) — PACK FULL` : `LOOTED ALL (${taken})`);
    } else if (blocked) {
      this.showToast('PACK FULL — SECURE IN LOCKBOX OR DROP ITEMS');
    }

    this.markOpenContainerEmptyIfNeeded();
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  closeLootDrawer(): void {
    if (!this.openLoot) return;
    this.openLoot = null;
    this.lootSearchElapsed = 0;
    this.lootSearchDuration = 0;
    this.lootRevealedCount = 0;
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  moveBagItemToLockbox(bagIndex: number): void {
    if (!this.player) return;
    const item = this.player.backpack[bagIndex];
    if (!item) return;
    if (this.player.secureItemInLockbox(bagIndex)) {
      this.audio.playSfx('ui_click', 0.85);
      this.showToast(`LOCKED ${LOOT_ITEMS[item.itemId]?.name?.toUpperCase() ?? item.itemId}`);
    } else {
      this.showToast('TITANIUM SAFE LOCKBOX FULL');
    }
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  useBagItem(bagIndex: number): void {
    if (!this.player || !this.player.alive) return;
    const stack = this.player.backpack[bagIndex];
    if (!stack) return;
    const def = LOOT_ITEMS[stack.itemId];
    if (!def?.usableInRaid || def.usableInRaid === 'keycard') {
      this.showToast('CANNOT USE THIS ITEM IN THE FIELD');
      return;
    }

    const itemId = stack.itemId;
    stack.qty -= 1;
    if (stack.qty <= 0) this.player.backpack.splice(bagIndex, 1);
    this.startUsableLootChannel(itemId);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  dropBagItem(bagIndex: number): void {
    if (!this.player) return;
    const stack = this.player.backpack[bagIndex];
    if (!stack) return;
    stack.qty -= 1;
    if (stack.qty <= 0) this.player.backpack.splice(bagIndex, 1);
    this.audio.playSfx('ui_click', 0.6);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  /** Returns combined item count across backpack (`bagItems`) and Titanium Safe Lockbox (`lockboxItems`). */
  getTotalItemCount(itemId: string): number {
    if (!this.player) return 0;
    let total = 0;
    for (let i = 0; i < this.player.backpack.length; i++) {
      const s = this.player.backpack[i];
      if (s.itemId === itemId) total += s.qty;
    }
    for (let i = 0; i < this.player.lockbox.length; i++) {
      const s = this.player.lockbox[i];
      if (s && s.itemId === itemId) total += s.qty;
    }
    return total;
  }

  private computeCraftableRecipeIds(): FieldCraftRecipeId[] {
    if (!this.player || !this.player.alive) return [];
    const craftable: FieldCraftRecipeId[] = [];
    for (let r = 0; r < FIELD_CRAFT_RECIPES.length; r++) {
      const recipe = FIELD_CRAFT_RECIPES[r];
      let hasAll = true;
      for (let k = 0; k < recipe.ingredients.length; k++) {
        const ing = recipe.ingredients[k];
        if (this.getTotalItemCount(ing.itemId) < ing.qty) {
          hasAll = false;
          break;
        }
      }
      if (hasAll) {
        craftable.push(recipe.id);
      }
    }
    return craftable;
  }

  /**
   * Fabricates an in-raid survival item using `FIELD_CRAFT_RECIPES`, deducting ingredients cleanly
   * from `bagItems` first (protecting `lockboxItems` whenever possible), granting output, playing
   * `craft_fabricate`, updating `'field_craft'` optional objectives, and pushing fresh HUD snapshot.
   */
  craftFieldItem(recipeId: FieldCraftRecipeId): boolean {
    if (!this.player || !this.player.alive || this.finished) return false;
    const recipe = FIELD_CRAFT_RECIPES.find((r) => r.id === recipeId);
    if (!recipe) return false;

    for (let i = 0; i < recipe.ingredients.length; i++) {
      const ing = recipe.ingredients[i];
      if (this.getTotalItemCount(ing.itemId) < ing.qty) {
        this.audio.playSynthCue('dry_click', 0.5);
        this.showToast('MISSING FABRICATION MATERIALS');
        return false;
      }
    }

    // Deduct ingredients preferring backpack first so Titanium Safe Lockbox stays protected!
    for (let i = 0; i < recipe.ingredients.length; i++) {
      const ing = recipe.ingredients[i];
      let rem = ing.qty;

      let bIdx = 0;
      while (bIdx < this.player.backpack.length && rem > 0) {
        const stack = this.player.backpack[bIdx];
        if (stack.itemId !== ing.itemId) {
          bIdx += 1;
          continue;
        }
        const take = Math.min(stack.qty, rem);
        stack.qty -= take;
        rem -= take;
        if (stack.qty <= 0) {
          this.player.backpack.splice(bIdx, 1);
        } else {
          bIdx += 1;
        }
      }

      for (let lIdx = 0; lIdx < this.player.lockbox.length && rem > 0; lIdx++) {
        const stack = this.player.lockbox[lIdx];
        if (!stack || stack.itemId !== ing.itemId) continue;
        const take = Math.min(stack.qty, rem);
        stack.qty -= take;
        rem -= take;
        if (stack.qty <= 0) {
          this.player.lockbox[lIdx] = null;
        }
      }
    }

    let directApplySuffix = '';
    if (recipe.grantConsumable) {
      this.player.consumables[recipe.grantConsumable] =
        (this.player.consumables[recipe.grantConsumable] ?? 0) + 1;
    } else if (recipe.grantItem) {
      const { itemId, qty } = recipe.grantItem;
      if (!this.player.addLootToBackpack(itemId, qty)) {
        // Bag is at 130% hard cap -> apply directly so fabricated item is never wasted!
        for (let c = 0; c < qty; c++) {
          if (itemId === 'ammo_tin') {
            const res = this.player.applyAmmoTinEffect();
            directApplySuffix = ` (+${res.roundsAdded} RDS LOADED)`;
          } else if (itemId === 'armor_plate') {
            const res = this.player.applyArmorPlateEffect();
            directApplySuffix = ` (+${res.restored} ARMOR APPLIED)`;
          } else if (!this.player.addItemToLockbox(itemId, 1)) {
            this.player.backpack.push({ itemId, qty: 1 });
          }
        }
      }
    }

    this.fieldCraftCount += 1;
    this.player.noiseLevel = Math.max(this.player.noiseLevel, 15);
    this.audio.playSynthCue('craft_fabricate', 0.75);
    this.input.haptic?.('medium');
    this.showToast(`FABRICATED: ${recipe.name.toUpperCase()}${directApplySuffix}`, 3.0);
    this.evaluateOptionalObjectives(true);
    this.callbacks.onHudUpdate(this.getSnapshot());
    return true;
  }

  setCustomWaypoint(worldX: number, worldZ: number): void {
    this.customWaypoint = { x: worldX, z: worldZ };
    this.audio.playSfx('ui_click', 0.7);
    this.showToast('CUSTOM WAYPOINT PINNED');
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  clearCustomWaypoint(): void {
    this.customWaypoint = null;
    this.audio.playSfx('ui_click', 0.6);
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  triggerQuickUse(kind: 'med' | 'plate' | 'suture' | 'ammo' | 'flare' | 'emp'): void {
    if (!this.player || !this.player.alive || this.paused || this.finished) return;

    if (kind === 'flare') {
      this.deployDecoyFlare();
      return;
    }
    if (kind === 'emp') {
      this.deployEmpCharge();
      return;
    }
    if (kind === 'plate') {
      if (this.player.armor >= this.player.maxArmor && this.player.maxArmor > 0) {
        this.showToast('ARMOR INTEGRITY ALREADY FULL');
        return;
      }
      if (!this.player.consumeBagItem('armor_plate')) {
        this.showToast('NO CERAMIC STRIKE PLATES IN PACK');
        return;
      }
      this.startUsableLootChannel('armor_plate');
      return;
    }
    if (kind === 'suture') {
      if (this.player.bleeding === 0 && !this.player.legTrauma && this.player.hp >= this.player.maxHp - 1) {
        this.showToast('VITALS STABLE');
        return;
      }
      if (!this.player.consumeBagItem('suture_kit')) {
        this.showToast('NO FIELD SUTURE KITS IN PACK');
        return;
      }
      this.startUsableLootChannel('suture_kit');
      return;
    }
    if (kind === 'ammo') {
      if (!this.player.consumeBagItem('ammo_tin')) {
        this.showToast('NO SURPLUS AMMO TINS IN PACK');
        return;
      }
      this.startUsableLootChannel('ammo_tin');
      return;
    }

    // Smart Context MED button (fixes P1-8: chooses Auto-Injector when critically low HP or leg trauma!)
    const p = this.player;
    const needHeal = p.bleeding > 0 || p.legTrauma || p.hp < p.maxHp - 1;
    if (!needHeal) {
      this.showToast('VITALS STABLE');
      return;
    }
    const wraps = p.consumables.bandage ?? 0;
    const injectors = p.consumables.med_injector ?? 0;
    const sutures = p.getBagItemCount('suture_kit');

    // Prefer Auto-Injector if critical HP (< 55%) or Leg Trauma; else Bandage for bleed/top-off; fallback to Suture Kit
    if (injectors > 0 && (p.hp < p.maxHp * 0.55 || p.legTrauma || wraps === 0)) {
      p.consumables.med_injector -= 1;
      p.startAction({
        kind: 'heal_inject',
        label: 'INJECTING AUTO-MED',
        duration: 1.2,
        onComplete: () => {
          const res = p.applyMedInjectorEffect();
          this.audio.playSfx('heal', 0.9);
          this.input.haptic('medium');
          this.showToast(`+${res.healed} HP // ADRENALINE SURGE (10s)`);
        },
        onCancel: () => {
          p.consumables.med_injector += 1;
          this.showToast('INJECTION CANCELLED');
        },
      });
      return;
    }

    if (wraps > 0) {
      p.consumables.bandage -= 1;
      p.startAction({
        kind: 'heal_wrap',
        label: 'APPLYING WRAP',
        duration: 1.8,
        onComplete: () => {
          const res = p.applyBandageEffect();
          this.audio.playSfx('heal', 0.85);
          this.input.haptic('medium');
          this.showToast(res.stoppedBleed ? `BLEEDING SEALED (+${res.healed} HP)` : `WOUNDS DRESSED (+${res.healed} HP)`);
        },
        onCancel: () => {
          p.consumables.bandage += 1;
          this.showToast('BANDAGING CANCELLED');
        },
      });
      return;
    }

    if (sutures > 0 && p.consumeBagItem('suture_kit')) {
      this.startUsableLootChannel('suture_kit');
      return;
    }

    this.showToast('OUT OF MEDICAL SUPPLIES');
  }

  private refundCancelledUsableItem(itemId: string): void {
    if (!this.player) return;
    if (!this.player.addLootToBackpack(itemId, 1)) {
      if (!this.player.addItemToLockbox(itemId, 1)) {
        this.player.backpack.push({ itemId, qty: 1 });
      }
    }
  }

  private startUsableLootChannel(itemId: string): void {
    const p = this.player;
    if (!p) return;

    if (itemId === 'armor_plate') {
      p.startAction({
        kind: 'plate',
        label: 'INSERTING STRIKE PLATE',
        duration: 2.4,
        onComplete: () => {
          const res = p.applyArmorPlateEffect();
          this.audio.playSynthCue('plate_insert', 0.9);
          this.input.haptic('medium');
          this.showToast(
            res.salvagedTier1
              ? `SALVAGED TIER-1 VEST EQUIPPED (+${res.restored} ARMOR)`
              : `STRIKE PLATE SEATED (+${res.restored} ARMOR)`
          );
        },
        onCancel: () => {
          this.refundCancelledUsableItem('armor_plate');
          this.showToast('PLATE SWAP CANCELLED');
        },
      });
    } else if (itemId === 'suture_kit') {
      p.startAction({
        kind: 'suture',
        label: 'FIELD SUTURING',
        duration: 2.6,
        onComplete: () => {
          const res = p.applySutureKitEffect();
          this.audio.playSfx('heal', 0.92);
          this.input.haptic('medium');
          this.showToast(`TRAUMA & BLEED CURED (+${res.healed} HP)`);
        },
        onCancel: () => {
          this.refundCancelledUsableItem('suture_kit');
          this.showToast('SUTURE CANCELLED');
        },
      });
    } else if (itemId === 'ammo_tin') {
      p.startAction({
        kind: 'ammo',
        label: 'UNPACKING AMMO TIN',
        duration: 1.5,
        onComplete: () => {
          const res = p.applyAmmoTinEffect();
          this.audio.playSfx('reload', 0.88);
          this.input.haptic('light');
          this.showToast(`+${res.roundsAdded} ROUNDS LOADED (${res.weaponName.toUpperCase()})`);
        },
        onCancel: () => {
          this.refundCancelledUsableItem('ammo_tin');
          this.showToast('AMMO UNPACK CANCELLED');
        },
      });
    } else if (itemId === 'canned_rations') {
      p.startAction({
        kind: 'eat_ration',
        label: 'CONSUMING RATIONS',
        duration: 1.5,
        onComplete: () => {
          const res = p.applyRationEffect();
          this.audio.playSfx('heal', 0.8);
          this.input.haptic('light');
          this.showToast(`+${res.healed} HP · +${res.staminaRestored} STAMINA // WELL-FED (25s)`);
        },
        onCancel: () => {
          this.refundCancelledUsableItem('canned_rations');
          this.showToast('RATION CANCELLED');
        },
      });
    }
  }

  private deployDecoyFlare(): void {
    if (!this.player || !this.weather) return;
    if ((this.player.consumables.decoy_flare ?? 0) <= 0) {
      this.showToast('NO DECOY FLARES REMAINING');
      return;
    }
    this.player.consumables.decoy_flare -= 1;
    this.player.cancelAction();
    this.player.rig.triggerThrow(0.46);
    const aimDir = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(this.sceneRenderer.camera.quaternion)
      .normalize();
    const origin = this.player.getThrowHandPosition();
    this.weather.spawnFlare(origin, aimDir);
    const estFlarePos = origin.clone().addScaledVector(aimDir, 12);
    this.alertNearestHarvesterMacro(estFlarePos, 105, 38, false);
    this.audio.playSfx('flare_throw', 0.9);
    this.input.haptic('light');
    this.tutorialFlareThrown = true;
    this.showRadio('TACTICAL', 'Acoustic Decoy Flare deployed — drawing nearby TriPods & rivals.', 4.5);
  }

  private deployEmpCharge(): void {
    if (!this.player || !this.map || !this.combatVfx) return;
    if ((this.player.consumables.emp_charge ?? 0) <= 0) {
      this.showToast('NO EMP ARC CHARGES REMAINING');
      return;
    }
    this.player.consumables.emp_charge -= 1;
    this.player.cancelAction();
    this.player.rig.triggerThrow(0.46);
    const aimDir = new THREE.Vector3(0, 0, -1)
      .applyQuaternion(this.sceneRenderer.camera.quaternion)
      .normalize();
    const origin = this.player.getEyePosition();

    const res = CombatSystem.detonateEmp(
      origin,
      aimDir,
      this.map.colliders,
      this.map.getHeightAt,
      this.tripods,
      this.rivals,
      this.combatVfx,
      (r, killer) => this.handleRivalDeath(r, killer)
    );
    this.audio.playSfx('emp_blast', 0.96);
    this.input.haptic('heavy');
    this.player.addShake(0.28);
    this.showRadio(
      'TACTICAL',
      res.stunnedCount > 0
        ? `EMP Arc overloaded ${res.stunnedCount} TriPod unit(s) for 8s!`
        : res.rivalsHit > 0
        ? `EMP Arc disrupted ${res.rivalsHit} hostile(s)!`
        : 'EMP Arc Charge detonated.',
      4.2
    );
  }

  abortRaid(): void {
    if (!this.active || this.finished) return;
    this.paused = false;
    this.modalBlocking = false;
    this.completeRaid(false, 'Emergency Tunnel Signal Cut (Aborted)');
  }

  // ===========================================================================
  // MAIN SIMULATION LOOP
  // ===========================================================================

  update(dtRaw: number): void {
    if (!this.active || this.finished || !this.player || !this.map || !this.weather || !this.combatVfx || !this.chapter) {
      return;
    }
    const dt = Math.min(0.05, Math.max(0.0001, dtRaw));

    if (this.paused) {
      this.sceneRenderer.render(0);
      return;
    }

    this.timeSec += dt;
    this.raidTimeSec += dt;
    this.mapRevealedTimer = Math.max(0, this.mapRevealedTimer - dt);
    this.stealthAlertCooldown = Math.max(0, this.stealthAlertCooldown - dt);
    this.sprintAcousticPulseCd = Math.max(0, this.sprintAcousticPulseCd - dt);
    this.acousticSpikeRadius = Math.max(0, this.acousticSpikeRadius - dt * 68);
    this.hitmarkerTimer = Math.max(0, this.hitmarkerTimer - dt);
    if (this.hitmarkerTimer <= 0) this.hitmarkerKind = 'none';

    if (this.radioMessage) {
      this.radioMessage.ttl -= dt;
      if (this.radioMessage.ttl <= 0) this.radioMessage = null;
    }
    if (this.statusToast) {
      this.statusToast.ttl -= dt;
      if (this.statusToast.ttl <= 0) this.statusToast = null;
    }
    if (this.discoveryToast) {
      this.discoveryToast.ttl -= dt;
      if (this.discoveryToast.ttl <= 0) this.discoveryToast = null;
    }

    // Decay directional acoustic pings & incoming damage arcs
    for (let i = this.timedPings.length - 1; i >= 0; i--) {
      this.timedPings[i].ttl -= dt;
      if (this.timedPings[i].ttl <= 0) this.timedPings.splice(i, 1);
    }
    for (let i = this.timedDamageArcs.length - 1; i >= 0; i--) {
      this.timedDamageArcs[i].ttl -= dt;
      if (this.timedDamageArcs[i].ttl <= 0) this.timedDamageArcs.splice(i, 1);
    }

    const input = this.input.consumeFrame();

    // Compute nearest Harvester & threat for adaptive framing, cover checks, Aim Assist & patrol-to-combat stance
    let nearestHarv = 999;
    let nearestThreatPos: THREE.Vector3 | null = null;
    let nearestThreatDist = 999;
    let maxTriPodAlert = 0;
    let anyTripodAlerted = false;
    const aimCandidates: AimAssistCandidate[] = [];

    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive) continue;
      const alertLvl = tp.getPlayerAlertLevel(this.player.pos);
      if (alertLvl > maxTriPodAlert) maxTriPodAlert = alertLvl;
      if (alertLvl >= 0.4) anyTripodAlerted = true;
      const d = tp.pos.distanceTo(this.player.pos);
      if (tp.kind === 'harvester' && d < nearestHarv) nearestHarv = d;
      if (d < nearestThreatDist) {
        nearestThreatDist = d;
        nearestThreatPos = tp.pos;
      }
      aimCandidates.push({ id: `${tp.id}_eye`, pos: tp.eyeWorldPos, radius: tp.getWeakpointRadii().eye });
      aimCandidates.push({ id: `${tp.id}_vent`, pos: tp.ventWorldPos, radius: tp.getWeakpointRadii().vent });
    }
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      if (!r.alive) continue;
      if (r.isTrackingPlayer()) {
        maxTriPodAlert = Math.max(maxTriPodAlert, 0.6);
      }
      const d = r.pos.distanceTo(this.player.pos);
      if (d < nearestThreatDist) {
        nearestThreatDist = d;
        nearestThreatPos = r.pos;
      }
      aimCandidates.push({
        id: r.id,
        pos: new THREE.Vector3(r.pos.x, r.pos.y + (r.isCrouching ? 0.72 : 1.12), r.pos.z),
        radius: 0.48,
      });
    }

    // 1. UPDATE PLAYER (includes 1.6s KIA physical collapse sequence when dead!)
    const isTouch = this.input.shouldShowTouchControls() || this.input.isTouch();
    this.player.update(
      dt,
      this.timeSec,
      input,
      this.sceneRenderer.camera,
      this.map.colliders,
      this.map.size * 0.5,
      this.map.getHeightAt,
      nearestHarv,
      nearestThreatPos,
      aimCandidates,
      isTouch,
      {
        onBleedPulse: () => {
          this.audio.playSfx('bleed_heartbeat', this.player!.bleeding === 2 ? 0.9 : 0.65);
        },
        onFootstep: (_footPos, _isLeft) => {
          if (this.player && !this.player.isCrouching) {
            this.audio.playSynthCue('footstep', this.player.isSprinting ? 0.42 : 0.24);
          }
        },
      },
      maxTriPodAlert
    );

    // Handle 1.6s KIA death sequence completion cleanly
    if (!this.player.alive) {
      this.audio.stopHarvesterPresence();
      this.closeLootDrawer();
      this.weather.update(dt, this.timeSec, this.player.pos, this.map.getHeightAt, this.map.colliders, this.sceneRenderer.camera.position);
      this.combatVfx.update(dt, this.map.getHeightAt);
      this.player.updateCamera(this.sceneRenderer.camera, this.map.colliders, this.map.getHeightAt, dt);
      this.audio.setSuppression(0.75);
      this.sceneRenderer.updatePostAndLights(this.player.pos, this.timeSec, 0.92, 0.72, this.weather.lightningIntensity);
      this.sceneRenderer.render(dt);
      this.callbacks.onHudUpdate(this.getSnapshot());
      if (this.player.deathSequenceComplete) {
        this.completeRaid(false);
      }
      return;
    }

    this.tutorialMovedDist += this.player.pos.distanceTo(this.lastPlayerPos);
    this.lastPlayerPos.copy(this.player.pos);

    // Open-street sprinting projects a 58-75m acoustic signature that alerts Stalkers & diverts roaming Harvesters!
    if (this.player.isSprinting && this.player.isMoving && this.sprintAcousticPulseCd <= 0) {
      this.sprintAcousticPulseCd = 0.65;
      const sprintRadius = this.player.underRoof
        ? Math.round(this.player.noiseLevel * 0.52)
        : Math.max(58, Math.round(this.player.noiseLevel * 0.85));
      this.alertNearestHarvesterMacro(
        this.player.pos,
        sprintRadius,
        this.player.underRoof ? 9 : 19,
        true
      );
    }

    // 2. AUTO-CLOSE QUICK-LOOT STRIP ON WALK-AWAY / ROLL / FIRE & PROGRESSIVE SEARCH REVEAL
    if (this.openLoot) {
      const distLoot = this.player.pos.distanceTo(this.openContainerAnchor);
      if (distLoot > 4.4 || this.player.rollTimer > 0) {
        this.closeLootDrawer();
      } else if (this.lootSearchDuration > 0 && this.lootSearchElapsed < this.lootSearchDuration) {
        this.lootSearchElapsed = Math.min(this.lootSearchDuration, this.lootSearchElapsed + dt);
        const total = this.openLoot.ref.items.length;
        const frac = this.lootSearchElapsed / Math.max(0.05, this.lootSearchDuration);
        this.lootRevealedCount = Math.min(total, Math.max(1, Math.floor(frac * total) + (frac >= 1 ? 1 : 0)));
        if (this.lootSearchElapsed >= this.lootSearchDuration) {
          this.lootRevealedCount = total;
          if (
            this.openLoot.kind === 'crate' ||
            this.openLoot.kind === 'supply_drop' ||
            this.openLoot.kind === 'distress_cache'
          ) {
            this.openLoot.ref.searched = true;
          }
        }
      }
    }

    // 3. PLAYER INPUT ACTIONS (Swap, Direct Slot 1/2, Reload, Quick-Use, Flare, EMP, Fire, Interact)
    if (input.selectSlot !== -1) {
      if (this.player.selectWeaponSlot(input.selectSlot)) {
        this.audio.playSfx('ui_click', 0.72);
      }
    } else if (input.swapPressed) {
      if (this.player.swapWeapon()) {
        this.audio.playSfx('ui_click', 0.72);
      }
    }
    if (input.reloadPressed) {
      if (this.player.startReload()) {
        this.audio.playSfx('reload', 0.84);
      } else if (this.player.getActiveSlot().reserve <= 0 && this.player.getActiveSlot().mag < this.player.getActiveWeapon().magSize) {
        this.audio.playSynthCue('dry_click', 0.65);
        this.showToast(
          this.player.getBagItemCount('ammo_tin') > 0
            ? 'NO RESERVE AMMO — UNPACK AMMO TIN IN PACK [B]!'
            : 'OUT OF RESERVE AMMO — SCAVENGE OR CRAFT AMMO IN PACK [B]!'
        );
      }
    }
    if (input.healPressed) {
      this.triggerQuickUse('med');
    }
    if (input.platePressed) {
      this.triggerQuickUse('plate');
    }
    if (input.useQuickItem === 'ammo') {
      this.triggerQuickUse('ammo');
    } else if (input.useQuickItem === 'suture') {
      this.triggerQuickUse('suture');
    }
    if (input.flarePressed) {
      this.deployDecoyFlare();
    }
    if (input.empPressed) {
      this.deployEmpCharge();
    }

    // Firing (with XR-9 0.22s pre-charge + dry-fire click + full CombatVFX!)
    if (!this.openLoot) {
      const fire = this.player.handleTrigger(
        input.fireHeld,
        dt,
        () => this.audio.playSynthCue('charge_whine', 0.75),
        () => {
          this.audio.playSynthCue('dry_click', 0.85);
          if (this.player!.reloadTimer > 0) {
            this.audio.playSfx('reload', 0.82);
            this.showToast('MAGAZINE EMPTY — RELOADING');
          } else {
            this.showToast(
              this.player!.getBagItemCount('ammo_tin') > 0
                ? 'MAGAZINE EMPTY — UNPACK AMMO TIN OR SWAP WEAPON!'
                : 'OUT OF AMMO — SCAVENGE OR FIELD-CRAFT AMMO IN PACK [B]!'
            );
          }
        }
      );
      if (fire) {
        const fb = CombatSystem.executePlayerShot(
          fire.def,
          fire.noiseRadius,
          this.player,
          this.sceneRenderer.camera,
          this.map.colliders,
          this.map.getHeightAt,
          this.rivals,
          this.tripods,
          this.combatVfx,
          this.audio,
          this.save,
          isTouch,
          (r, killer) => this.handleRivalDeath(r, killer),
          (tp, killer) => this.handleTriPodDeath(tp, killer),
          (_pos, effRadius) => {
            const projected = effRadius >= 58 ? Math.min(175, Math.round(effRadius * 1.48)) : Math.round(effRadius);
            this.acousticSpikeRadius = Math.max(this.acousticSpikeRadius, projected);
          }
        );
        this.input.haptic(
          fb.killed || fire.def.id === 'xr9'
            ? 'heavy'
            : fb.crit || fb.armorBroken
            ? 'medium'
            : 'light'
        );
        if (fb.hitmarkerKind !== 'none') {
          this.hitmarkerKind = fb.hitmarkerKind;
          this.hitmarkerMaxTimer = fb.killed ? 0.32 : 0.2;
          this.hitmarkerTimer = this.hitmarkerMaxTimer;
        }
        if (fb.eventToast) {
          this.showToast(fb.eventToast, 3.0);
        }
        if (fb.killedLabel) {
          this.showRadio('COMBAT LOG', fb.killedLabel, 3.6);
        }
      }
    }

    if (input.interactPressed) {
      this.handleInteract();
    }

    // 4. UPDATE DYNAMIC MID-RAID EVENTS (Radio Distress Cache + Supply Pod Drop + TriPod Thermal Sweep!)
    this.updateDynamicEvents(dt);

    // 5. UNIFIED 3-WAY PvPvE SIMULATION
    const playerTarget: HumanTarget = {
      id: 'player',
      faction: 'player',
      pos: this.player.pos,
      eyeHeight: this.player.getEyeHeight(),
      noiseLevel: this.player.noiseLevel,
      isCrouching: this.player.isCrouching,
      inCover: this.player.inCover,
      underRoof: this.player.underRoof,
      lastLoudShotAge: this.player.lastLoudShotAge,
      alive: this.player.alive,
      applyDamage: (d, ap, bc, src, attackerPos, isHeavy) => {
        const res = this.player!.applyDamage(d, ap, bc, src, attackerPos, isHeavy);
        if (res.hpDmg > 0.5 || res.armorDmg > 0.5) {
          this.input.haptic(res.hpDmg > 16 || res.armorBroken ? 'heavy' : 'medium');
          this.pushDamageArc(attackerPos, clamp((res.hpDmg + res.armorDmg) / 28, 0.35, 1.0));
        }
        if (res.armorBroken) {
          this.audio.playSynthCue('armor_break', 0.92);
          this.showToast('ARMOR PLATES SHATTERED!', 3.0);
        }
        if (res.adrenalineTriggered) {
          this.showToast('ADRENALINE RUSH — GET TO COVER!', 3.2);
        }
      },
    };
    const allHumans: HumanTarget[] = [playerTarget, ...this.rivals];

    // Update TriPods (Harvesters & Stalkers) — 2005 War of the Worlds Spatial-Filtered Audio & Seismic Dread!
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      tp.update(
        dt,
        this.timeSec,
        allHumans,
        this.weather.activeFlares,
        this.map.colliders,
        this.map.size * 0.5,
        this.map.getHeightAt,
        this.blackoutMode,
        this.combatVfx,
        {
          onLegLift: (footPos, isHarv) => {
            if (!isHarv || !this.player) return;
            this.audio.playSpatialFiltered(
              'tripod_leg_lift',
              footPos,
              this.player.pos,
              this.player.yaw,
              185,
              0.92,
              {
                underRoof: this.player.underRoof,
                minLowpassHz: 240,
                distanceCurvePow: 1.25,
              }
            );
          },
          onStep: (footPos, isHarv) => {
            if (!this.player) return;
            if (isHarv) {
              this.audio.playSpatialFiltered(
                'tripod_step',
                footPos,
                this.player.pos,
                this.player.yaw,
                275,
                1.38,
                {
                  underRoof: this.player.underRoof,
                  minLowpassHz: 145,
                  distanceCurvePow: 1.18,
                }
              );
            } else {
              this.audio.playSpatialFiltered(
                'tripod_step',
                footPos,
                this.player.pos,
                this.player.yaw,
                115,
                0.52,
                {
                  underRoof: this.player.underRoof,
                  minLowpassHz: 260,
                  distanceCurvePow: 1.22,
                }
              );
            }

            const dist = footPos.distanceTo(this.player.pos);
            if (isHarv) {
              if (dist < 155) {
                const trauma = Math.pow(1 - dist / 155, 1.3) * 0.44;
                this.player.addShake(trauma);
              }
              if (dist < 70) {
                this.input.haptic?.('heavy');
              }
              if (this.player.underRoof && dist < 88) {
                this.audio.playSpatialFiltered(
                  'tripod_house_rattle',
                  this.player.pos,
                  this.player.pos,
                  this.player.yaw,
                  95,
                  Math.pow(1 - dist / 88, 1.25) * 0.9
                );
                this.combatVfx?.spawnCeilingDust(this.player.pos, 1 - dist / 95);
              }
              if (dist < 155) {
                this.pushAcousticPing(footPos, clamp(1 - dist / 155, 0.2, 1.0), 'tripod', 1.0);
              }
            } else if (dist < 42) {
              this.pushAcousticPing(footPos, clamp(1 - dist / 42, 0.18, 0.65), 'tripod', 0.7);
            }
          },
          onHorn: (pos, targetsPlayer) => {
            if (!this.player) return;
            // 2005 Contrabass War-Horn carries across 285m of open-world valleys & neighborhoods!
            this.audio.playSpatialFiltered(
              'tripod_horn',
              pos,
              this.player.pos,
              this.player.yaw,
              285,
              1.45,
              {
                underRoof: this.player.underRoof,
                minLowpassHz: 220,
                distanceCurvePow: 1.08,
              }
            );
            const dist = pos.distanceTo(this.player.pos);
            if (targetsPlayer || dist < 52) {
              this.player.addShake(targetsPlayer ? 0.36 : 0.28);
              this.player.addSuppression(0.45);
            }
            if (dist < 250) {
              this.pushAcousticPing(pos, clamp(1 - dist / 250, 0.22, 1.0), 'tripod', 1.4);
            }
            if (targetsPlayer || dist < 32) {
              this.showRadio('PROXIMITY ALERT', 'HARVESTER WAR-HORN — TAKE HARD ROOF OR LOW COVER!', 4.5, true);
            }
          },
          onBeamStart: (pos, targetsPlayer) => {
            if (!this.player) return;
            this.audio.playSpatialFiltered(
              'tripod_beam',
              pos,
              this.player.pos,
              this.player.yaw,
              210,
              1.12,
              {
                underRoof: this.player.underRoof,
                minLowpassHz: 260,
                distanceCurvePow: 1.15,
              }
            );
            if (targetsPlayer || pos.distanceTo(this.player.pos) < 65) {
              this.pushAcousticPing(pos, 1.0, 'tripod', 1.1);
            }
          },
          onBeamProximity: (distToBeam, beamDt) => {
            if (!this.player || this.player.underRoof) return;
            const prox = clamp(1 - distToBeam / 8.5, 0, 1);
            this.player.addSuppression(prox * 0.55 * beamDt);
            this.player.addShake(prox * 0.24 * beamDt);
          },
          onShriekStart: (pos, targetsPlayer) => {
            const dist = pos.distanceTo(this.player!.pos);
            if (targetsPlayer || dist < 52) {
              this.audio.playSynthCue('shriek', targetsPlayer ? 0.82 : 0.42);
              this.pushAcousticPing(pos, targetsPlayer ? 0.95 : 0.55, 'shriek', 1.2);
            }
            if (targetsPlayer) {
              this.showRadio('INTERCEPT', 'STALKER TELEMETRY SHRIEK — INTERRUPT IT BEFORE HARVESTER LOCK!', 3.8, true);
            }
          },
          onTelemetryRelay: (targetPos, target, targetsPlayer) => {
            // Direct nearest alive Harvester onto relayed coordinates across neighborhoods!
            let nearestH: TriPodAI | null = null;
            let bestD = Infinity;
            for (const h of this.tripods) {
              if (!h.alive || h.kind !== 'harvester') continue;
              const d = h.pos.distanceTo(targetPos);
              if (d < bestD) {
                bestD = d;
                nearestH = h;
              }
            }
            if (nearestH && this.player) {
              nearestH.receiveTelemetryRelay(targetPos, target);
              this.audio.playSpatialFiltered(
                'tripod_horn',
                nearestH.pos,
                this.player.pos,
                this.player.yaw,
                285,
                1.45,
                {
                  underRoof: this.player.underRoof,
                  minLowpassHz: 220,
                  distanceCurvePow: 1.08,
                }
              );
              if (targetsPlayer) {
                this.showRadio('PROXIMITY ALERT', 'Stalker relayed your sector — Harvester converging!', 4.2, true);
              }
            }
          },
          onStalkerBolt: (from, to, target) => {
            this.combatVfx!.spawnTracer(from, to, 0xff4228, false);
            this.combatVfx!.spawnMuzzleFlash(from, to.clone().sub(from).normalize(), 'm24');
            this.audio.playSpatial('gun_rail', from, this.player!.pos, this.player!.yaw, 0.55, 86, 0.14);
            this.pushAcousticPing(from, 0.72, 'gun', 0.75);
            if (target instanceof RivalSquadAI) {
              const res = target.applyDetailedDamage(20, 0.45, 'Stalker-Probe Plasma', from, false, 'tripod');
              this.combatVfx!.spawnImpact(to, new THREE.Vector3(0, 1, 0), res.armorHit ? 'metal' : 'flesh');
              if (res.killed) this.handleRivalDeath(target, 'tripod');
            } else {
              target.applyDamage(18, 0.35, 0.28, 'Eliminated by Stalker-Probe Plasma', from, true);
              this.combatVfx!.spawnImpact(to, new THREE.Vector3(0, 1, 0), 'flesh');
            }
          },
          onCollapseImpact: (pos, isHarv) => {
            this.audio.playSpatial('emp_blast', pos, this.player!.pos, this.player!.yaw, isHarv ? 1.1 : 0.65, 195);
            const dist = pos.distanceTo(this.player!.pos);
            if (isHarv && dist < 110) {
              this.player!.addShake(clamp((1 - dist / 110) * 0.75, 0.2, 0.75));
            }
          },
        }
      );
    }
    this.legBatcher?.commit();

    // Update continuous 55 Hz Harvester Presence & Searchlight Hum every active frame!
    let liveNearestHarvTp: TriPodAI | null = null;
    let liveNearestHarvDist = 999;
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive || tp.kind !== 'harvester') continue;
      const d = tp.pos.distanceTo(this.player.pos);
      if (d < liveNearestHarvDist) {
        liveNearestHarvDist = d;
        liveNearestHarvTp = tp;
      }
    }
    if (liveNearestHarvTp) {
      const dx = liveNearestHarvTp.pos.x - this.player.pos.x;
      const dz = liveNearestHarvTp.pos.z - this.player.pos.z;
      const horiz = Math.hypot(dx, dz);
      const pan =
        horiz > 0.1
          ? clamp((dx * Math.cos(this.player.yaw) + dz * -Math.sin(this.player.yaw)) / horiz, -1, 1)
          : 0;
      const coneAlignment = liveNearestHarvTp.getSearchlightAlignment(this.player.pos);
      this.audio.updateHarvesterPresence(liveNearestHarvDist, pan, coneAlignment, this.player.underRoof);
    } else {
      this.audio.updateHarvesterPresence(999, 0, 0, this.player.underRoof);
    }

    // Check any rivals incinerated by Harvester Heat-Ray (fixes P0-10 & P1-4!)
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      if (!r.alive && !this.processedDeadRivals.has(r.id)) {
        this.handleRivalDeath(r, r.lastDamagedByFaction ?? 'tripod');
      }
    }

    // Designate closest alive Iron Choir unit as Extraction Winch Hijacker when loud extract is active
    const activeLoudExtractPos =
      this.activeExtract && !this.activeExtract.isConduit ? this.activeExtract.pos : null;
    if (activeLoudExtractPos) {
      if (!this.hijackerRival || !this.hijackerRival.alive) {
        this.extractHijacked = false;
        this.hijackerRival = this.findNearestAliveChoir(activeLoudExtractPos);
      }
    } else {
      this.extractHijacked = false;
      this.hijackerRival = null;
    }

    const playerCtx: PlayerContextForAI = {
      pos: this.player.pos,
      hpRatio: this.player.hp / Math.max(1, this.player.maxHp),
      isReloading: this.player.reloadTimer > 0,
      isLooting: this.openLoot !== null,
      alive: this.player.alive,
    };
    const thermalAlert = this.thermalSweepCountdown > 0 || this.thermalSweepActive;
    const activeSupplyPos =
      this.supplyDrop.landed && this.supplyDrop.container && !this.supplyDrop.container.opened
        ? this.supplyDrop.pos
        : null;
    const activeDistressCachePos =
      this.distressCache.triggered &&
      this.distressCache.container &&
      !this.distressCache.container.opened &&
      this.distressCache.container.items.length > 0
        ? this.distressCache.pos
        : null;

    // Update Rivals (Ash-Runners & Iron Choir)
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      const wasAlive = r.alive;
      const dBefore = r.pos.distanceTo(this.player.pos);
      r.update(
        dt,
        this.timeSec,
        allHumans,
        playerCtx,
        this.tripods,
        this.map.crates,
        this.weather.activeFlares,
        this.map.shelterZones,
        activeLoudExtractPos,
        this.hijackerRival === r,
        thermalAlert,
        activeSupplyPos,
        this.map.colliders,
        this.map.size * 0.5,
        this.map.getHeightAt,
        {
          onShoot: (shooter, from, to, target, weaponId) => {
            const sfxKey = WEAPONS[weaponId].sfxKey;
            this.audio.playSpatial(sfxKey, from, this.player!.pos, this.player!.yaw, 0.68, 108);
            this.pushAcousticPing(from, clamp(1 - from.distanceTo(this.player!.pos) / 86, 0.25, 0.92), 'gun', 0.78);
            this.alertNearestHarvesterMacro(from, 82, 26, false);
            CombatSystem.executeRivalShot(
              shooter,
              from,
              to,
              target,
              weaponId,
              this.map!.colliders,
              this.map!.getHeightAt,
              this.combatVfx!,
              (killedRival, killer) => this.handleRivalDeath(killedRival, killer),
              (killedTp, killer) => this.handleTriPodDeath(killedTp, killer)
            );
          },
          onLootStolen: (crate, thief: RivalFaction) => {
            if (this.player!.pos.distanceTo(crate.pos) < 58) {
              this.showRadio(
                'INTERCEPT',
                `${thief === 'ash_runner' ? 'Ash-Runner' : 'Iron Choir'} just stripped a nearby supply crate!`,
                3.4
              );
            }
          },
          onThrowFlushFlare: (origin, targetPos) => {
            const dir = targetPos.clone().sub(origin).normalize();
            this.weather!.spawnFlare(origin, dir);
            this.audio.playSpatial('flare_throw', origin, this.player!.pos, this.player!.yaw, 0.8, 65);
          },
          onHijackStateChange: (hijacking, completed) => {
            if (hijacking) {
              this.extractHijacked = true;
              this.showRadio(
                'EXTRACTION ALERT',
                'IRON CHOIR HIJACKING EXTRACTION WINCH — ELIMINATE THE JAMMER!',
                4.8,
                true
              );
            } else if (completed) {
              this.extractHijacked = true;
              if (this.activeExtract) {
                this.activeExtract.timer = Math.min(this.activeExtractDuration + 8, this.activeExtract.timer + 8);
              }
              this.showRadio(
                'EXTRACTION JAMMED',
                'WINCH LOCKED BY IRON CHOIR (+8s) — KILL THE HIJACKER TO RESUME!',
                5.0,
                true
              );
            }
          },
          onRadioBark: (sender, text) => {
            if (!this.radioMessage || !this.radioMessage.urgent) {
              this.showRadio(sender, text, 3.6, false);
            }
          },
        },
        activeDistressCachePos
      );

      // Subtle directional footstep ping for moving nearby rivals (< 22m)
      if (r.alive && dBefore < 22 && r.noiseLevel > 22 && Math.random() < dt * 2.5) {
        this.pushAcousticPing(r.pos, clamp(1 - dBefore / 22, 0.2, 0.78), 'step', 0.65);
      }

      if (wasAlive && !r.alive) {
        this.handleRivalDeath(r, r.lastDamagedByFaction ?? 'tripod');
      }
    }

    // P1-7 fix: Immediately check player death BEFORE ticking extraction completion!
    if (!this.player.alive) {
      this.audio.stopHarvesterPresence();
      this.callbacks.onHudUpdate(this.getSnapshot());
      return;
    }

    // Check stealth concealment state transition -> fire subtle one-shot 'stealth_alert' on entering SPOTTED!
    const liveConcealment = this.computeConcealmentState();
    if (
      liveConcealment === 'SPOTTED' &&
      this.prevConcealmentState !== 'SPOTTED' &&
      this.stealthAlertCooldown <= 0
    ) {
      this.stealthAlertCooldown = 2.2;
      this.audio.playSynthCue('stealth_alert', 0.45);
    }
    this.prevConcealmentState = liveConcealment;

    // 6. ACTIVE EXTRACTION COUNTDOWN (pauses if out of zone OR hijacked by alive Choir jammer!)
    if (this.activeExtract) {
      const hijackerActive = Boolean(
        this.hijackerRival &&
          this.hijackerRival.alive &&
          (this.hijackerRival.isHijacking || this.hijackerRival.hasHijackedExtract)
      );
      this.extractHijacked = hijackerActive;

      const dist = this.player.pos.distanceTo(this.activeExtract.pos);
      if (this.activeExtract.valveMesh && !hijackerActive) {
        this.activeExtract.valveMesh.rotation.y += dt * 4.5;
      }

      if (dist <= 9.5 && !hijackerActive) {
        this.activeExtract.timer -= dt;
        if (!this.activeExtract.isConduit) {
          this.extractAlarmCooldown -= dt;
          if (this.extractAlarmCooldown <= 0) {
            this.extractAlarmCooldown = 5.5;
            this.audio.playSpatial(
              'extract_siren',
              this.activeExtract.pos,
              this.player.pos,
              this.player.yaw,
              0.72,
              150
            );
          }
        }
        if (this.activeExtract.timer <= 0) {
          this.completeRaid(true);
          return;
        }
      }
    }

    // 7. POI DISCOVERY BANNER, PROLOGUE TUTORIAL & ADAPTIVE AUDIO
    this.updateCurrentPoi();
    if (this.chapter.isTutorial) {
      this.updateTutorialProgress();
    }

    if (this.activeExtract) {
      void this.audio.setMusicMood('extracting');
    } else if (anyTripodAlerted || nearestHarv < 46 || this.thermalSweepActive) {
      void this.audio.setMusicMood('raid_alert');
    } else {
      void this.audio.setMusicMood('raid_calm');
    }

    const effectiveSuppression = Math.max(
      this.player.suppression,
      this.thermalSweepActive && !this.player.underRoof ? 0.6 : 0,
      this.player.adrenalineTimer > 0 ? 0.32 : 0
    );
    this.audio.setSuppression(effectiveSuppression);

    // 8. WEATHER, VFX, CAMERA & RENDER
    this.weather.update(
      dt,
      this.timeSec,
      this.player.pos,
      this.map.getHeightAt,
      this.map.colliders,
      this.sceneRenderer.camera.position
    );
    this.combatVfx.update(dt, this.map.getHeightAt);
    this.player.updateCamera(this.sceneRenderer.camera, this.map.colliders, this.map.getHeightAt, dt);

    const bloodFrac = clamp(
      this.player.bleeding * 0.34 + Math.max(0, (42 - this.player.hp) / 42) * 0.65,
      0,
      1
    );
    const postSuppression = clamp(
      Math.max(effectiveSuppression, anyTripodAlerted && nearestHarv < 52 ? 0.45 : 0),
      0,
      1
    );
    this.sceneRenderer.updatePostAndLights(
      this.player.pos,
      this.timeSec,
      bloodFrac,
      postSuppression,
      this.weather.lightningIntensity
    );
    this.sceneRenderer.render(dt);

    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  // ===========================================================================
  // DYNAMIC MID-RAID EVENTS (Distress Cache + Supply Pod Drop + Thermal Sweep)
  // ===========================================================================

  private updateDynamicEvents(dt: number): void {
    if (!this.chapter || !this.map || !this.player || !this.combatVfx) return;

    // Event 0: Dynamic Radio Distress Cache in a distant unvisited neighborhood (>= 95m away!)
    if (!this.distressCache.triggered && this.raidTimeSec >= this.distressCacheTriggerSec) {
      this.spawnDynamicDistressCache();
    }
    if (
      this.distressCache.triggered &&
      this.distressCache.ledMat &&
      this.distressCache.container &&
      !this.distressCache.container.opened &&
      this.distressCache.container.items.length > 0
    ) {
      const pulse = 2.6 + Math.sin(this.timeSec * 5.2) * 1.4;
      this.distressCache.ledMat.emissiveIntensity = pulse;
    }

    // Event A: Vanguard Supply Pod Drop (Ch1-Ch4)
    if (this.chapter.hasSupplyDrop && !this.supplyDrop.triggered && this.raidTimeSec >= this.supplyDropTriggerSec) {
      this.supplyDrop.triggered = true;
      const zones = this.map.supplyDropLandingZones;
      const landing =
        zones.length > 0
          ? zones[Math.floor(Math.random() * zones.length)].clone()
          : this.map.objectivePos.clone().add(new THREE.Vector3(14, 0, 10));
      const groundY = this.map.getHeightAt(landing.x, landing.z);
      this.supplyDrop.pos.set(landing.x, groundY + 86, landing.z);
      this.supplyDrop.landingY = groundY;

      const podMesh = assetLoader.cloneModel('supply_pod');
      podMesh.position.copy(this.supplyDrop.pos);
      this.map.root.add(podMesh);
      this.supplyDrop.mesh = podMesh;
      this.supplyDrop.doorMesh = podMesh.getObjectByName('Pod_Door') ?? null;

      this.showRadio(
        'STATION 14 // TELEMETRY',
        'Vanguard Supply Pod entering atmosphere! Follow the amber drop marker — rivals will converge!',
        6.0,
        true
      );
      this.audio.playSpatial('thunder', landing, this.player.pos, this.player.yaw, 0.9, 240);
    }

    if (this.supplyDrop.triggered && !this.supplyDrop.landed && this.supplyDrop.mesh) {
      this.supplyDrop.pos.y -= 21.5 * dt;
      if (Math.random() < 0.45) {
        this.combatVfx.spawnVentSteam(this.supplyDrop.pos, new THREE.Vector3(0, 1, 0));
      }
      if (this.supplyDrop.pos.y <= this.supplyDrop.landingY) {
        this.supplyDrop.pos.y = this.supplyDrop.landingY;
        this.supplyDrop.landed = true;
        if (this.supplyDrop.doorMesh) {
          this.supplyDrop.doorMesh.rotation.x = 1.32; // Drop ramp open (#17)
        }
        this.combatVfx.spawnFootstepDust(this.supplyDrop.pos, 1.9);
        this.audio.playSpatial('emp_blast', this.supplyDrop.pos, this.player.pos, this.player.yaw, 0.95, 220);
        this.pushAcousticPing(this.supplyDrop.pos, 1.0, 'tripod', 1.3);
        const dist = this.supplyDrop.pos.distanceTo(this.player.pos);
        if (dist < 105) this.player.addShake(clamp((1 - dist / 105) * 0.42, 0.1, 0.42));

        const items: ItemStack[] = [
          { itemId: 'armor_plate', qty: 1 },
          { itemId: 'ammo_tin', qty: 1 },
          { itemId: 'suture_kit', qty: 1 },
          { itemId: this.chapter.id === 'ch1' ? 'conduit_keycard' : 'harmonic_core', qty: 1 },
        ];
        const podContainer: LootContainer = {
          id: 'supply_drop_0',
          name: 'Vanguard Supply Pod',
          pos: this.supplyDrop.pos.clone(),
          items,
          opened: false,
          searched: false,
          isObjective: false,
          rarity: 'military',
          mesh: this.supplyDrop.mesh,
        };
        this.supplyDrop.container = podContainer;
        // Macro Harvester pull across city blocks toward active Supply Pod touchdown!
        this.alertNearestHarvesterMacro(this.supplyDrop.pos, 130, 42, false);
        this.showToast('VANGUARD SUPPLY POD TOUCHDOWN — HIGH-VALUE LOOT LIVE', 4.0);
      }
      this.supplyDrop.mesh.position.copy(this.supplyDrop.pos);
    }

    // Event B: TriPod Thermal Sweep / Ash Squall (Ch1-Ch4)
    if (this.chapter.hasThermalSweep) {
      if (!this.thermalSweepActive && this.thermalSweepCountdown <= 0 && this.raidTimeSec >= this.thermalSweepNextTriggerSec) {
        // Decrypter Lv1 grants 5s earlier Thermal Sweep warning (fixes P1-8!)
        const earlyWarning = this.save.get().upgrades.decrypter >= 1 ? 20.0 : 15.0;
        this.thermalSweepCountdown = earlyWarning;
        this.audio.playSfx('tripod_horn', 1.0);
        this.player.addShake(0.35);
        this.showRadio(
          'DR. MARA VANCE // EMERGENCY',
          `TRIPOD THERMAL SWEEP IN ${Math.round(earlyWarning)}s — GET UNDER A SOLID ROOF OR OVERPASS NOW!`,
          6.5,
          true
        );
      } else if (this.thermalSweepCountdown > 0) {
        this.thermalSweepCountdown -= dt;
        if (this.thermalSweepCountdown <= 0) {
          this.thermalSweepCountdown = 0;
          this.thermalSweepActive = true;
          this.thermalSweepRemaining = 14.0;
          this.weather?.triggerLightning(this.player.pos);
          this.audio.playSfx('tripod_beam', 0.85);
          this.showRadio(
            'THERMAL SWEEP ACTIVE',
            this.player.underRoof
              ? 'Holding inside roof shelter — wait out the thermal grid wave!'
              : 'EXPOSED TO THERMAL SWEEP! RUN UNDER SOLID COVER IMMEDIATELY!',
            5.0,
            true
          );
        }
      } else if (this.thermalSweepActive) {
        this.thermalSweepRemaining -= dt;
        this.thermalSweepBurnToastCd = Math.max(0, this.thermalSweepBurnToastCd - dt);
        if (!this.player.underRoof) {
          this.player.applyDamage(11.5 * dt, 0.85, 0.1 * dt, 'Incinerated by TriPod Thermal Sweep');
          this.player.addShake(0.24 * dt);
          if (this.thermalSweepBurnToastCd <= 0) {
            this.thermalSweepBurnToastCd = 1.6;
            this.showToast('THERMAL BURN — GET UNDER A ROOF!', 1.5);
          }
        }
        if (this.thermalSweepRemaining <= 0) {
          this.thermalSweepActive = false;
          this.thermalSweepNextTriggerSec = this.raidTimeSec + 125;
          this.showRadio('DR. MARA VANCE // STATION 14', 'Thermal Sweep passing — surface clear to move.', 4.2);
        }
      }
    }
  }

  /**
   * Spawns a mid-raid Radio Distress Cache at a distant unvisited neighborhood (>= 95m away!),
   * announced via Dr. Mara Vance radio intercept and marked with a `✦` `'cache'` WorldMarker & RadarBlip.
   */
  private spawnDynamicDistressCache(): void {
    if (!this.map || !this.player || !this.chapter) return;
    this.distressCache.triggered = true;

    const expandedMap = this.map as ExpandedBuiltMap;
    const rawSpots = expandedMap.distressCacheSpots ?? [];
    const candidates: Array<{ pos: THREE.Vector3; poiId: string; poiName: string }> =
      rawSpots.length > 0
        ? rawSpots
        : this.chapter.pois
            .filter((p) => p.category !== 'extract')
            .map((p) => ({
              pos: new THREE.Vector3(p.x, this.map!.getHeightAt(p.x, p.z), p.z),
              poiId: p.id,
              poiName: p.name,
            }));

    if (candidates.length === 0) return;

    const pPos = this.player.pos;
    // Tier 1: unvisited neighborhood AND >= 95m away
    let pool = candidates.filter(
      (s) => !this.discoveredPoiIds.has(s.poiId) && Math.hypot(s.pos.x - pPos.x, s.pos.z - pPos.z) >= 95
    );
    // Tier 2: any spot >= 95m away
    if (pool.length === 0) {
      pool = candidates.filter((s) => Math.hypot(s.pos.x - pPos.x, s.pos.z - pPos.z) >= 95);
    }
    // Tier 3: farthest available spot
    if (pool.length === 0) {
      pool = [...candidates].sort(
        (a, b) =>
          Math.hypot(b.pos.x - pPos.x, b.pos.z - pPos.z) - Math.hypot(a.pos.x - pPos.x, a.pos.z - pPos.z)
      );
      pool = pool.slice(0, 1);
    }

    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const gy = this.map.getHeightAt(chosen.pos.x, chosen.pos.z);
    const cachePos = new THREE.Vector3(chosen.pos.x, gy, chosen.pos.z);

    // Clone loot crate (shared PBR mats) + lean distress beacon mast (ZERO new PointLights!)
    const mesh = assetLoader.cloneModel('loot_crate', false);
    mesh.position.copy(cachePos);
    const lidMesh = mesh.getObjectByName('Crate_Lid') ?? null;

    const mastGeo = new THREE.CylinderGeometry(0.035, 0.045, 1.35, 8);
    const mastMat = new THREE.MeshStandardMaterial({
      color: 0x263238,
      roughness: 0.5,
      metalness: 0.75,
    });
    const beaconGeo = new THREE.OctahedronGeometry(0.22, 0);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0x3ef5b8,
      emissive: 0x2de8a8,
      emissiveIntensity: 3.6,
      roughness: 0.2,
      metalness: 0.3,
    });
    this.dynamicGeos.push(mastGeo, beaconGeo);
    this.dynamicMats.push(mastMat, ledMat);

    const mast = new THREE.Mesh(mastGeo, mastMat);
    mast.position.set(0.32, 0.72, -0.18);
    const beacon = new THREE.Mesh(beaconGeo, ledMat);
    beacon.position.set(0.32, 1.48, -0.18);
    mesh.add(mast, beacon);
    this.map.root.add(mesh);

    const needsKeycard = !this.player.hasItemAnywhere('conduit_keycard');
    const bonusItemId =
      needsKeycard || this.chapter.id === 'prologue' || this.chapter.id === 'ch1'
        ? 'conduit_keycard'
        : this.chapter.id === 'ch2'
        ? 'stalker_lens'
        : 'harmonic_core';

    const items: ItemStack[] = [
      { itemId: 'suture_kit', qty: 1 },
      { itemId: 'armor_plate', qty: 1 },
      { itemId: 'ammo_tin', qty: 1 },
      { itemId: bonusItemId, qty: 1 },
    ];

    const container: LootContainer = {
      id: 'distress_cache_0',
      name: `Distress Cache (${chosen.poiName})`,
      pos: cachePos.clone(),
      items,
      opened: false,
      searched: false,
      isObjective: false,
      rarity: 'military',
      mesh,
      lidMesh,
      ledMat,
    };

    this.distressCache = {
      triggered: true,
      pos: cachePos,
      poiId: chosen.poiId,
      poiName: chosen.poiName,
      mesh,
      lidMesh,
      ledMat,
      container,
    };

    const distMeters = Math.round(Math.hypot(cachePos.x - pPos.x, cachePos.z - pPos.z));
    this.audio.playSynthCue('kill_chime', 0.55);
    this.showRadio(
      'DR. MARA VANCE // DISTRESS INTERCEPT',
      `Vanguard emergency cache transmitting in ${chosen.poiName} (${distMeters}m). Trauma kits, armor plates & transit intel inside — follow the ✦ marker!`,
      6.5,
      true
    );
    this.showToast(`DISTRESS CACHE LIVE — ${chosen.poiName.toUpperCase()} (${distMeters}m)`, 4.0);
  }

  // ===========================================================================
  // DEATH, LOOT SPAWN & WORLD INTERACTION HANDLERS
  // ===========================================================================

  private hasFallenPackFor(rivalId: string): boolean {
    if (!this.map) return false;
    const pid = `pack_${rivalId}`;
    return this.map.crates.some((c) => c.id === pid);
  }

  private handleRivalDeath(r: RivalSquadAI, killerFaction: FactionId): void {
    if (!this.map || this.processedDeadRivals.has(r.id)) return;
    this.processedDeadRivals.add(r.id);

    // P1-4 fix: ONLY credit player kill count & scrip when player killed the rival!
    if (killerFaction === 'player') {
      if (r.faction === 'iron_choir') this.kills.ironChoir += 1;
      else this.kills.ashRunners += 1;
    }

    if (this.hijackerRival === r) {
      this.extractHijacked = false;
      this.hijackerRival = null;
      if (this.activeExtract) {
        this.showRadio('EXTRACTION RESUMED', 'Iron Choir jammer eliminated — winch countdown active!', 3.8);
      }
    }

    if (!this.hasFallenPackFor(r.id)) {
      const pack = CombatSystem.createFallenPack(
        r,
        this.map.root,
        this.map.getHeightAt,
        this.dynamicGeos,
        this.dynamicMats
      );
      if (pack) {
        this.map.crates.push(pack);
      }
    }
  }

  private handleTriPodDeath(tp: TriPodAI, killerFaction: FactionId): void {
    if (!this.map || this.processedDeadTriPods.has(tp.id)) return;
    this.processedDeadTriPods.add(tp.id);

    if (killerFaction === 'player') {
      if (tp.kind === 'harvester') this.kills.harvesters += 1;
      else {
        this.kills.stalkers += 1;
        this.evaluateOptionalObjectives();
      }
    }

    if (tp.kind === 'harvester') {
      this.audio.playSfx('emp_blast', 1.0);
      this.showRadio('DR. MARA VANCE // STATION 14', 'Direct structural collapse! The Harvester is going down!', 5.8);
    }

    // Always spawn alien salvage drop inside map.root (fixes P0-10 Stalker killed by rival!)
    const sid = `salvage_${tp.id}`;
    if (!this.map.crates.some((c) => c.id === sid)) {
      const drop = CombatSystem.createTriPodSalvageDrop(
        tp,
        this.map.root,
        this.map.getHeightAt,
        this.dynamicGeos,
        this.dynamicMats
      );
      this.map.crates.push(drop);
    }
  }

  private findNearestAliveChoir(targetPos: THREE.Vector3): RivalSquadAI | null {
    let best: RivalSquadAI | null = null;
    let bestD = Infinity;
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      if (!r.alive || r.faction !== 'iron_choir') continue;
      const d = r.pos.distanceTo(targetPos);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return best;
  }

  /** Resolves the contextual `ContainerArchetype` from `crate.containerKind` or logical fallback. */
  private resolveContainerArchetype(
    c: ContextualLootContainer,
    targetKind: 'crate' | 'vault' | 'supply_drop' | 'distress_cache' = 'crate'
  ): ContainerArchetype {
    if (c.containerKind && CONTAINER_ARCHETYPE_META[c.containerKind]) {
      return c.containerKind;
    }
    if (targetKind === 'vault' || targetKind === 'supply_drop' || targetKind === 'distress_cache') {
      return 'drop_team_case';
    }
    if (c.id.startsWith('salvage_')) return 'drop_team_case';
    if (c.id.startsWith('pack_')) {
      return c.rarity === 'military' ? 'police_locker' : 'civilian_duffel';
    }
    const nm = c.name || '';
    if (c.rarity === 'medical' || /cabinet|med|pharm|first.?aid|triage|clinic/i.test(nm)) {
      return 'medicine_cabinet';
    }
    if (/pantry|ration|kitchen|diner|bodega|grocery|fridge/i.test(nm)) {
      return 'pantry_rations';
    }
    if (/trunk|tailgate|pickup|van|car|ambulance|convoy/i.test(nm)) {
      return 'vehicle_trunk';
    }
    if (/toolbox|workbench|bench|garage|tool|substation/i.test(nm)) {
      return 'workbench_toolbox';
    }
    if (/locker|police|precinct|guard|armory|checkpoint/i.test(nm)) {
      return 'police_locker';
    }
    if (c.isObjective || c.rarity === 'military' || c.rarity === 'objective') {
      return 'drop_team_case';
    }
    return 'civilian_duffel';
  }

  private formatContextualCratePromptLabel(
    c: ContextualLootContainer,
    archetype: ContainerArchetype
  ): string {
    if (c.isObjective || c.id.startsWith('pack_') || c.id.startsWith('salvage_')) {
      return `${c.searched ? 'OPEN' : 'SEARCH'} ${c.name.toUpperCase()}`;
    }
    const meta = CONTAINER_ARCHETYPE_META[archetype];
    const upperLabel = meta.label.toUpperCase();
    if (c.searched) {
      return archetype === 'vehicle_trunk' || archetype === 'police_locker'
        ? `LOOT ${upperLabel}`
        : `OPEN ${upperLabel}`;
    }
    switch (archetype) {
      case 'medicine_cabinet':
        return 'SEARCH MEDICINE CABINET';
      case 'pantry_rations':
        return 'CHECK PANTRY RATIONS';
      case 'vehicle_trunk':
        return 'OPEN VEHICLE TRUNK';
      case 'workbench_toolbox':
        return 'SEARCH WORKBENCH TOOLBOX';
      case 'civilian_duffel':
        return 'SEARCH CIVILIAN DUFFEL';
      case 'police_locker':
        return 'OPEN POLICE LOCKER';
      case 'drop_team_case':
        return 'SEARCH DROP-TEAM CASE';
    }
  }

  private computeNearestInteractPrompt(): {
    prompt: LootPromptInfo;
    target:
      | { kind: 'crate'; ref: LootContainer }
      | { kind: 'supply_drop'; ref: LootContainer }
      | { kind: 'distress_cache'; ref: LootContainer }
      | { kind: 'vault'; ref: MapVault }
      | { kind: 'terminal'; ref: MapTerminal }
      | { kind: 'log'; ref: MapStoryLogNode }
      | { kind: 'extract'; ref: MapExtractPoint };
  } | null {
    if (!this.player || !this.map) return null;

    const pPos = this.player.pos;
    const hasKeycard = this.player.hasItemAnywhere('conduit_keycard');
    const anyTerminalHacked = this.map.terminals.some((t) => t.hacked);
    const objDone = this.areMainObjectivesDone();

    let bestDist = Infinity;
    let bestResult: {
      prompt: LootPromptInfo;
      target:
        | { kind: 'crate'; ref: LootContainer }
        | { kind: 'supply_drop'; ref: LootContainer }
        | { kind: 'distress_cache'; ref: LootContainer }
        | { kind: 'vault'; ref: MapVault }
        | { kind: 'terminal'; ref: MapTerminal }
        | { kind: 'log'; ref: MapStoryLogNode }
        | { kind: 'extract'; ref: MapExtractPoint };
    } | null = null;

    // 0. Dynamic Radio Distress Cache
    if (this.distressCache.triggered && this.distressCache.container && this.distressCache.container.items.length > 0) {
      const c = this.distressCache.container;
      const d = pPos.distanceTo(c.pos);
      if (d < 3.8 && d < bestDist) {
        bestDist = d;
        bestResult = {
          prompt: {
            kind: 'supply_drop',
            id: c.id,
            label: `LOOT ${c.name.toUpperCase()}`,
            sublabel: c.searched ? `${c.items.length} ITEM(S)` : 'DISTRESS BEACON CACHE',
          },
          target: { kind: 'distress_cache', ref: c },
        };
      }
    }

    // 1. Supply Pod Drop
    if (this.supplyDrop.landed && this.supplyDrop.container && this.supplyDrop.container.items.length > 0) {
      const c = this.supplyDrop.container;
      const d = pPos.distanceTo(c.pos);
      if (d < 3.8 && d < bestDist) {
        bestDist = d;
        bestResult = {
          prompt: {
            kind: 'supply_drop',
            id: c.id,
            label: `LOOT ${c.name.toUpperCase()}`,
            sublabel: c.searched ? `${c.items.length} ITEM(S)` : 'HIGH-VALUE DROP',
          },
          target: { kind: 'supply_drop', ref: c },
        };
      }
    }

    // 2. Story Log Nodes
    for (let i = 0; i < this.map.storyLogNodes.length; i++) {
      const n = this.map.storyLogNodes[i];
      if (n.collected) continue;
      const d = pPos.distanceTo(n.pos);
      if (d < 3.3 && d < bestDist) {
        bestDist = d;
        bestResult = {
          prompt: {
            kind: 'log',
            id: n.id,
            label: `RECOVER ${n.name.toUpperCase()}`,
            sublabel: 'SIGNAL LOG',
          },
          target: { kind: 'log', ref: n },
        };
      }
    }

    // 3. Field Terminals
    for (let i = 0; i < this.map.terminals.length; i++) {
      const t = this.map.terminals[i];
      if (t.hacked) continue;
      const d = pPos.distanceTo(t.pos);
      if (d < 3.4 && d < bestDist) {
        bestDist = d;
        bestResult = {
          prompt: {
            kind: 'terminal',
            id: t.id,
            label: `HACK ${t.name.toUpperCase()}`,
            sublabel: `${t.hackDuration.toFixed(1)}s — UNLOCKS VAULT & 60s RADAR`,
            needsHold: true,
          },
          target: { kind: 'terminal', ref: t },
        };
      }
    }

    // 4. Security Vaults
    for (let i = 0; i < this.map.vaults.length; i++) {
      const v = this.map.vaults[i];
      if (v.items.length === 0) continue;
      const d = pPos.distanceTo(v.pos);
      if (d < 3.5 && d < bestDist) {
        bestDist = d;
        bestResult = {
          prompt: {
            kind: 'vault',
            id: v.id,
            label: v.locked ? (hasKeycard ? `UNLOCK ${v.name.toUpperCase()}` : `BREACH ${v.name.toUpperCase()}`) : `LOOT ${v.name.toUpperCase()}`,
            sublabel: v.locked
              ? hasKeycard
                ? '1.0s SILENT KEYCARD UNLOCK'
                : `${v.breachDuration.toFixed(1)}s LOUD BREACH (DRAWS TRIPODS)`
              : `${v.items.length} ITEM(S)`,
            requiresKeycard: v.locked && v.requiresKeycard,
            hasKeycard,
            needsHold: v.locked,
          },
          target: { kind: 'vault', ref: v },
        };
      }
    }

    // 5. Contextual Containers, Crates & Fallen Packs (skip empty crates — fixes P1-7 prompt shadowing!)
    for (let i = 0; i < this.map.crates.length; i++) {
      const c = this.map.crates[i] as ContextualLootContainer;
      if (c.items.length === 0) continue;
      const d = pPos.distanceTo(c.pos);
      if (d < 3.4 && d < bestDist) {
        bestDist = d;
        const isPack = c.id.startsWith('pack_');
        const arch = this.resolveContainerArchetype(c, 'crate');
        const meta = CONTAINER_ARCHETYPE_META[arch];
        const searchSec = c.searchDuration ?? meta.searchSec;
        const noiseDb = c.searchNoiseDb ?? meta.noiseDb;
        bestResult = {
          prompt: {
            kind: isPack ? 'pack' : 'crate',
            id: c.id,
            label: this.formatContextualCratePromptLabel(c, arch),
            sublabel: c.isObjective
              ? 'MISSION OBJECTIVE'
              : c.searched
              ? `${c.items.length} ITEM(S) · ${meta.label.toUpperCase()}`
              : `${searchSec.toFixed(1)}s · ${noiseDb} dB · ${c.items.length} ITEM(S)`,
          },
          target: { kind: 'crate', ref: c },
        };
      }
    }

    // 6. Extraction Hatches (only when no extract is already active — fixes P1-7!)
    if (!this.activeExtract) {
      for (let i = 0; i < this.map.extractPoints.length; i++) {
        const ex = this.map.extractPoints[i];
        const d = pPos.distanceTo(ex.pos);
        if (d < 4.5 && d < bestDist) {
          bestDist = d;
          const canUseConduit = !ex.isConduit || hasKeycard || anyTerminalHacked;
          bestResult = {
            prompt: {
              kind: ex.isConduit ? 'extract_conduit' : 'extract',
              id: ex.id,
              label: ex.isConduit
                ? `SILENT CONDUIT: ${ex.name.toUpperCase()}`
                : `EXTRACT: ${ex.name.toUpperCase()}`,
              sublabel: ex.isConduit
                ? canUseConduit
                  ? `${Math.ceil(ex.timer)}s SILENT EXFIL`
                  : 'NEEDS CONDUIT KEYCARD OR HACKED TERMINAL'
                : objDone
                ? `${Math.ceil(ex.timer)}s WINCH — SOUND SIREN`
                : 'EARLY EXFIL — LOOT KEPT (OBJECTIVE INCOMPLETE)',
              requiresKeycard: ex.isConduit && !anyTerminalHacked,
              hasKeycard: canUseConduit,
              canEarlyExfil: !objDone,
            },
            target: { kind: 'extract', ref: ex },
          };
        }
      }
    }

    return bestResult;
  }

  private openContainerDrawer(
    kind: 'crate' | 'vault' | 'supply_drop' | 'distress_cache',
    ref: LootContainer | MapVault,
    alreadySearched: boolean
  ): void {
    if (!this.player) return;
    this.openLoot = kind === 'vault' ? { kind: 'vault', ref: ref as MapVault } : { kind, ref: ref as LootContainer };
    this.openContainerAnchor.copy(ref.pos);
    this.recordContainerLooted(ref.id);

    const contextualRef = ref as ContextualLootContainer;
    const archetype =
      kind === 'vault'
        ? 'drop_team_case'
        : this.resolveContainerArchetype(contextualRef, kind);
    const meta = CONTAINER_ARCHETYPE_META[archetype];
    const searchSec = (kind !== 'vault' ? contextualRef.searchDuration : undefined) ?? meta.searchSec;
    const noiseDb = (kind !== 'vault' ? contextualRef.searchNoiseDb : undefined) ?? meta.noiseDb;
    this.openLootArchetype = archetype;
    this.openLootNoiseDb = noiseDb;

    if (!this.playerLootedContainersById.has(ref.id) && !ref.id.startsWith('pack_') && !ref.id.startsWith('salvage_')) {
      this.playerLootedContainersById.set(ref.id, archetype);
    }
    if (kind === 'vault') {
      this.openedVaultIds.add(ref.id);
    }

    if (ref.lidMesh) {
      ref.lidMesh.rotation.x = -1.35; // Hinge crate/vault lid open (#17)
    }

    if (ref.logId && !this.logsFound.includes(ref.logId)) {
      this.collectStoryLog(ref.logId);
    }

    const total = ref.items.length;
    if (alreadySearched || total <= 0) {
      this.lootSearchDuration = 0;
      this.lootSearchElapsed = 0;
      this.lootRevealedCount = total;
      if (kind !== 'vault') (ref as LootContainer).searched = true;
    } else {
      // Progressive contextual search duration (0.9s..1.5s) + 14..24 dB acoustic pulse!
      this.lootSearchDuration = searchSec;
      this.lootSearchElapsed = 0;
      this.lootRevealedCount = Math.min(total, 1);
      this.player.noiseLevel = Math.max(this.player.noiseLevel, noiseDb);
      const pulseRadius = noiseDb * (this.player.underRoof ? 0.52 : 0.85);
      for (let i = 0; i < this.tripods.length; i++) {
        this.tripods[i].alertToNoise(ref.pos, pulseRadius, noiseDb >= 22 ? 12 : 7, true, false);
      }
    }

    this.evaluateOptionalObjectives();
    this.audio.playSfx('loot_open', 0.82);
    // On desktop, release Pointer Lock so player can click Quick-Loot buttons without losing movement!
    this.input.exitPointerLock();
    this.callbacks.onHudUpdate(this.getSnapshot());
  }

  private collectStoryLog(logId: string): void {
    if (this.logsFound.includes(logId)) return;
    this.logsFound.push(logId);
    const log = STORY_LOGS.find((l) => l.id === logId);
    if (log) {
      this.showRadio(`SIGNAL LOG RECOVERED // ${log.code}`, log.title, 5.5);
    }
  }

  private handleInteract(): void {
    if (!this.player || !this.map) return;

    if (this.openLoot) {
      this.closeLootDrawer();
      return;
    }

    const nearest = this.computeNearestInteractPrompt();
    if (!nearest) return;

    const { target } = nearest;

    if (target.kind === 'log') {
      target.ref.collected = true;
      if (target.ref.ledMat) target.ref.ledMat.emissiveIntensity = 0.15;
      this.audio.playSfx('loot_open', 0.85);
      this.collectStoryLog(target.ref.logId);
      return;
    }

    if (target.kind === 'crate' || target.kind === 'supply_drop' || target.kind === 'distress_cache') {
      this.openContainerDrawer(target.kind, target.ref, Boolean(target.ref.searched));
      return;
    }

    if (target.kind === 'terminal') {
      const term = target.ref;
      this.player.startAction({
        kind: 'hack',
        label: `HACKING ${term.name.toUpperCase()}`,
        duration: term.hackDuration || 3.0,
        anchorPos: term.pos.clone(),
        maxAnchorDist: 4.0,
        onComplete: () => {
          term.hacked = true;
          this.hackedTerminalIds.add(term.id);
          if (term.screenMat) {
            term.screenMat.emissive.setHex(0x2ef586);
            term.screenMat.emissiveIntensity = 3.2;
          }
          if (term.ledMat) {
            term.ledMat.emissive.setHex(0x2ef586);
          }
          this.audio.playSfx('ui_click', 1.0);
          this.input.haptic('medium');

          // Unlock linked neighborhood vault (or closest locked vault if unlinked)
          let unlockedVaultName = '';
          if (this.map) {
            let v: MapVault | undefined;
            if (term.unlocksVaultId) {
              v = this.map.vaults.find((vv) => vv.id === term.unlocksVaultId);
            }
            if (!v) {
              let bestVd = Infinity;
              for (let i = 0; i < this.map.vaults.length; i++) {
                const cand = this.map.vaults[i];
                if (!cand.locked) continue;
                const d = cand.pos.distanceTo(term.pos);
                if (d < bestVd) {
                  bestVd = d;
                  v = cand;
                }
              }
            }
            if (v) {
              v.locked = false;
              unlockedVaultName = v.name;
              if (v.ledMat) v.ledMat.emissive.setHex(0x2ef586);
            }
          }

          // Reveal ALL TriPods, Locked Vaults, Terminals & Distress Caches across the whole Tactical Map for 60s!
          if (term.revealsMap !== false) {
            this.mapRevealedTimer = 60.0;
          }

          // Remote acoustic lure diverts nearest Harvester to a distant corridor away from the player!
          const patrolGraph = (this.map as ExpandedBuiltMap | null)?.patrolGraph;
          let lurePos = new THREE.Vector3(-this.player!.pos.x * 0.72, 0, -this.player!.pos.z * 0.72);
          if (patrolGraph && patrolGraph.length > 0) {
            let farthestNode = patrolGraph[0];
            let maxD = -1;
            for (let i = 0; i < patrolGraph.length; i++) {
              const n = patrolGraph[i];
              const d = Math.hypot(n.x - this.player!.pos.x, n.z - this.player!.pos.z);
              if (d > maxD) {
                maxD = d;
                farthestNode = n;
              }
            }
            lurePos = new THREE.Vector3(farthestNode.x, 0, farthestNode.z);
          }
          this.alertNearestHarvesterMacro(lurePos, 190, 48, false);
          this.evaluateOptionalObjectives();

          this.showRadio(
            'TERMINAL OVERRIDE COMPLETE',
            unlockedVaultName
              ? `${unlockedVaultName} unlocked, full-sector radar sweep active (60s), & Harvester acoustic lure triggered!`
              : 'Full-sector radar sweep active (60s), Silent Conduits armed, & Harvester acoustic lure triggered!',
            5.8
          );
        },
        onCancel: () => this.showToast('TERMINAL HACK INTERRUPTED'),
      });
      return;
    }

    if (target.kind === 'vault') {
      const vault = target.ref;
      if (!vault.locked) {
        this.openedVaultIds.add(vault.id);
        this.openContainerDrawer('vault', vault, vault.opened);
        return;
      }
      const hasKey = this.player.hasItemAnywhere('conduit_keycard');
      const duration = hasKey ? 1.0 : vault.breachDuration || 3.8;
      this.player.startAction({
        kind: 'breach',
        label: hasKey ? 'KEYCARD OVERRIDE' : 'BREACHING VAULT LOCK',
        duration,
        anchorPos: vault.pos.clone(),
        maxAnchorDist: 4.0,
        onComplete: () => {
          if (hasKey) {
            this.player!.consumeItemAnywhere('conduit_keycard');
          } else {
            // Loud breach diverts nearest Harvester from across city blocks (175m+ pull!) & alerts Stalkers!
            this.alertNearestHarvesterMacro(vault.pos, 120, 52, true);
            this.acousticSpikeRadius = Math.max(this.acousticSpikeRadius, 145);
            this.audio.playSynthCue('armor_break', 0.85);
          }
          vault.locked = false;
          this.openedVaultIds.add(vault.id);
          if (vault.ledMat) vault.ledMat.emissive.setHex(0x2ef586);
          this.input.haptic('medium');
          this.openContainerDrawer('vault', vault, true);
        },
        onCancel: () => this.showToast('VAULT BREACH CANCELLED'),
      });
      return;
    }

    if (target.kind === 'extract') {
      const ex = target.ref;
      const hasKey = this.player.hasItemAnywhere('conduit_keycard');
      const anyTermHacked = this.map.terminals.some((t) => t.hacked);
      if (ex.isConduit && !hasKey && !anyTermHacked) {
        this.showToast('SILENT CONDUIT LOCKED — NEEDS KEYCARD OR HACKED TERMINAL', 3.4);
        this.audio.playSynthCue('dry_click', 0.7);
        return;
      }

      if (ex.isConduit && hasKey && !anyTermHacked) {
        this.player.consumeItemAnywhere('conduit_keycard');
      }

      ex.active = true;
      this.activeExtract = ex;
      this.activeExtractDuration = Math.max(4, ex.timer);
      this.extractHijacked = false;
      this.hijackerRival = null;

      const objDone = this.areMainObjectivesDone();
      if (ex.isConduit) {
        this.audio.playSfx('ui_click', 1.0);
        this.showRadio(
          objDone ? 'SILENT CONDUIT ACTIVE' : 'EARLY CONDUIT EXFIL',
          `Silent maintenance hatch open — hold within 9m for ${Math.ceil(ex.timer)}s!`,
          5.5
        );
      } else {
        this.audio.playSfx('extract_siren', 0.95);
        this.weather?.spawnExtractionBeaconSmoke(ex.pos);
        // Loud extraction siren pulls nearest Harvester across neighborhoods & alerts Stalkers!
        this.alertNearestHarvesterMacro(ex.pos, 145, 50, true);
        this.acousticSpikeRadius = Math.max(this.acousticSpikeRadius, 155);
        this.showRadio(
          objDone ? 'EXTRACTION WINCH LIVE' : 'EARLY EXFIL LIVE (OBJECTIVE INCOMPLETE)',
          objDone
            ? `Winch unlocked — hold within 9m of ${ex.name} for ${Math.ceil(ex.timer)}s! Watch for Iron Choir!`
            : `Early extraction triggered — backpack loot will be saved, but primary objective is incomplete. Hold ${Math.ceil(ex.timer)}s!`,
          6.5,
          true
        );
      }
      this.input.haptic('heavy');
    }
  }

  // ===========================================================================
  // OBJECTIVES, STEALTH TELEMETRY, NEIGHBORHOOD POI DISCOVERY & SNAPSHOT
  // ===========================================================================

  private getItemCount(itemId: string): number {
    return this.getTotalItemCount(itemId);
  }

  /** Computes live player ConcealmentState ('HIDDEN' | 'CONCEALED' | 'EXPOSED' | 'SPOTTED'). */
  private computeConcealmentState(): ConcealmentState {
    if (!this.player) return 'CONCEALED';
    const p = this.player;

    let maxPlayerAwareness = 0;
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive) continue;
      const alertPct = tp.getPlayerAlertLevel(p.pos) * 100;
      if (tp.isBeamLockingPlayer(p.pos) || alertPct >= 55) {
        return 'SPOTTED';
      }
      if (alertPct > maxPlayerAwareness) {
        maxPlayerAwareness = alertPct;
      }
    }
    if (maxPlayerAwareness >= 55) {
      return 'SPOTTED';
    }
    for (let i = 0; i < this.rivals.length; i++) {
      if (this.rivals[i].isTrackingPlayer()) {
        return 'SPOTTED';
      }
    }
    if (p.lastDamageTakenAge < 2.2) {
      return 'SPOTTED';
    }

    // Open-street sprinting, loud gunfire, Thermal Sweep exposure, or elevated TriPod tracking -> EXPOSED
    if (
      (p.isSprinting && !p.underRoof) ||
      p.noiseLevel >= 48 ||
      p.lastLoudShotAge < 2.2 ||
      maxPlayerAwareness >= 34 ||
      (this.thermalSweepActive && !p.underRoof)
    ) {
      return 'EXPOSED';
    }

    // HIDDEN when underRoof or inCover with low harvesterAlert (< 18) and quiet discipline
    if ((p.underRoof || p.inCover) && maxPlayerAwareness < 18 && !p.isSprinting && p.noiseLevel <= 26) {
      return 'HIDDEN';
    }

    // CONCEALED when crouched/quiet or sheltered indoors with moderate caution
    if (p.isCrouching || p.underRoof || p.inCover) {
      return 'CONCEALED';
    }

    // Standing upright in the open street
    return 'EXPOSED';
  }

  private computeStealthTelemetry(): {
    stealthNoisePct: number;
    stealthHearingRadiusM: number;
    concealmentState: ConcealmentState;
    nearestHarvesterDistM: number;
  } {
    if (!this.player) {
      return {
        stealthNoisePct: 8,
        stealthHearingRadiusM: 6.8,
        concealmentState: 'CONCEALED',
        nearestHarvesterDistM: 999,
      };
    }
    const p = this.player;
    const stealthNoisePct = Math.round(clamp(p.noiseLevel, 0, 100));
    const baseHearing = p.noiseLevel * (p.underRoof ? 0.52 : 0.85);
    const spikeHearing = this.acousticSpikeRadius * (p.underRoof ? 0.65 : 1.0);
    const stealthHearingRadiusM = Math.round(Math.max(baseHearing, spikeHearing) * 10) / 10;

    let nearestHarv = 999;
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive || tp.kind !== 'harvester') continue;
      const d = tp.pos.distanceTo(p.pos);
      if (d < nearestHarv) nearestHarv = d;
    }

    return {
      stealthNoisePct,
      stealthHearingRadiusM,
      concealmentState: this.computeConcealmentState(),
      nearestHarvesterDistM: nearestHarv < 998 ? Math.round(nearestHarv) : 999,
    };
  }

  /**
   * Evaluates all 7 `OptionalObjectiveType`s for `chapter.optionalObjectives`, firing a celebratory
   * chime + `OPTIONAL COMPLETE: +X SC` toast the moment each optional contract completes.
   */
  private evaluateOptionalObjectives(preserveExistingToast = false): OptionalObjectiveProgress[] {
    const defs = this.chapter?.optionalObjectives ?? [];
    if (defs.length === 0) return [];

    const hackedTerms = Math.max(
      this.hackedTerminalIds.size,
      this.map ? this.map.terminals.filter((t) => t.hacked).length : 0
    );
    const openedVaults = Math.max(
      this.openedVaultIds.size,
      this.map ? this.map.vaults.filter((v) => v.opened).length : 0
    );

    const out: OptionalObjectiveProgress[] = [];
    for (let i = 0; i < defs.length; i++) {
      const def = defs[i];
      let rawCount = 0;
      switch (def.type) {
        case 'loot_containers':
          rawCount = Math.max(this.playerLootedContainersById.size, this.playerOpenedContainerIds.size);
          break;
        case 'loot_archetype':
          if (def.containerArchetype) {
            for (const arch of this.playerLootedContainersById.values()) {
              if (arch === def.containerArchetype) rawCount += 1;
            }
          } else {
            rawCount = this.playerLootedContainersById.size;
          }
          break;
        case 'hack_terminals':
          rawCount = hackedTerms;
          break;
        case 'open_vaults':
          rawCount = openedVaults;
          break;
        case 'discover_pois':
          rawCount = this.discoveredPoiIds.size;
          break;
        case 'kill_stalkers':
          rawCount = this.kills.stalkers;
          break;
        case 'field_craft':
          rawCount = this.fieldCraftCount;
          break;
      }

      const alreadyCompleted = this.completedOptionalIds.has(def.id);
      const completed = alreadyCompleted || rawCount >= def.targetCount;
      if (completed && !alreadyCompleted) {
        this.completedOptionalIds.add(def.id);
        if (this.active && !this.finished) {
          this.audio.playSynthCue('kill_chime', 0.68);
          if (preserveExistingToast && this.statusToast) {
            this.showToast(`${this.statusToast.text} · OPTIONAL COMPLETE: +${def.bonusScrip} SC`, 3.6);
          } else {
            this.showToast(`OPTIONAL COMPLETE: +${def.bonusScrip} SC — ${def.label.toUpperCase()}`, 3.6);
          }
        }
      }

      out.push({
        id: def.id,
        label: def.label,
        current: completed ? def.targetCount : clamp(rawCount, 0, def.targetCount),
        target: def.targetCount,
        completed,
        bonusScrip: def.bonusScrip,
      });
    }
    return out;
  }

  private areMainObjectivesDone(): boolean {
    if (!this.chapter) return false;
    return this.chapter.objectives.every((obj) => {
      if (obj.type === 'extract') return true;
      if (obj.type === 'recover' && obj.itemId) return this.getItemCount(obj.itemId) >= obj.count;
      if (obj.type === 'kill_tripod') return this.tripods.every((t) => t.kind !== 'harvester' || !t.alive);
      return true;
    });
  }

  private getObjectiveSummary(): { text: string; progress: string; complete: boolean } {
    if (!this.chapter) return { text: '', progress: '', complete: false };
    const mainDone = this.areMainObjectivesDone();
    if (mainDone) {
      const exObj = this.chapter.objectives.find((o) => o.type === 'extract');
      return {
        text: exObj?.label ?? 'Extract via Maintenance Hatch',
        progress: this.activeExtract ? `${Math.max(0, Math.ceil(this.activeExtract.timer))}s` : 'READY',
        complete: true,
      };
    }

    for (const obj of this.chapter.objectives) {
      if (obj.type === 'recover' && obj.itemId) {
        const have = this.getItemCount(obj.itemId);
        if (have < obj.count) {
          return { text: obj.label, progress: `${have}/${obj.count}`, complete: false };
        }
      } else if (obj.type === 'kill_tripod') {
        const aliveHarv = this.tripods.filter((t) => t.kind === 'harvester' && t.alive).length;
        if (aliveHarv > 0) {
          const boss = this.tripods.find((t) => t.isBoss && t.alive);
          const pct = boss ? `${Math.ceil((boss.hp / boss.maxHp) * 100)}% HP` : `${aliveHarv} LEFT`;
          return { text: obj.label, progress: pct, complete: false };
        }
      }
    }
    return { text: 'Reach Extraction Hatch', progress: 'READY', complete: true };
  }

  /**
   * Tracks player's active neighborhood POI and fires Exploration Discovery (+25 SC Intel,
   * 4.0s Discovery Toast, intel chime, and live `mapLayout.discoveredPoiIds` sync) on first visit!
   */
  private updateCurrentPoi(): void {
    if (!this.chapter || !this.player || !this.map) return;

    let bestPoi: ChapterDef['pois'][number] | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.chapter.pois.length; i++) {
      const poi = this.chapter.pois[i];
      const d = Math.hypot(this.player.pos.x - poi.x, this.player.pos.z - poi.z);
      if (d <= poi.radius && d < bestDist) {
        bestDist = d;
        bestPoi = poi;
      }
    }
    if (!bestPoi) return;

    this.currentPoiName = bestPoi.name;
    if (!this.discoveredPoiIds.has(bestPoi.id)) {
      this.discoveredPoiIds.add(bestPoi.id);
      this.map.mapLayout.discoveredPoiIds = Array.from(this.discoveredPoiIds);
      this.explorationScripBonus += 25;
      this.discoveryToast = {
        poiId: bestPoi.id,
        name: bestPoi.name,
        category: bestPoi.category,
        bonusScrip: 25,
        subtitle: bestPoi.subtitle ?? 'District reconnaissance logged',
        ttl: 4.0,
      };
      this.audio.playSynthCue('kill_chime', 0.46);
      this.evaluateOptionalObjectives();
    }
  }

  private updateTutorialProgress(): void {
    if (!this.player || !this.map) return;
    const hasBlackbox = this.getItemCount('blackbox_01') > 0;
    const lockedBlackbox = this.player.lockbox.some((s) => s?.itemId === 'blackbox_01');
    const allRunnersDead = this.rivals.filter((r) => r.faction === 'ash_runner').every((r) => !r.alive);
    const nearestExtractDist = this.map.extractPoints.reduce(
      (min, ex) => Math.min(min, this.player!.pos.distanceTo(ex.pos)),
      999
    );

    if (this.tutorialStep === 0 && (this.tutorialMovedDist > 4.5 || this.player.isCrouching)) {
      this.tutorialStep = 1;
    } else if (this.tutorialStep === 1 && hasBlackbox) {
      this.tutorialStep = 2;
    } else if (this.tutorialStep === 2 && (lockedBlackbox || allRunnersDead || nearestExtractDist < 36)) {
      this.tutorialStep = 3;
    } else if (this.tutorialStep === 3 && (this.kills.ashRunners > 0 || allRunnersDead || nearestExtractDist < 28)) {
      // P0-10 fix: advances cleanly even if Harvester incinerates the Ash-Runners!
      this.tutorialStep = 4;
    } else if (this.tutorialStep === 4 && (this.tutorialFlareThrown || nearestExtractDist < 22 || this.activeExtract !== null)) {
      this.tutorialStep = 5;
    }
  }

  private getTutorialStepText(): string | null {
    if (!this.chapter?.isTutorial) return null;
    const touch = this.input.shouldShowTouchControls() || this.input.isTouch();
    const prompts = touch
      ? [
          'STEP 1/6: Move forward and tap CROUCH behind wrecked cars to cut noise & stay hidden.',
          'STEP 2/6: Approach the cyan Vanguard Crate ahead and tap SEARCH to recover Black-Box #01.',
          'STEP 3/6: Tap 🔒 SAFE on Black-Box #01 (or open BAG) to protect it even if you fall.',
          'STEP 4/6: Eliminate the Ash-Runner scavengers ahead — use MED if wounded or bleeding.',
          'STEP 5/6: Tap FLARE to pull the Harvester TriPod away from the North Underpass.',
          'STEP 6/6: Reach the emerald Metro Maintenance Hatch, trigger EXTRACT, and hold!',
        ]
      : [
          'STEP 1/6: Move forward [WASD] and Crouch [C] behind wrecked cars to stay quiet.',
          'STEP 2/6: Approach the cyan Vanguard Crate ahead and Search [F] for Black-Box #01.',
          'STEP 3/6: Click 🔒 SAFE on Black-Box #01 (or press [I]) to lock it in your Safe Box.',
          'STEP 4/6: Eliminate the Ash-Runner scavengers [LMB / RMB ADS] — press [H] to bandage.',
          'STEP 5/6: Throw an Acoustic Decoy Flare [G] to pull the Harvester off the highway.',
          'STEP 6/6: Reach the emerald Metro Maintenance Hatch, trigger EXTRACT [F], and hold!',
        ];
    return prompts[this.tutorialStep] ?? prompts[5];
  }

  private projectWorldMarker(
    id: string,
    label: string,
    worldPos: THREE.Vector3,
    kind: WorldMarkerKind,
    urgent = false
  ): WorldMarker {
    const cam = this.sceneRenderer.camera;
    const dist = this.player ? Math.round(this.player.pos.distanceTo(worldPos)) : 0;
    this._projVec.copy(worldPos).project(cam);

    const behind = this._projVec.z > 1.0;
    let sx = (this._projVec.x + 1) * 0.5;
    let sy = (1 - this._projVec.y) * 0.5;

    if (behind) {
      sx = 1 - sx;
      sy = 0.92;
    }

    const onScreen = !behind && sx >= 0.04 && sx <= 0.96 && sy >= 0.06 && sy <= 0.94;
    sx = clamp(sx, 0.05, 0.95);
    sy = clamp(sy, 0.08, 0.92);

    return { id, label, dist, kind, screenX: sx, screenY: sy, onScreen, urgent };
  }

  private buildRadarAndWorldMarkers(): { radarBlips: RadarBlip[]; worldMarkers: WorldMarker[] } {
    const radarBlips: RadarBlip[] = [];
    const worldMarkers: WorldMarker[] = [];
    if (!this.player || !this.map || !this.chapter) return { radarBlips, worldMarkers };

    const decrypterLvl = this.save.get().upgrades.decrypter;
    const radarRange = 76 + decrypterLvl * 26;
    const showStealth = decrypterLvl >= 2 || this.mapRevealedTimer > 0;

    // TriPods on Radar (ALL visible across 480m Tactical Map!)
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive) continue;
      radarBlips.push({
        x: tp.pos.x,
        z: tp.pos.z,
        type: tp.kind,
        yaw: tp.yaw,
        alerted: tp.alerted,
      });
    }

    // Rivals on Radar (plus urgent hijacker WorldMarker!)
    for (let i = 0; i < this.rivals.length; i++) {
      const r = this.rivals[i];
      if (!r.alive) continue;
      const dist = r.pos.distanceTo(this.player.pos);
      if (r.noiseLevel > 26 || showStealth || dist < 28 || r.isHijacking || r.hasHijackedExtract) {
        radarBlips.push({
          x: r.pos.x,
          z: r.pos.z,
          type: r.faction === 'iron_choir' ? 'choir' : 'runner',
          yaw: showStealth ? r.yaw : undefined,
          alerted: r.isHijacking || r.hasHijackedExtract,
        });
      }
      if (r.isHijacking || r.hasHijackedExtract) {
        worldMarkers.push(
          this.projectWorldMarker(
            `hijack_${r.id}`,
            'WINCH HIJACKER',
            new THREE.Vector3(r.pos.x, r.pos.y + 2.1, r.pos.z),
            'hijacker',
            true
          )
        );
      }
    }

    // Active Objective Marker & Radar Blip
    const objDone = this.areMainObjectivesDone();
    if (!objDone) {
      let objAnchor: THREE.Vector3 | null = null;
      let objLabel = 'OBJECTIVE';

      const neededItemIds = new Set<string>();
      for (const o of this.chapter.objectives) {
        if (o.type === 'recover' && o.itemId && this.getItemCount(o.itemId) < o.count) {
          neededItemIds.add(o.itemId);
        }
      }

      const unlootedObjCrate = this.map.crates.find(
        (c) => c.items.some((s) => neededItemIds.has(s.itemId))
      );
      const unlootedObjVault = !unlootedObjCrate
        ? this.map.vaults.find((v) => v.items.some((s) => neededItemIds.has(s.itemId)))
        : undefined;

      if (unlootedObjCrate) {
        objAnchor = unlootedObjCrate.pos;
        objLabel = unlootedObjCrate.name.toUpperCase();
      } else if (unlootedObjVault) {
        objAnchor = unlootedObjVault.pos;
        objLabel = unlootedObjVault.name.toUpperCase();
      } else if (neededItemIds.has('stalker_lens')) {
        const stalker = this.tripods.find((t) => t.kind === 'stalker' && t.alive);
        if (stalker) {
          objAnchor = stalker.eyeWorldPos;
          objLabel = 'STALKER-PROBE';
        }
      } else if (this.chapter.objectives.some((o) => o.type === 'kill_tripod')) {
        const bossHarv = this.tripods.find((t) => t.kind === 'harvester' && t.alive);
        if (bossHarv) {
          objAnchor = bossHarv.eyeWorldPos;
          objLabel = this.chapter.bossName ?? 'HARVESTER';
        }
      }

      if (objAnchor) {
        radarBlips.push({ x: objAnchor.x, z: objAnchor.z, type: 'objective' });
        worldMarkers.push(
          this.projectWorldMarker(
            'obj_main',
            objLabel,
            new THREE.Vector3(objAnchor.x, objAnchor.y + 1.8, objAnchor.z),
            'objective',
            false
          )
        );
      }
    }

    // Dynamic Radio Distress Cache ('cache' RadarBlip & WorldMarker!)
    if (
      this.distressCache.triggered &&
      this.distressCache.container &&
      !this.distressCache.container.opened &&
      this.distressCache.container.items.length > 0
    ) {
      radarBlips.push({ x: this.distressCache.pos.x, z: this.distressCache.pos.z, type: 'cache' });
      worldMarkers.push(
        this.projectWorldMarker(
          'distress_cache',
          'DISTRESS CACHE',
          new THREE.Vector3(this.distressCache.pos.x, this.distressCache.pos.y + 2.2, this.distressCache.pos.z),
          'cache',
          true
        )
      );
    }

    // Supply Pod Drop
    if (this.supplyDrop.triggered && (!this.supplyDrop.container || !this.supplyDrop.container.opened)) {
      radarBlips.push({ x: this.supplyDrop.pos.x, z: this.supplyDrop.pos.z, type: 'supply_drop' });
      worldMarkers.push(
        this.projectWorldMarker(
          'supply_drop',
          'SUPPLY POD',
          new THREE.Vector3(this.supplyDrop.pos.x, this.supplyDrop.pos.y + 2.6, this.supplyDrop.pos.z),
          'supply_drop',
          true
        )
      );
    }

    // Extraction Hatches (ALL 2-4 spread-out extracts on Tactical Map; nearby or ready extracts in 3D HUD!)
    for (let i = 0; i < this.map.extractPoints.length; i++) {
      const ex = this.map.extractPoints[i];
      radarBlips.push({ x: ex.pos.x, z: ex.pos.z, type: 'extract', alerted: ex.active });
      if (objDone || ex.active || this.player.pos.distanceTo(ex.pos) < 85) {
        worldMarkers.push(
          this.projectWorldMarker(
            ex.id,
            ex.isConduit ? 'SILENT CONDUIT' : 'EXTRACT',
            new THREE.Vector3(ex.pos.x, ex.pos.y + 2.4, ex.pos.z),
            ex.isConduit ? 'extract_conduit' : 'extract',
            ex.active
          )
        );
      }
    }

    // Terminals & Vaults (all revealed across 480m Tactical Map for 60s when Terminal hacked!)
    for (let i = 0; i < this.map.terminals.length; i++) {
      const t = this.map.terminals[i];
      if (t.hacked) continue;
      const d = this.player.pos.distanceTo(t.pos);
      if (d < radarRange || this.mapRevealedTimer > 0) {
        radarBlips.push({ x: t.pos.x, z: t.pos.z, type: 'terminal' });
      }
      if (d < 36 && worldMarkers.length < 10) {
        worldMarkers.push(
          this.projectWorldMarker(t.id, 'TERMINAL', new THREE.Vector3(t.pos.x, t.pos.y + 1.8, t.pos.z), 'terminal')
        );
      }
    }
    for (let i = 0; i < this.map.vaults.length; i++) {
      const v = this.map.vaults[i];
      if (v.items.length === 0) continue;
      const d = this.player.pos.distanceTo(v.pos);
      if (d < radarRange || this.mapRevealedTimer > 0 || !v.locked) {
        radarBlips.push({ x: v.pos.x, z: v.pos.z, type: 'vault' });
      }
      if ((d < 34 || (!v.locked && d < 72)) && worldMarkers.length < 10) {
        worldMarkers.push(
          this.projectWorldMarker(
            v.id,
            v.locked ? 'LOCKED VAULT' : 'VAULT',
            new THREE.Vector3(v.pos.x, v.pos.y + 1.6, v.pos.z),
            'vault'
          )
        );
      }
    }

    // Roof Shelters (always on Tactical Map, urgent 3D markers during Thermal Sweep!)
    const sweepWarn = this.thermalSweepCountdown > 0 || this.thermalSweepActive;
    let nearestShelter: { id: string; name: string; center: THREE.Vector3 } | null = null;
    let nearestShelterD = Infinity;
    for (let i = 0; i < this.map.shelterZones.length; i++) {
      const sh = this.map.shelterZones[i];
      radarBlips.push({ x: sh.center.x, z: sh.center.z, type: 'shelter' });
      if (sweepWarn) {
        const d = Math.hypot(sh.center.x - this.player.pos.x, sh.center.z - this.player.pos.z);
        if (d < nearestShelterD) {
          nearestShelterD = d;
          nearestShelter = sh;
        }
      }
    }
    if (sweepWarn && nearestShelter && !this.player.underRoof) {
      worldMarkers.push(
        this.projectWorldMarker(
          `shelter_${nearestShelter.id}`,
          'ROOF SHELTER',
          new THREE.Vector3(nearestShelter.center.x, nearestShelter.center.y + 2.2, nearestShelter.center.z),
          'shelter',
          true
        )
      );
    }

    // Active Flares
    if (this.weather) {
      for (let i = 0; i < this.weather.activeFlares.length; i++) {
        const f = this.weather.activeFlares[i];
        radarBlips.push({ x: f.pos.x, z: f.pos.z, type: 'flare' });
      }
    }

    // Custom Waypoint Pin
    if (this.customWaypoint) {
      const wy = this.map.getHeightAt(this.customWaypoint.x, this.customWaypoint.z);
      radarBlips.push({ x: this.customWaypoint.x, z: this.customWaypoint.z, type: 'waypoint' });
      worldMarkers.push(
        this.projectWorldMarker(
          'custom_wp',
          'WAYPOINT',
          new THREE.Vector3(this.customWaypoint.x, wy + 2.2, this.customWaypoint.z),
          'waypoint'
        )
      );
    }

    return { radarBlips, worldMarkers: worldMarkers.slice(0, 12) };
  }

  getSnapshot(): RaidHudSnapshot {
    if (!this.player || !this.map || !this.chapter) {
      return {
        hp: 100,
        maxHp: 100,
        armor: 0,
        maxArmor: 0,
        stamina: 100,
        maxStamina: 100,
        staminaExhausted: false,
        bleeding: 0,
        legTrauma: false,
        underRoof: false,
        inCover: false,
        encumbranceTier: 'light',
        weightKg: 0,
        maxWeightKg: 14,
        adrenalineActive: false,
        activeWeaponName: 'M9-S Rust Sidearm',
        activeWeaponId: 'm9s',
        activeSlot: 0,
        secondaryWeaponName: null,
        magAmmo: 15,
        magSize: 15,
        reserveAmmo: 30,
        isReloading: false,
        reloadProgress: 0,
        isAds: false,
        isCrouching: false,
        isSprinting: false,
        sprintLocked: false,
        spreadDeg: 1.5,
        chargeProgress: 0,
        hitmarkerKind: 'none',
        hitmarkerAlpha: 0,
        action: null,
        bandageCount: 0,
        medkitCount: 0,
        armorPlateCount: 0,
        sutureCount: 0,
        ammoTinCount: 0,
        flareCount: 0,
        empCount: 0,
        hasKeycard: false,
        chapterId: 'prologue',
        chapterTitle: '',
        poiName: '',
        objectiveText: '',
        objectiveProgress: '',
        objectiveComplete: false,
        extractActive: false,
        extractProgress: 0,
        extractTimeLeft: 0,
        extractHijacked: false,
        extractHijackerAlive: false,
        raidTimeSec: 0,
        thermalSweepCountdown: 0,
        thermalSweepActive: false,
        supplyDropActive: false,
        tutorialStepText: null,
        playerX: 0,
        playerY: 0,
        playerZ: 0,
        playerYaw: 0,
        mapSize: 380,
        mapLayout: EMPTY_LAYOUT,
        radarBlips: [],
        worldMarkers: [],
        acousticPings: [],
        damageArcs: [],
        harvesterAlertLevel: 0,
        harvesterBeamLock: false,
        customWaypoint: null,
        interactPrompt: null,
        lootDrawer: null,
        bagItems: [],
        lockboxItems: [],
        lockboxSlots: 2,
        radioMessage: null,
        statusToast: null,
        bossBar: null,
        isDead: false,
        isPaused: this.paused,
        blackoutMode: false,
        discoveredPoiIds: [],
        totalPoiCount: 0,
        discoveryToast: null,
        buildingsLootedCount: 0,
        totalCratesCount: 0,
        openedCratesCount: 0,
        stealthNoisePct: 8,
        stealthHearingRadiusM: 6.8,
        concealmentState: 'CONCEALED',
        nearestHarvesterDistM: 999,
        wellFedRemainingSec: 0,
        optionalObjectives: [],
        craftableRecipeIds: [],
      };
    }

    const p = this.player;
    const activeSlot = p.getActiveSlot();
    const activeWep = p.getActiveWeapon();
    const secSlot = p.getSecondarySlot();
    const objSum = this.getObjectiveSummary();
    const optionalObjectives = this.evaluateOptionalObjectives();
    const craftableRecipeIds = this.computeCraftableRecipeIds();
    const stealth = this.computeStealthTelemetry();

    let maxAlertLevel = 0;
    let beamLock = false;
    let bossBar: { name: string; hp: number; maxHp: number; phase: string } | null = null;
    for (let i = 0; i < this.tripods.length; i++) {
      const tp = this.tripods[i];
      if (!tp.alive) continue;
      // Blocker #4B fix: gate HUD alert/beamLock strictly on player targeting or near-player beam!
      const lvl = tp.getPlayerAlertLevel(p.pos);
      if (lvl > maxAlertLevel) maxAlertLevel = lvl;
      if (tp.isBeamLockingPlayer(p.pos)) beamLock = true;
      if (tp.isBoss) {
        const phase =
          tp.state === 'venting'
            ? 'VENTS EXPOSED — STRIKE NOW'
            : tp.state === 'stunned'
            ? 'EMP OVERLOADED'
            : tp.state === 'charging' || tp.state === 'firing'
            ? 'HEAT-RAY ACTIVE'
            : 'CARAPACE SHIELDED';
        bossBar = {
          name: this.chapter.bossName ?? 'SOVEREIGN-01 (APEX HARVESTER)',
          hp: Math.ceil(tp.hp),
          maxHp: tp.maxHp,
          phase,
        };
      }
    }

    const { radarBlips, worldMarkers } = this.buildRadarAndWorldMarkers();

    const acousticPings: AcousticPing[] = this.timedPings.map((tp) => ({
      bearingRad: this.computeRelativeBearing(tp.sourceX, tp.sourceZ),
      intensity: tp.intensity * clamp(tp.ttl / tp.maxTtl, 0, 1),
      kind: tp.kind,
    }));

    const damageArcs: DamageArc[] = this.timedDamageArcs.map((da) => ({
      bearingRad: this.computeRelativeBearing(da.sourceX, da.sourceZ),
      intensity: da.intensity * clamp(da.ttl / da.maxTtl, 0, 1),
    }));

    const nearestPrompt = this.openLoot ? null : this.computeNearestInteractPrompt()?.prompt ?? null;
    this.lastCachedPrompt = nearestPrompt;

    let lootDrawer: ActiveLootDrawerState | null = null;
    if (this.openLoot) {
      const isSearching = this.lootSearchDuration > 0 && this.lootSearchElapsed < this.lootSearchDuration;
      lootDrawer = {
        containerId: this.openLoot.ref.id,
        title: this.openLoot.ref.name,
        items: this.openLoot.ref.items.map((x) => ({ ...x })),
        isSearching,
        searchProgress:
          this.lootSearchDuration > 0
            ? clamp(this.lootSearchElapsed / this.lootSearchDuration, 0, 1)
            : 1,
        revealedCount: this.lootRevealedCount,
        containerKind: this.openLootArchetype,
        searchNoiseDb: this.openLootNoiseDb,
      };
    }

    const lockboxItems: ItemStack[] = [];
    for (let i = 0; i < p.lockbox.length; i++) {
      const s = p.lockbox[i];
      if (s && s.qty > 0) lockboxItems.push({ ...s });
    }

    const extractProgress = this.activeExtract
      ? clamp(1 - this.activeExtract.timer / Math.max(1, this.activeExtractDuration), 0, 1)
      : 0;

    return {
      hp: Math.ceil(p.hp),
      maxHp: p.maxHp,
      armor: Math.ceil(p.armor),
      maxArmor: p.maxArmor,
      stamina: Math.round(p.stamina),
      maxStamina: p.maxStamina,
      staminaExhausted: p.staminaExhausted,
      bleeding: p.bleeding,
      legTrauma: p.legTrauma,
      underRoof: p.underRoof,
      inCover: p.inCover,
      encumbranceTier: p.getEncumbranceTier(),
      weightKg: p.getBackpackWeight(),
      maxWeightKg: p.getMaxWeightKg(),
      adrenalineActive: p.adrenalineTimer > 0,

      activeWeaponName: activeWep.name,
      activeWeaponId: activeWep.id,
      activeSlot: p.activeSlotIndex,
      secondaryWeaponName: secSlot ? WEAPONS[secSlot.id].name : null,
      magAmmo: activeSlot.mag,
      magSize: activeWep.magSize,
      reserveAmmo: activeSlot.reserve,
      isReloading: p.reloadTimer > 0,
      reloadProgress: p.getReloadProgress(),
      isAds: p.isAds,
      isCrouching: p.isCrouching,
      isSprinting: p.isSprinting,
      sprintLocked: p.sprintLocked,
      spreadDeg: p.getSpreadDeg(),
      chargeProgress: p.getChargeProgress(),
      hitmarkerKind: this.hitmarkerKind,
      hitmarkerAlpha: this.hitmarkerTimer > 0 ? clamp(this.hitmarkerTimer / this.hitmarkerMaxTimer, 0, 1) : 0,

      action: p.getActionState(),
      bandageCount: p.consumables.bandage ?? 0,
      medkitCount: p.consumables.med_injector ?? 0,
      armorPlateCount: p.getBagItemCount('armor_plate'),
      sutureCount: p.getBagItemCount('suture_kit'),
      ammoTinCount: p.getBagItemCount('ammo_tin'),
      flareCount: p.consumables.decoy_flare ?? 0,
      empCount: p.consumables.emp_charge ?? 0,
      hasKeycard: p.hasItemAnywhere('conduit_keycard'),

      chapterId: this.chapter.id,
      chapterTitle: this.chapter.title,
      poiName: this.currentPoiName,
      objectiveText: objSum.text,
      objectiveProgress: objSum.progress,
      objectiveComplete: objSum.complete,
      extractActive: this.activeExtract !== null,
      extractProgress,
      extractTimeLeft: this.activeExtract ? Math.max(0, Math.ceil(this.activeExtract.timer)) : 0,
      extractHijacked: this.extractHijacked,
      extractHijackerAlive: Boolean(this.hijackerRival && this.hijackerRival.alive),
      raidTimeSec: this.raidTimeSec,
      thermalSweepCountdown: Math.max(0, this.thermalSweepCountdown),
      thermalSweepActive: this.thermalSweepActive,
      supplyDropActive:
        this.supplyDrop.triggered && (!this.supplyDrop.container || !this.supplyDrop.container.opened),
      tutorialStepText: this.getTutorialStepText(),

      playerX: p.pos.x,
      playerY: p.pos.y,
      playerZ: p.pos.z,
      playerYaw: p.yaw,
      mapSize: this.map.size,
      mapLayout: this.map.mapLayout,
      radarBlips,
      worldMarkers,
      acousticPings,
      damageArcs,
      harvesterAlertLevel: maxAlertLevel,
      harvesterBeamLock: beamLock,
      customWaypoint: this.customWaypoint ? { ...this.customWaypoint } : null,

      interactPrompt: this.lastCachedPrompt,
      lootDrawer,
      bagItems: p.backpack.map((x) => ({ ...x })),
      lockboxItems,
      lockboxSlots: this.save.getLockboxCapacity(),

      radioMessage: this.radioMessage
        ? { sender: this.radioMessage.sender, text: this.radioMessage.text, urgent: this.radioMessage.urgent }
        : null,
      statusToast: this.statusToast ? this.statusToast.text : null,
      bossBar,
      isDead: !p.alive,
      isPaused: this.paused,
      blackoutMode: this.blackoutMode,

      discoveredPoiIds: Array.from(this.discoveredPoiIds),
      totalPoiCount: this.chapter.pois.length,
      discoveryToast: this.discoveryToast
        ? {
            poiId: this.discoveryToast.poiId,
            name: this.discoveryToast.name,
            category: this.discoveryToast.category,
            bonusScrip: this.discoveryToast.bonusScrip,
            subtitle: this.discoveryToast.subtitle,
          }
        : null,
      buildingsLootedCount: this.lootedBuildingIndices.size,
      totalCratesCount: this.initialCrateIds.size,
      openedCratesCount: this.getOpenedCratesCount(),

      stealthNoisePct: stealth.stealthNoisePct,
      stealthHearingRadiusM: stealth.stealthHearingRadiusM,
      concealmentState: stealth.concealmentState,
      nearestHarvesterDistM: stealth.nearestHarvesterDistM,
      wellFedRemainingSec: p.wellFedTimer > 0 ? Math.ceil(p.wellFedTimer) : 0,
      optionalObjectives,
      craftableRecipeIds,
    };
  }

  // ===========================================================================
  // RAID COMPLETION & FULL ZERO-LEAK GPU DISPOSAL (Fixes P1-1!)
  // ===========================================================================

  private completeRaid(extracted: boolean, customReason?: string): void {
    if (this.finished || !this.chapter || !this.player) return;
    const optProgress = this.evaluateOptionalObjectives();
    const optionalObjectivesCompleted = optProgress.filter((o) => o.completed).length;
    const rawOptionalScrip = optProgress.reduce((sum, o) => sum + (o.completed ? o.bonusScrip : 0), 0);

    this.finished = true;
    this.active = false;
    this.input.setActive(false);
    this.input.exitPointerLock();
    this.audio.stopHarvesterPresence();
    this.audio.setSuppression(0);
    this.audio.setRainActive(false);
    void this.audio.setMusicMood('shelter');

    const objDone = this.areMainObjectivesDone();
    const earlyExfil = extracted && !objDone;
    const mult = this.blackoutMode ? 1.8 : 1.0;
    const optionalBonusScrip = extracted ? Math.round(rawOptionalScrip * mult) : 0;

    let scripEarned = 0;
    if (extracted) {
      scripEarned += Math.round((objDone ? this.chapter.rewardScrip : 150) * mult);
      scripEarned += optionalBonusScrip;
      scripEarned += this.explorationScripBonus;
      scripEarned +=
        this.kills.harvesters * 450 +
        this.kills.stalkers * 180 +
        this.kills.ironChoir * 90 +
        this.kills.ashRunners * 45;
    }

    const lockboxSaved: ItemStack[] = [];
    for (const s of this.player.lockbox) {
      if (s && s.qty > 0) lockboxSaved.push({ ...s });
    }

    const result: RaidResult = {
      extracted,
      earlyExfil,
      chapterId: this.chapter.id,
      blackoutMode: this.blackoutMode,
      durationSec: Math.round(this.raidTimeSec),
      extractedItems: extracted ? this.player.backpack.map((x) => ({ ...x })) : [],
      lostItems: extracted ? [] : this.player.backpack.map((x) => ({ ...x })),
      lockboxSaved,
      scripEarned,
      kills: { ...this.kills },
      logsFound: [...this.logsFound],
      objectiveComplete: objDone,
      optionalObjectivesCompleted,
      optionalBonusScrip,
      deathReason: customReason || this.player.deathReason,
    };

    this.save.applyRaidResult(result, this.player.consumables, this.player.lockbox);
    this.callbacks.onRaidComplete(result);
  }

  private cleanupActiveRaid(): void {
    this.active = false;
    this.openLoot = null;
    this.activeExtract = null;
    this.hijackerRival = null;
    this.processedDeadRivals.clear();
    this.processedDeadTriPods.clear();
    this.discoveredPoiIds.clear();
    this.discoveryToast = null;
    this.explorationScripBonus = 0;
    this.initialCrateIds.clear();
    this.playerOpenedContainerIds.clear();
    this.lootedBuildingIndices.clear();
    this.containerToBuildingIdx.clear();
    this.playerLootedContainersById.clear();
    this.hackedTerminalIds.clear();
    this.openedVaultIds.clear();
    this.fieldCraftCount = 0;
    this.completedOptionalIds.clear();
    this.acousticSpikeRadius = 0;
    this.distressCache = {
      triggered: false,
      pos: new THREE.Vector3(),
      poiId: '',
      poiName: '',
      mesh: null,
      lidMesh: null,
      ledMat: null,
      container: null,
    };

    if (this.combatVfx) {
      this.combatVfx.dispose();
      this.combatVfx = null;
    }
    if (this.weather) {
      this.weather.dispose();
      this.weather = null;
    }
    if (this.player) {
      this.player.dispose(this.sceneRenderer.scene);
      this.player = null;
    }
    for (let i = 0; i < this.tripods.length; i++) {
      this.tripods[i].dispose(this.sceneRenderer.scene);
    }
    this.tripods = [];
    if (this.legBatcher) {
      this.legBatcher.dispose(this.sceneRenderer.scene);
      this.legBatcher = null;
    }
    for (let i = 0; i < this.rivals.length; i++) {
      this.rivals[i].dispose(this.sceneRenderer.scene);
    }
    this.rivals = [];

    for (let i = 0; i < this.dynamicGeos.length; i++) {
      this.dynamicGeos[i].dispose();
    }
    this.dynamicGeos = [];
    for (let i = 0; i < this.dynamicMats.length; i++) {
      this.dynamicMats[i].dispose();
    }
    this.dynamicMats = [];

    if (this.map) {
      this.sceneRenderer.scene.remove(this.map.root);
      this.map.dispose();
      this.map = null;
    }

    this.sceneRenderer.resetPooledLights();
    this.audio.stopHarvesterPresence();
    this.audio.setSuppression(0);
    this.audio.setRainActive(false);
  }

  dispose(): void {
    this.finished = true;
    this.input.setActive(false);
    this.input.exitPointerLock();
    this.audio.stopHarvesterPresence();
    this.cleanupActiveRaid();
  }
}
