export type WeaponId = 'm9s' | 'k47' | 'viper12' | 'm24' | 'xr9';
export type ConsumableId = 'bandage' | 'med_injector' | 'decoy_flare' | 'emp_charge';
export type ItemRarity = 'common' | 'uncommon' | 'rare' | 'alien' | 'quest';
export type ChapterId = 'prologue' | 'ch1' | 'ch2' | 'ch3' | 'ch4';
export type GraphicsPreset = 'ultra' | 'balanced' | 'performance';
export type TouchMode = 'auto' | 'always' | 'hidden';
export type AimAssistMode = 'standard' | 'subtle' | 'off';
export type AdsMode = 'toggle' | 'hold';
export type FactionId = 'player' | 'ash_runner' | 'iron_choir' | 'tripod';
export type MusicMood = 'menu' | 'shelter' | 'raid_calm' | 'raid_alert' | 'extracting' | 'silent';

export type PoiCategory = 'med' | 'armory' | 'salvage' | 'alien' | 'extract' | 'objective';

export interface PoiDef {
  id: string;
  name: string;
  category: PoiCategory;
  x: number;
  z: number;
  radius: number;
  subtitle?: string;
}

export interface PoiDiscoveryToast {
  poiId: string;
  name: string;
  category: PoiCategory;
  bonusScrip: number;
  subtitle: string;
}

export interface PatrolGraphNode {
  id: string;
  x: number;
  z: number;
  neighbors: string[];
  isIntersection?: boolean;
  isPlaza?: boolean;
  districtId?: string;
}

export interface MapRoadDef {
  x: number;
  z: number;
  w: number;
  d: number;
  rotY?: number;
  kind?: 'highway' | 'street' | 'rail' | 'plaza';
}

export interface MapBuildingDef {
  x: number;
  z: number;
  w: number;
  d: number;
  rotY?: number;
  enterable?: boolean;
  lootCategory?: PoiCategory;
  label?: string;
}

export interface MapWaterZoneDef {
  x: number;
  z: number;
  w: number;
  d: number;
  radius?: number;
}

export interface MapZoneLabelDef {
  x: number;
  z: number;
  name: string;
  category?: PoiCategory;
}

export interface MapLayoutData {
  roads: MapRoadDef[];
  buildings: MapBuildingDef[];
  waterZones: MapWaterZoneDef[];
  zoneLabels: MapZoneLabelDef[];
  discoveredPoiIds?: string[];
}

export type WorldMarkerKind =
  | 'objective'
  | 'extract'
  | 'extract_conduit'
  | 'supply_drop'
  | 'cache'
  | 'shelter'
  | 'vault'
  | 'terminal'
  | 'hijacker'
  | 'waypoint';

export interface WorldMarker {
  id: string;
  label: string;
  dist: number;
  kind: WorldMarkerKind;
  screenX: number; // normalized 0..1 viewport X
  screenY: number; // normalized 0..1 viewport Y
  onScreen: boolean;
  urgent?: boolean;
}

export interface AcousticPing {
  bearingRad: number;
  intensity: number; // 0..1
  kind: 'step' | 'gun' | 'tripod' | 'shriek';
}

export interface DamageArc {
  bearingRad: number;
  intensity: number; // 0..1
}

export type ContainerArchetype =
  | 'medicine_cabinet'
  | 'pantry_rations'
  | 'vehicle_trunk'
  | 'workbench_toolbox'
  | 'civilian_duffel'
  | 'police_locker'
  | 'drop_team_case';

export type FieldCraftRecipeId =
  | 'craft_bandage'
  | 'craft_ammo'
  | 'craft_plate'
  | 'craft_flare'
  | 'craft_emp';

export type ConcealmentState = 'HIDDEN' | 'CONCEALED' | 'EXPOSED' | 'SPOTTED';

export type OptionalObjectiveType =
  | 'loot_containers'
  | 'loot_archetype'
  | 'hack_terminals'
  | 'open_vaults'
  | 'discover_pois'
  | 'kill_stalkers'
  | 'field_craft';

export interface OptionalObjectiveDef {
  id: string;
  label: string;
  type: OptionalObjectiveType;
  targetCount: number;
  containerArchetype?: ContainerArchetype;
  bonusScrip: number;
}

export interface OptionalObjectiveProgress {
  id: string;
  label: string;
  current: number;
  target: number;
  completed: boolean;
  bonusScrip: number;
}

export type PlayerActionKind =
  | 'heal_wrap'
  | 'heal_inject'
  | 'suture'
  | 'plate'
  | 'ammo'
  | 'eat_ration'
  | 'search'
  | 'breach'
  | 'hack'
  | 'extract';

export type PlayerActionState = null | {
  kind: PlayerActionKind;
  label: string;
  progress: number; // 0..1
  duration: number; // seconds
};

