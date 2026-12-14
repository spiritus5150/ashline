import { BUNKER_UPGRADES, LOOT_ITEMS } from '../data/items';
import { ARMOR_TIERS, CONSUMABLES, WEAPONS } from '../data/weapons';
import { CHAPTER_ORDER } from '../data/chapters';
import {
  ChapterId,
  ConsumableId,
  GameSettings,
  ItemStack,
  RaidResult,
  SaveState,
  WeaponId,
} from '../types/game';

const STORAGE_KEY = 'ashline_save_v1';

export function createDefaultSave(): SaveState {
  return {
    version: 3,
    scrip: 240,
    unlockedChapters: ['prologue', 'ch1'],
    completedChapters: [],
    tutorialDone: false,
    unlockedWeapons: ['m9s', 'k47'],
    ownedArmorTiers: [0],
    stash: [
      { itemId: 'scrap_alloy', qty: 2 },
      { itemId: 'antiseptic_cloth', qty: 1 },
    ],
    loadout: {
      primary: 'k47',
      sidearm: 'm9s',
      armorTier: 0,
      consumables: {
        bandage: 1,
        med_injector: 0,
        decoy_flare: 1,
        emp_charge: 0,
      },
      lockbox: [null, null],
      backpack: [],
    },
    upgrades: {
      medbay: 0,
      armory: 0,
      lockbox: 0,
      decrypter: 0,
    },
    discoveredLogs: ['log_01'],
    stats: {
      raids: 0,
      extractions: 0,
      kia: 0,
      tripodsDestroyed: 0,
      rivalsEliminated: 0,
      lootExtractedValue: 0,
    },
    settings: {
      graphics: 'ultra',
      touchMode: 'auto',
      sensitivity: 1.0,
      musicVol: 0.72,
      sfxVol: 0.88,
      invertY: false,
      aimAssist: 'standard',
      adsMode: 'toggle',
    },
  };
}

class SaveManager {
  private state: SaveState;

  constructor() {
    this.state = this.load();
  }

  private normalizeOwnedArmorTiers(rawTiers: unknown, currentTier: number): number[] {
    const valid = new Set<number>([0]);
    if (Array.isArray(rawTiers)) {
      for (const t of rawTiers) {
        if (typeof t === 'number' && Number.isInteger(t) && t >= 0 && t < ARMOR_TIERS.length) {
          valid.add(t);
        }
      }
    }
    if (Number.isInteger(currentTier) && currentTier >= 0 && currentTier < ARMOR_TIERS.length) {
      valid.add(currentTier);
    }
    return Array.from(valid).sort((a, b) => a - b);
  }

  private load(): SaveState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultSave();
      const parsed = JSON.parse(raw) as Partial<SaveState>;
      const def = createDefaultSave();
      const rawArmorTier =
        typeof parsed.loadout?.armorTier === 'number' &&
        parsed.loadout.armorTier >= 0 &&
        parsed.loadout.armorTier < ARMOR_TIERS.length
          ? Math.floor(parsed.loadout.armorTier)
          : def.loadout.armorTier;

      const aimAssist =
        parsed.settings?.aimAssist === 'standard' ||
        parsed.settings?.aimAssist === 'subtle' ||
        parsed.settings?.aimAssist === 'off'
          ? parsed.settings.aimAssist
          : def.settings.aimAssist;

      const adsMode =
        parsed.settings?.adsMode === 'toggle' || parsed.settings?.adsMode === 'hold'
          ? parsed.settings.adsMode
          : def.settings.adsMode;

      const validChapterSet = new Set<ChapterId>(CHAPTER_ORDER);
      const cleanUnlockedChapters: ChapterId[] = Array.isArray(parsed.unlockedChapters)
        ? parsed.unlockedChapters.filter((c): c is ChapterId => validChapterSet.has(c))
        : def.unlockedChapters;
      if (!cleanUnlockedChapters.includes('prologue')) {
        cleanUnlockedChapters.unshift('prologue');
      }

