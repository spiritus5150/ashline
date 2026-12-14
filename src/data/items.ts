import {
  BunkerUpgradeDef,
  ContainerArchetype,
  FieldCraftRecipeDef,
  LootItemDef,
} from '../types/game';

export const LOOT_ITEMS: Record<string, LootItemDef> = {
  scrap_alloy: {
    id: 'scrap_alloy',
    name: 'Salvaged Alloys',
    rarity: 'common',
    value: 95,
    weight: 0.8,
    craftMaterial: true,
    description: 'Milled titanium struts and copper wiring needed for Station 14 fabrication and field repairs.',
  },
  antiseptic_cloth: {
    id: 'antiseptic_cloth',
    name: 'Sterile Gauze & Alcohol',
    rarity: 'common',
    value: 65,
    weight: 0.2,
    craftMaterial: true,
    description:
      'Sealed antiseptic dressing and isopropyl swabs from household medicine cabinets. Essential for crafting field wraps and salvaged armor patches.',
  },
  gunpowder_tin: {
    id: 'gunpowder_tin',
    name: 'Propellant & Primers',
    rarity: 'common',
    value: 85,
    weight: 0.3,
    craftMaterial: true,
    description:
      'Dry smokeless powder canister and brass percussion primers pulled from trunks and lockers. Used to fabricate field ammo packs and decoy flares.',
  },
  copper_coil: {
    id: 'copper_coil',
    name: 'Transformer Copper Coil',
    rarity: 'uncommon',
    value: 130,
    weight: 0.4,
    craftMaterial: true,
    description:
      'Heavy enamel-wound inductor stripped from utility transformers and workbenches. Core winding for EMP Arc Charges.',
  },
  chem_cell: {
    id: 'chem_cell',
    name: 'Thermal Lithium Cell',
    rarity: 'uncommon',
    value: 140,
    weight: 0.3,
    craftMaterial: true,
    description:
      'High-discharge industrial battery cell salvaged from vehicles and clinics. Fuels Acoustic Decoy Flares and EMP Arc Charges.',
  },
  canned_rations: {
    id: 'canned_rations',
    name: 'Sealed Pantry Rations',
    rarity: 'common',
    value: 80,
    weight: 0.4,
    usableInRaid: 'ration',
    description: '+20 HP, +60 Stamina & 25s Well-Fed stamina boost.',
  },
  water_filter: {
    id: 'water_filter',
    name: 'Charcoal Water Filter',
    rarity: 'common',
    value: 115,
    weight: 0.6,
    description: 'Sealed pre-collapse purifier cartridge. Keeps the metro cisterns potable.',
  },
  ammo_tin: {
    id: 'ammo_tin',
    name: 'Surplus 5.56 Tin',
    rarity: 'uncommon',
    value: 165,
    weight: 1.0,
    usableInRaid: 'ammo',
    description: 'Vacuum-sealed brass rounds untouched by acid rain. Usable in-raid (1.5s) to replenish reserve magazines.',
  },
  suture_kit: {
    id: 'suture_kit',
    name: 'Field Suture Kit',
    rarity: 'uncommon',
    value: 210,
    weight: 0.5,
    usableInRaid: 'heal',
    description: 'Sterile surgical clamps, antibiotics, and plasma expanders. Usable in-raid (2.6s) to cure bleed, heal leg trauma, and restore +80 HP.',
  },
  armor_plate: {
    id: 'armor_plate',
    name: 'Ceramic Strike Plate',
    rarity: 'rare',
    value: 340,
    weight: 1.5,
    usableInRaid: 'plate',
    description: 'Intact Level-IV torso insert prized by Quartermasters. Usable in-raid (2.4s) to restore +50% armor integrity (or strap on salvaged Tier-1 protection).',
  },
  conduit_keycard: {
    id: 'conduit_keycard',
    name: 'Metro Conduit Keycard',
    rarity: 'uncommon',
    value: 280,
    weight: 0.1,
    usableInRaid: 'keycard',
    description: 'Encrypted transit maintenance card. Silently unlocks Security Vaults (1.0s) or powers Silent Conduit Extraction hatches without sounding a siren.',
  },
  stalker_lens: {
    id: 'stalker_lens',
    name: 'Stalker Optic Lens',
    rarity: 'rare',
    value: 520,
    weight: 0.9,
    description: 'Cryo-cooled alien targeting prism torn from a felled Stalker-Probe.',
  },
  harmonic_core: {
    id: 'harmonic_core',
    name: 'Harmonic Resonance Core',
    rarity: 'alien',
    value: 980,
    weight: 1.4,
    craftMaterial: true,
    description: 'Still humming at 19 Hz. Powers Station 14 shielding and XR-9 rail capacitors.',
  },
  blackbox_01: {
    id: 'blackbox_01',
    name: 'Vanguard Black-Box #01',
    rarity: 'quest',
    value: 450,
    weight: 0.6,
    isQuest: true,
    description: 'Flight-grade encrypted recorder recovered from the Oakridge Vanguard scout unit.',
  },
  scrubber_relay: {
    id: 'scrubber_relay',
    name: 'Atmos Scrubber Relay',
    rarity: 'quest',
    value: 420,
    weight: 1.2,
    isQuest: true,
    description: 'High-voltage CO2 scrubber relay essential to keep Station 14 breathable.',
  },
  choir_cipher: {
    id: 'choir_cipher',
    name: 'Iron Choir Cipher Key',
    rarity: 'quest',
    value: 680,
    weight: 0.4,
    isQuest: true,
    description: 'Frequency-hopping key used by the Iron Choir to track TriPod migration corridors.',
  },
  dampener_unit: {
    id: 'dampener_unit',
    name: 'Counter-Phase Dampener',
    rarity: 'quest',
    value: 1400,
    weight: 2.0,
    isQuest: true,
    description: 'Dr. Vance’s prototype acoustic inversion bomb built to fracture TriPod shields.',
  },
};