export interface WeaponDef {
  id: WeaponId;
  name: string;
  subtitle: string;
  slot: 'sidearm' | 'primary';
  damage: number;
  armorPen: number; // 0..1 fraction ignoring armor
  fireRate: number; // rounds per second
  pellets: number;
  magSize: number;
  reserveStart: number;
  reloadTime: number; // seconds
  spread: number; // radians hipfire
  adsSpread: number; // radians ADS
  recoilPitch: number; // radians upward kick per shot
  recoilYaw: number; // radians horizontal recoil jitter amplitude
  recoilRecovery: number; // spring recovery rate per second
  bloomPerShot: number; // dynamic spread bloom added per shot (radians)
  chargeTime: number; // capacitor pre-charge seconds (0 for conventional, 0.22 for xr9)
  noiseRadius: number; // meters acoustic ping
  range: number;
  cost: number;
  craftRecipe?: { scrap: number; cores: number };
  modelType: 'pistol' | 'carbine' | 'shotgun' | 'dmr' | 'rail';
  sfxKey: 'gun_pistol' | 'gun_carbine' | 'gun_shotgun' | 'gun_dmr' | 'gun_rail';
  description: string;
}

export interface ConsumableDef {
  id: ConsumableId;
  name: string;
  shortLabel: string;
  cost: number;
  weight: number;
  maxStack: number;
  description: string;
}

export interface LootItemDef {
  id: string;
  name: string;
  rarity: ItemRarity;
  value: number;
  weight: number;
  isQuest?: boolean;
  craftMaterial?: boolean;
  usableInRaid?: 'heal' | 'plate' | 'ammo' | 'keycard' | 'ration';
  description: string;
}

export interface FieldCraftRecipeDef {
  id: FieldCraftRecipeId;
  name: string;
  subtitle: string;
  category: 'med' | 'ammo' | 'armor' | 'tactical';
  ingredients: { itemId: string; qty: number }[];
  grantConsumable?: keyof PlayerLoadout['consumables'];
  grantItem?: { itemId: string; qty: number };
}

export interface ItemStack {
  itemId: string;
  qty: number;
}

export interface StoryLogDef {
  id: string;
  code: string;
  title: string;
  chapterHint: string;
  author: string;
  body: string;
}

export interface BunkerUpgradeDef {
  id: 'medbay' | 'armory' | 'lockbox' | 'decrypter';
  name: string;
  maxLevel: number;
  costs: { scrip: number; scrap: number; cores: number }[];
  effectSummary: string[];
}

export interface ChapterObjectiveDef {
  type: 'recover' | 'kill_tripod' | 'extract';
  itemId?: string;
  count: number;
  label: string;
}

export interface ChapterDef {
  id: ChapterId;
  numberLabel: string;
  title: string;
  subtitle: string;
  artPath: string;
  mapSize: number;
  theme: 'suburbs' | 'overpass' | 'avenue' | 'depot' | 'cathedral' | 'cradle';
  harvesters: number;
  stalkers: number;
  ashRunners: number;
  ironChoir: number;
  neighborhoodCount?: number;
  enterableCount?: number;
  extractDelaySec: number;
  fogDensity: number;
  fogColor: string;
  skyTop: string;
  skyHorizon: string;
  ambientLight: number;
  pois: PoiDef[];
  hasSupplyDrop: boolean;
  hasThermalSweep: boolean;
  objectives: ChapterObjectiveDef[];
  optionalObjectives?: OptionalObjectiveDef[];
  briefingLines: { speaker: string; text: string }[];
  rewardScrip: number;
  isTutorial?: boolean;
  bossName?: string;
}

export interface PlayerLoadout {
  primary: WeaponId | null;
  sidearm: WeaponId;
  armorTier: number; // 0..3
  consumables: Record<ConsumableId, number>;
  lockbox: (ItemStack | null)[];
  backpack: ItemStack[];
}

export interface GameSettings {
  graphics: GraphicsPreset;
  touchMode: TouchMode;
  sensitivity: number;
  musicVol: number;
  sfxVol: number;
  invertY: boolean;
  aimAssist: AimAssistMode;
  adsMode: AdsMode;
}

export interface SaveState {
  version: number;
  scrip: number;
  unlockedChapters: ChapterId[];
  completedChapters: ChapterId[];
  tutorialDone: boolean;
  unlockedWeapons: WeaponId[];
  ownedArmorTiers: number[];
  stash: ItemStack[];
  loadout: PlayerLoadout;
  upgrades: Record<'medbay' | 'armory' | 'lockbox' | 'decrypter', number>;
  discoveredLogs: string[];
  stats: {
    raids: number;
    extractions: number;
    kia: number;
    tripodsDestroyed: number;
    rivalsEliminated: number;
    lootExtractedValue: number;
  };
  settings: GameSettings;
}

export interface RaidResult {
  extracted: boolean;
  earlyExfil?: boolean;
  chapterId: ChapterId;
  blackoutMode: boolean;
  durationSec: number;
  extractedItems: ItemStack[];
  lostItems: ItemStack[];
  lockboxSaved: ItemStack[];
  scripEarned: number;
  solidarityRation?: number;
  kitLost?: boolean;
  kills: {
    harvesters: number;
    stalkers: number;
    ashRunners: number;
    ironChoir: number;
  };
  logsFound: string[];
  objectiveComplete: boolean;
  optionalObjectivesCompleted?: number;
  optionalBonusScrip?: number;
  deathReason?: string;
}

export interface RadarBlip {
  x: number;
  z: number;
  type:
    | 'harvester'
    | 'stalker'
    | 'runner'
    | 'choir'
    | 'extract'
    | 'objective'
    | 'ping'
    | 'flare'
    | 'supply_drop'
    | 'cache'
    | 'terminal'
    | 'vault'
    | 'waypoint'
    | 'shelter';
  yaw?: number;
  alerted?: boolean;
}