      const cleanCompletedChapters: ChapterId[] = Array.isArray(parsed.completedChapters)
        ? parsed.completedChapters.filter((c): c is ChapterId => validChapterSet.has(c))
        : [];

      const cleanUnlockedWeapons: WeaponId[] = Array.isArray(parsed.unlockedWeapons)
        ? parsed.unlockedWeapons.filter((w): w is WeaponId => typeof w === 'string' && Boolean(WEAPONS[w as WeaponId]))
        : def.unlockedWeapons;
      if (!cleanUnlockedWeapons.includes('m9s')) {
        cleanUnlockedWeapons.unshift('m9s');
      }

      const cleanStash: ItemStack[] = Array.isArray(parsed.stash)
        ? parsed.stash
            .filter(
              (s): s is ItemStack =>
                Boolean(s) &&
                typeof s.itemId === 'string' &&
                Boolean(LOOT_ITEMS[s.itemId]) &&
                typeof s.qty === 'number' &&
                s.qty > 0
            )
            .map((s) => ({ itemId: s.itemId, qty: Math.floor(s.qty) }))
        : def.stash;

      const cleanDiscoveredLogs: string[] = Array.isArray(parsed.discoveredLogs)
        ? parsed.discoveredLogs.filter((l): l is string => typeof l === 'string' && l.length > 0)
        : def.discoveredLogs;

