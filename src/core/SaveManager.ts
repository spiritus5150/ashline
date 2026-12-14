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
    version: 1,
    scrip: 600,
    unlockedChapters: ['prologue', 'ch1'],
    completedChapters: [],
    tutorialDone: false,
    unlockedWeapons: ['m9s', 'k47'],
    stash: [
      { itemId: 'scrap_alloy', qty: 3 },
      { itemId: 'suture_kit', qty: 1 },
    ],
    loadout: {
      primary: 'k47',
      sidearm: 'm9s',
      armorTier: 1,
      consumables: {
        bandage: 2,
        med_injector: 1,
        decoy_flare: 2,
        emp_charge: 1,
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
    },
  };
}

class SaveManager {
  private state: SaveState;

  constructor() {
    this.state = this.load();
  }

  private load(): SaveState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultSave();
      const parsed = JSON.parse(raw) as Partial<SaveState>;
      const def = createDefaultSave();
      const merged: SaveState = {
        ...def,
        ...parsed,
        loadout: {
          ...def.loadout,
          ...(parsed.loadout ?? {}),
          consumables: { ...def.loadout.consumables, ...(parsed.loadout?.consumables ?? {}) },
          lockbox: parsed.loadout?.lockbox ?? def.loadout.lockbox,
          backpack: parsed.loadout?.backpack ?? [],
        },
        upgrades: { ...def.upgrades, ...(parsed.upgrades ?? {}) },
        stats: { ...def.stats, ...(parsed.stats ?? {}) },
        settings: { ...def.settings, ...(parsed.settings ?? {}) },
      };
      this.ensureLockboxSize(merged);
      return merged;
    } catch {
      return createDefaultSave();
    }
  }

  private ensureLockboxSize(s: SaveState): void {
    const cap = 2 + (s.upgrades.lockbox ?? 0);
    while (s.loadout.lockbox.length < cap) s.loadout.lockbox.push(null);
    if (s.loadout.lockbox.length > cap) s.loadout.lockbox.length = cap;
  }

  get(): SaveState {
    return this.state;
  }

  save(): void {
    this.ensureLockboxSize(this.state);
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

  getLockboxCapacity(): number {
    return 2 + (this.state.upgrades.lockbox ?? 0);
  }

  getMaxBackpackWeight(): number {
    return 14 + (this.state.upgrades.lockbox >= 2 ? 2 : 0);
  }

  getStashCount(itemId: string): number {
    return this.state.stash.find((x) => x.itemId === itemId)?.qty ?? 0;
  }

  addToStash(itemId: string, qty: number): void {
    if (qty <= 0) return;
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
    const discount = this.state.upgrades.armory >= 3 ? 0.8 : 1.0;
    const cost = Math.round(def.cost * discount);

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
    if (this.state.loadout.armorTier >= tier) {
      this.state.loadout.armorTier = tier;
      this.save();
      return { ok: true, msg: `Equipped ${def.name}` };
    }
    const discount = this.state.upgrades.armory >= 3 ? 0.8 : 1.0;
    const cost = Math.round(def.cost * discount);
    if (this.state.scrip < cost) return { ok: false, msg: `Need ${cost} Scrip` };
    this.state.scrip -= cost;
    this.state.loadout.armorTier = tier;
    this.save();
    return { ok: true, msg: `Equipped ${def.name}` };
  }

  buyConsumable(id: ConsumableId): { ok: boolean; msg: string } {
    const def = CONSUMABLES[id];
    const cur = this.state.loadout.consumables[id] ?? 0;
    if (cur >= def.maxStack) return { ok: false, msg: `${def.name} stack full (${def.maxStack})` };
    const discount = this.state.upgrades.armory >= 3 ? 0.8 : 1.0;
    const cost = Math.round(def.cost * discount);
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
      if (s.itemId === 'scrap_alloy' || s.itemId === 'harmonic_core') {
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
    this.save();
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
    // Emergency Scav safeguard: player always keeps M9-S sidearm + 1 bandage minimum
    this.state.loadout.sidearm = 'm9s';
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

    // Items inside Titanium Lockbox ALWAYS survive even on KIA!
    for (let i = 0; i < finalLockbox.length; i++) {
      const stack = finalLockbox[i];
      if (stack) {
        this.addToStash(stack.itemId, stack.qty);
        finalLockbox[i] = null;
      }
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

      if (result.chapterId === 'prologue') {
        this.state.tutorialDone = true;
      }
      if (!this.state.completedChapters.includes(result.chapterId)) {
        this.state.completedChapters.push(result.chapterId);
      }
      // Unlock next chapter
      const idx = CHAPTER_ORDER.indexOf(result.chapterId);
      if (idx >= 0 && idx + 1 < CHAPTER_ORDER.length) {
        const nextId: ChapterId = CHAPTER_ORDER[idx + 1];
        if (!this.state.unlockedChapters.includes(nextId)) {
          this.state.unlockedChapters.push(nextId);
        }
      }
    } else {
      // KIA: lose backpack, equipped primary, armor, and field consumables;
      // Grant Emergency Scav Kit (M9-S + 1 bandage + 1 flare + 150 Scrip relief) so player can never softlock!
      this.state.stats.kia += 1;
      if (result.chapterId !== 'prologue') {
        this.state.loadout.primary = null;
        this.state.loadout.armorTier = 0;
      }
      this.state.loadout.consumables = {
        bandage: 1,
        med_injector: 0,
        decoy_flare: 1,
        emp_charge: 0,
      };
      this.state.scrip += 120; // Underground solidarity ration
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