export const CONTAINER_ARCHETYPE_META: Record<
  ContainerArchetype,
  { label: string; searchSec: number; noiseDb: number }
> = {
  medicine_cabinet: { label: 'Medicine Cabinet', searchSec: 0.9, noiseDb: 14 },
  pantry_rations: { label: 'Pantry Rations', searchSec: 1.0, noiseDb: 16 },
  vehicle_trunk: { label: 'Vehicle Trunk', searchSec: 1.3, noiseDb: 24 },
  workbench_toolbox: { label: 'Workbench Toolbox', searchSec: 1.2, noiseDb: 22 },
  civilian_duffel: { label: 'Civilian Duffel', searchSec: 1.0, noiseDb: 15 },
  police_locker: { label: 'Police Locker', searchSec: 1.4, noiseDb: 24 },
  drop_team_case: { label: 'Drop-Team Case', searchSec: 1.5, noiseDb: 22 },
};

export const FIELD_CRAFT_RECIPES: FieldCraftRecipeDef[] = [
  {
    id: 'craft_bandage',
    name: 'Hemostatic Wrap',
    subtitle: '+1 Hemostatic Wrap · Seals arterial bleed & restores +25 HP',
    category: 'med',
    ingredients: [{ itemId: 'antiseptic_cloth', qty: 2 }],
    grantConsumable: 'bandage',
  },
  {
    id: 'craft_ammo',
    name: 'Field Ammo Pack',
    subtitle: '+1 Surplus 5.56 Tin · Replenishes reserve weapon magazines in-raid',
    category: 'ammo',
    ingredients: [
      { itemId: 'gunpowder_tin', qty: 1 },
      { itemId: 'scrap_alloy', qty: 1 },
    ],
    grantItem: { itemId: 'ammo_tin', qty: 1 },
  },
  {
    id: 'craft_plate',
    name: 'Salvaged Armor Patch',
    subtitle: '+1 Ceramic Strike Plate · Restores +50% armor or straps Tier-1 protection',
    category: 'armor',
    ingredients: [
      { itemId: 'scrap_alloy', qty: 2 },
      { itemId: 'antiseptic_cloth', qty: 1 },
    ],
    grantItem: { itemId: 'armor_plate', qty: 1 },
  },
  {
    id: 'craft_flare',
    name: 'Acoustic Decoy Flare',
    subtitle: '+1 Decoy Flare · 900Hz pulse lures Harvesters & Stalkers away for 12s',
    category: 'tactical',
    ingredients: [
      { itemId: 'gunpowder_tin', qty: 1 },
      { itemId: 'chem_cell', qty: 1 },
    ],
    grantConsumable: 'decoy_flare',
  },
  {
    id: 'craft_emp',
    name: 'EMP Arc Charge',
    subtitle: '+1 EMP Charge · Overloads TriPod optics & stuns Stalkers within 16m',
    category: 'tactical',
    ingredients: [
      { itemId: 'copper_coil', qty: 1 },
      { itemId: 'chem_cell', qty: 1 },
    ],
    grantConsumable: 'emp_charge',
  },
];

export const BUNKER_UPGRADES: BunkerUpgradeDef[] = [
  {
    id: 'medbay',
    name: 'Sub-Level Med-Bay',
    maxLevel: 3,
    costs: [
      { scrip: 400, scrap: 2, cores: 0 },
      { scrip: 900, scrap: 4, cores: 1 },
      { scrip: 1600, scrap: 6, cores: 2 },
    ],
    effectSummary: [
      'Start every raid with +15 Max HP & 1 guaranteed Hemostatic Wrap.',
      'Start every raid with +30 Max HP & 25% slower bleed rate.',
      'Start every raid with +45 Max HP, 25% slower bleed & 1 guaranteed Trauma Auto-Injector.',
    ],
  },
  {
    id: 'armory',
    name: 'Ballistic Workbench',
    maxLevel: 3,
    costs: [
      { scrip: 450, scrap: 3, cores: 0 },
      { scrip: 950, scrap: 5, cores: 1 },
      { scrip: 1700, scrap: 7, cores: 2 },
    ],
    effectSummary: [
      '+15% starting reserve ammo & 10% faster reloads.',
      '+30% starting reserve ammo & 20% faster reloads.',
      '+45% reserve ammo, 25% faster reloads, 20% Quartermaster discount & +15% crit/weak-point damage.',
    ],
  },
  {
    id: 'lockbox',
    name: 'Titanium Safe Lockbox',
    maxLevel: 2,
    costs: [
      { scrip: 650, scrap: 3, cores: 1 },
      { scrip: 1500, scrap: 5, cores: 2 },
    ],
    effectSummary: [
      'Expands Safe Lockbox from 2 slots to 3 slots (never lost on KIA).',
      'Expands Safe Lockbox to 4 slots & +2 kg carry capacity (16 kg max).',
    ],
  },
  {
    id: 'decrypter',
    name: 'Acoustic Array',
    maxLevel: 2,
    costs: [
      { scrip: 500, scrap: 2, cores: 1 },
      { scrip: 1200, scrap: 4, cores: 2 },
    ],
    effectSummary: [
      '+35% Tactical Radar range (92m) & early TriPod War-Horn / Thermal Sweep alert.',
      '+70% Radar range (116m) & reveals Iron Choir and Stalker-Probe positions + stealth cones on Tactical Map.',
    ],
  },
];