      const merged: SaveState = {
        ...def,
        ...parsed,
        version: 3,
        scrip:
          typeof parsed.scrip === 'number' && Number.isFinite(parsed.scrip) && parsed.scrip >= 0
            ? Math.floor(parsed.scrip)
            : def.scrip,
        unlockedChapters: cleanUnlockedChapters,
        completedChapters: cleanCompletedChapters,
        unlockedWeapons: cleanUnlockedWeapons,
        ownedArmorTiers: this.normalizeOwnedArmorTiers(parsed.ownedArmorTiers, rawArmorTier),
        stash: cleanStash,
        discoveredLogs: cleanDiscoveredLogs,
        loadout: {
          ...def.loadout,
          ...(parsed.loadout ?? {}),
          sidearm: 'm9s',
          armorTier: rawArmorTier,
          consumables: { ...def.loadout.consumables, ...(parsed.loadout?.consumables ?? {}) },
          lockbox: Array.isArray(parsed.loadout?.lockbox) ? parsed.loadout.lockbox.slice() : def.loadout.lockbox,
          backpack: Array.isArray(parsed.loadout?.backpack) ? parsed.loadout.backpack : [],
        },
        upgrades: { ...def.upgrades, ...(parsed.upgrades ?? {}) },
        stats: { ...def.stats, ...(parsed.stats ?? {}) },
        settings: {
          ...def.settings,
          ...(parsed.settings ?? {}),
          aimAssist,
          adsMode,
        },
      };
      this.ensureLockboxSize(merged);
      return merged;
    } catch {
      return createDefaultSave();
    }
  }

  private ensureLockboxSize(s: SaveState): void {
    const cap = 2 + (s.upgrades.lockbox ?? 0);
    if (!Array.isArray(s.loadout.lockbox)) {
      s.loadout.lockbox = [];
    }
    for (let i = 0; i < s.loadout.lockbox.length; i++) {
      const slot = s.loadout.lockbox[i];
      if (!slot || typeof slot.itemId !== 'string' || !LOOT_ITEMS[slot.itemId] || typeof slot.qty !== 'number' || slot.qty <= 0) {
        s.loadout.lockbox[i] = null;
      }
    }
    while (s.loadout.lockbox.length < cap) s.loadout.lockbox.push(null);
    if (s.loadout.lockbox.length > cap) s.loadout.lockbox.length = cap;
  }

  get(): SaveState {
    return this.state;
  }

  save(): void {
    this.ensureLockboxSize(this.state);
    this.state.ownedArmorTiers = this.normalizeOwnedArmorTiers(
      this.state.ownedArmorTiers,
      this.state.loadout.armorTier
    );
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }

  resetCampaign(): void {
    const prevSettings = { ...this.state.settings };
    this.state = createDefaultSave();
    this.state.settings = prevSettings;
    this.save();
  }

  getDiscountMultiplier(): number {
    return this.state.upgrades.armory >= 3 ? 0.8 : 1.0;
  }

  getLockboxCapacity(): number {
    return 2 + (this.state.upgrades.lockbox ?? 0);
  }

  getMaxBackpackWeight(): number {
    return 14 + (this.state.upgrades.lockbox >= 2 ? 2 : 0);
  }

  ownsArmorTier(tier: number): boolean {
    if (tier === 0) return true;
    return this.state.ownedArmorTiers.includes(tier);
  }

  getStashCount(itemId: string): number {
    return this.state.stash.find((x) => x.itemId === itemId)?.qty ?? 0;
  }

  addToStash(itemId: string, qty: number): void {
    if (qty <= 0 || !LOOT_ITEMS[itemId]) return;
    const existing = this.state.stash.find((x) => x.itemId === itemId);
    if (existing) {
      existing.qty += qty;
    } else {
      this.state.stash.push({ itemId, qty });
    }
    this.save();
  }

  removeFromStash(itemId: string, qty: number): boolean {
    const idx = this.state.stash.findIndex((x) => x.itemId === itemId);
    if (idx < 0 || this.state.stash[idx].qty < qty) return false;
    this.state.stash[idx].qty -= qty;
    if (this.state.stash[idx].qty <= 0) this.state.stash.splice(idx, 1);
    this.save();
    return true;
  }

  equipPrimary(w: WeaponId | null): void {
    if (w && !this.state.unlockedWeapons.includes(w)) return;
    this.state.loadout.primary = w;
    this.save();
  }

  buyOrEquipWeapon(w: WeaponId): { ok: boolean; msg: string } {
    const def = WEAPONS[w];
    if (this.state.unlockedWeapons.includes(w)) {
      if (def.slot === 'primary') this.state.loadout.primary = w;
      else this.state.loadout.sidearm = w;
      this.save();
      return { ok: true, msg: `Equipped ${def.name}` };
    }
    const cost = Math.round(def.cost * this.getDiscountMultiplier());

    if (def.craftRecipe) {
      const scrap = this.getStashCount('scrap_alloy');
      const cores = this.getStashCount('harmonic_core');
      if (scrap < def.craftRecipe.scrap || cores < def.craftRecipe.cores || this.state.scrip < cost) {
        return {
          ok: false,
          msg: `Requires ${cost} Scrip, ${def.craftRecipe.scrap} Scrap Alloys, ${def.craftRecipe.cores} Harmonic Cores`,
        };
      }
      this.removeFromStash('scrap_alloy', def.craftRecipe.scrap);
      this.removeFromStash('harmonic_core', def.craftRecipe.cores);
    } else if (this.state.scrip < cost) {
      return { ok: false, msg: `Insufficient Scrip (need ${cost})` };
    }

    this.state.scrip -= cost;
    this.state.unlockedWeapons.push(w);
    if (def.slot === 'primary') this.state.loadout.primary = w;
    this.save();
    return { ok: true, msg: `Fabricated & equipped ${def.name}` };
  }

  buyArmor(tier: number): { ok: boolean; msg: string } {
    const def = ARMOR_TIERS[tier];
    if (!def) return { ok: false, msg: 'Invalid armor' };
    // P0-12 fix: free re-equip for any owned tier; never deletes higher paid armor tiers
    if (this.ownsArmorTier(tier)) {
      this.state.loadout.armorTier = tier;
      this.save();
      return { ok: true, msg: `Equipped ${def.name}` };
    }
    const cost = Math.round(def.cost * this.getDiscountMultiplier());
    if (this.state.scrip < cost) return { ok: false, msg: `Need ${cost} Scrip` };
    this.state.scrip -= cost;
    if (!this.state.ownedArmorTiers.includes(tier)) {
      this.state.ownedArmorTiers.push(tier);
      this.state.ownedArmorTiers.sort((a, b) => a - b);
    }
    this.state.loadout.armorTier = tier;
    this.save();
    return { ok: true, msg: `Purchased & equipped ${def.name}` };
  }

  buyConsumable(id: ConsumableId): { ok: boolean; msg: string } {
    const def = CONSUMABLES[id];
    const cur = this.state.loadout.consumables[id] ?? 0;
    if (cur >= def.maxStack) return { ok: false, msg: `${def.name} stack full (${def.maxStack})` };
    const cost = Math.round(def.cost * this.getDiscountMultiplier());
    if (this.state.scrip < cost) return { ok: false, msg: `Need ${cost} Scrip` };
    this.state.scrip -= cost;
    this.state.loadout.consumables[id] = cur + 1;
    this.save();
    return { ok: true, msg: `Packed +1 ${def.name}` };
  }

  sellStashItem(itemId: string): number {
    const def = LOOT_ITEMS[itemId];
    if (!def || !this.removeFromStash(itemId, 1)) return 0;
    this.state.scrip += def.value;
    this.save();
    return def.value;
  }

  sellAllNonCraftLoot(): number {
    let gained = 0;
    const keep: ItemStack[] = [];
    for (const s of this.state.stash) {
      const def = LOOT_ITEMS[s.itemId];
      if (!def) continue;
      if (
        def.craftMaterial ||
        Boolean(def.usableInRaid) ||
        s.itemId === 'scrap_alloy' ||
        s.itemId === 'harmonic_core' ||
        s.itemId === 'conduit_keycard'
      ) {
        keep.push(s);
      } else {
        gained += def.value * s.qty;
      }
    }
    this.state.stash = keep;
    this.state.scrip += gained;
    this.save();
    return gained;
  }

  moveStashToLockbox(itemId: string): boolean {
    if (!LOOT_ITEMS[itemId]) return false;
    this.ensureLockboxSize(this.state);
    const slotIdx = this.state.loadout.lockbox.findIndex((x) => x === null);
    if (slotIdx < 0) return false;
    if (!this.removeFromStash(itemId, 1)) return false;
    this.state.loadout.lockbox[slotIdx] = { itemId, qty: 1 };
    this.save();
    return true;
  }

  moveLockboxToStash(slotIdx: number): boolean {
    const item = this.state.loadout.lockbox[slotIdx];
    if (!item) return false;
    this.state.loadout.lockbox[slotIdx] = null;
    this.addToStash(item.itemId, item.qty);
    return true;
  }

  upgradeBunker(id: 'medbay' | 'armory' | 'lockbox' | 'decrypter'): { ok: boolean; msg: string } {
    const def = BUNKER_UPGRADES.find((u) => u.id === id);
    if (!def) return { ok: false, msg: 'Unknown upgrade' };
    const lvl = this.state.upgrades[id];
    if (lvl >= def.maxLevel) return { ok: false, msg: 'Already at Max Level' };
    const cost = def.costs[lvl];
    const scrap = this.getStashCount('scrap_alloy');
    const cores = this.getStashCount('harmonic_core');
    if (this.state.scrip < cost.scrip || scrap < cost.scrap || cores < cost.cores) {
      return {
        ok: false,
        msg: `Need ${cost.scrip} Scrip, ${cost.scrap} Scrap, ${cost.cores} Cores`,
      };
    }
    this.state.scrip -= cost.scrip;
    if (cost.scrap > 0) this.removeFromStash('scrap_alloy', cost.scrap);
    if (cost.cores > 0) this.removeFromStash('harmonic_core', cost.cores);
    this.state.upgrades[id] = lvl + 1;
    this.ensureLockboxSize(this.state);
    this.save();
    return { ok: true, msg: `${def.name} upgraded to Lv.${lvl + 1}` };
  }

  applyRaidStartBonuses(): void {
    // Free medbay consumables if empty
    if (this.state.upgrades.medbay >= 1 && (this.state.loadout.consumables.bandage ?? 0) < 1) {
      this.state.loadout.consumables.bandage = 1;
    }
    if (this.state.upgrades.medbay >= 3 && (this.state.loadout.consumables.med_injector ?? 0) < 1) {
      this.state.loadout.consumables.med_injector = 1;
    }
    // Emergency Scav safeguard: player always keeps M9-S sidearm
    this.state.loadout.sidearm = 'm9s';
    this.ensureLockboxSize(this.state);
    this.save();
  }

  applyRaidResult(
    result: RaidResult,
    remainingConsumables: Record<ConsumableId, number>,
    finalLockbox: (ItemStack | null)[]
  ): void {
    this.state.stats.raids += 1;
    this.state.stats.tripodsDestroyed += result.kills.harvesters + result.kills.stalkers;
    this.state.stats.rivalsEliminated += result.kills.ashRunners + result.kills.ironChoir;

    for (const lid of result.logsFound) {
      if (!this.state.discoveredLogs.includes(lid)) {
        this.state.discoveredLogs.push(lid);
      }
    }

    // Items inside Titanium Lockbox ALWAYS survive even on KIA and transfer cleanly to stash
    for (let i = 0; i < finalLockbox.length; i++) {
      const stack = finalLockbox[i];
      if (stack && stack.qty > 0 && LOOT_ITEMS[stack.itemId]) {
        this.addToStash(stack.itemId, stack.qty);
      }
      finalLockbox[i] = null;
    }
    this.state.loadout.lockbox = new Array(this.getLockboxCapacity()).fill(null);

    if (result.extracted) {
      this.state.stats.extractions += 1;
      this.state.scrip += result.scripEarned;
      this.state.stats.lootExtractedValue += result.scripEarned;

      for (const stack of result.extractedItems) {
        this.addToStash(stack.itemId, stack.qty);
      }
      this.state.loadout.consumables = { ...remainingConsumables };

      // P0-14 fix: ONLY mark chapter complete & advance story unlock when objectives are completed!
      // Early exfil keeps backpack haul, lockbox, consumables & scrip without unlocking next sector.
      const completedObjectives = result.objectiveComplete && !result.earlyExfil;
      if (completedObjectives) {
        if (result.chapterId === 'prologue') {
          this.state.tutorialDone = true;
        }
        if (!this.state.completedChapters.includes(result.chapterId)) {
          this.state.completedChapters.push(result.chapterId);
        }
        const idx = CHAPTER_ORDER.indexOf(result.chapterId);
        if (idx >= 0 && idx + 1 < CHAPTER_ORDER.length) {
          const nextId: ChapterId = CHAPTER_ORDER[idx + 1];
          if (!this.state.unlockedChapters.includes(nextId)) {
            this.state.unlockedChapters.push(nextId);
          }
        }
      }
    } else {
      // KIA: lose backpack & field consumables; on non-prologue raids unequip primary & armor rig.
      // Grant Station 14 solidarity ration (+120 SC + emergency bandage & flare) so player never softlocks.
      this.state.stats.kia += 1;
      const isPrologue = result.chapterId === 'prologue';
      if (!isPrologue) {
        this.state.loadout.primary = null;
        this.state.loadout.armorTier = 0;
      }
      this.state.loadout.consumables = {
        bandage: 1,
        med_injector: 0,
        decoy_flare: 1,
        emp_charge: 0,
      };
      const solidarityRation = 120;
      this.state.scrip += solidarityRation;
      // P2-5 fix: populate accurate KIA metadata so RaidSummaryModal header & footer stay aligned
      result.solidarityRation = solidarityRation;
      result.kitLost = !isPrologue;
      result.scripEarned = solidarityRation;
    }

    this.state.loadout.backpack = [];
    this.save();
  }

  updateSettings(partial: Partial<GameSettings>): void {
    this.state.settings = { ...this.state.settings, ...partial };
    this.save();
  }
}

export const saveManager = new SaveManager();
