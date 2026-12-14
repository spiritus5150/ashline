import { audioManager } from '../audio/AudioManager';
import { saveManager } from '../core/SaveManager';
import { CHAPTER_ORDER, CHAPTERS } from '../data/chapters';
import { BUNKER_UPGRADES, LOOT_ITEMS } from '../data/items';
import { STORY_LOGS } from '../data/storyLogs';
import { ARMOR_TIERS, CONSUMABLES, WEAPONS } from '../data/weapons';
import { ChapterId, ConsumableId, WeaponId } from '../types/game';

type HubTab = 'deploy' | 'loadout' | 'quartermaster' | 'archive';

export class ShelterHubUI {
  readonly el: HTMLDivElement;
  private activeTab: HubTab = 'deploy';
  private selectedChapter: ChapterId = 'prologue';
  private blackoutMode = false;
  private toastMsg = '';
  private onLaunch: (chapterId: ChapterId, blackoutMode: boolean) => void;
  private onBackToTitle: () => void;

  constructor(onLaunch: (ch: ChapterId, blackout: boolean) => void, onBackToTitle: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'hub-shell hidden';
    this.onLaunch = onLaunch;
    this.onBackToTitle = onBackToTitle;
  }

  show(): void {
    this.el.classList.remove('hidden');
    audioManager.setMusicMood('shelter');
    audioManager.setRainActive(false);
    const s = saveManager.get();
    // Default select highest unlocked non-completed chapter
    const nextUnfinished = CHAPTER_ORDER.find((id) => s.unlockedChapters.includes(id) && !s.completedChapters.includes(id));
    if (nextUnfinished) this.selectedChapter = nextUnfinished;
    this.render();
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  private setToast(msg: string): void {
    this.toastMsg = msg;
    this.render();
  }

  render(): void {
    const save = saveManager.get();
    const scrapCount = saveManager.getStashCount('scrap_alloy');
    const coreCount = saveManager.getStashCount('harmonic_core');

    this.el.innerHTML = `
      <div class="hub-bg" style="background-image:url('./assets/art/chapter_bunker.jpg')"></div>
      <div class="hub-topbar">
        <div class="hub-brand">
          <h2>STATION 14</h2>
          <div class="hub-tabs">
            <button class="hub-tab ${this.activeTab === 'deploy' ? 'active' : ''}" data-tab="deploy">DEPLOY</button>
            <button class="hub-tab ${this.activeTab === 'loadout' ? 'active' : ''}" data-tab="loadout">LOADOUT & SAFE</button>
            <button class="hub-tab ${this.activeTab === 'quartermaster' ? 'active' : ''}" data-tab="quartermaster">QUARTERMASTER</button>
            <button class="hub-tab ${this.activeTab === 'archive' ? 'active' : ''}" data-tab="archive">SIGNAL LOGS (${save.discoveredLogs.length}/${STORY_LOGS.length})</button>
          </div>
        </div>
        <div class="hub-resources">
          <span>${save.scrip} SCRIP</span>
          <span style="color:#b7c0c9;">${scrapCount} SCRAP</span>
          <span style="color:var(--cyan);">${coreCount} CORES</span>
          <button class="hud-pill-btn" id="btn-hub-title">MENU</button>
        </div>
      </div>
      ${this.toastMsg ? `<div class="mono" style="position:relative;z-index:3;font-size:11px;color:#f0a44b;padding:4px 0;">▸ ${this.toastMsg}</div>` : ''}
      <div class="hub-body" id="hub-body-scroll">
        ${this.renderTabBody()}
      </div>
    `;

    this.bindEvents();
  }

  private renderTabBody(): string {
    const save = saveManager.get();
    if (this.activeTab === 'deploy') {
      const sel = CHAPTERS[this.selectedChapter];
      const primName = save.loadout.primary ? WEAPONS[save.loadout.primary].name : 'NONE (Sidearm Only)';
      const armorName = ARMOR_TIERS[save.loadout.armorTier]?.name ?? 'None';
      const canBlackout = save.completedChapters.includes('ch1') || save.completedChapters.includes('ch2');

      const cards = CHAPTER_ORDER.map((cid) => {
        const ch = CHAPTERS[cid];
        const unlocked = save.unlockedChapters.includes(cid);
        const done = save.completedChapters.includes(cid);
        return `
          <div class="chapter-card ${cid === this.selectedChapter ? 'selected' : ''} ${unlocked ? '' : 'locked'}" data-ch="${cid}">
            <div class="chapter-thumb" style="background-image:url('${ch.artPath}')"></div>
            <div class="chapter-info">
              <div class="mono" style="font-size:9px; color:${done ? 'var(--emerald)' : '#f0a44b'};">
                ${ch.numberLabel} ${done ? '✓ CLEARED' : unlocked ? '' : '🔒 LOCKED'}
              </div>
              <div style="font-family:var(--font-display); font-size:15px; letter-spacing:0.06em;">${ch.title}</div>
              <div class="mono" style="font-size:10px; color:var(--text-muted);">
                ${ch.harvesters} Harv · ${ch.stalkers} Stalk · +${ch.rewardScrip} SC
              </div>
            </div>
          </div>
        `;
      }).join('');

      return `
        <div class="hub-grid" style="margin-bottom:10px;">${cards}</div>
        <div class="panel-box" style="flex-direction:row; flex-wrap:wrap; justify-content:space-between; align-items:center;">
          <div>
            <div class="panel-title">${sel.title} — ${sel.subtitle}</div>
            <div class="mono" style="font-size:11px; color:#c8d0d8; margin-top:3px;">
              LOADOUT: ${primName} + ${WEAPONS[save.loadout.sidearm].name} | ${armorName} | WRAPS:${save.loadout.consumables.bandage} MED:${save.loadout.consumables.med_injector} FLARE:${save.loadout.consumables.decoy_flare} EMP:${save.loadout.consumables.emp_charge}
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            ${
              canBlackout && !sel.isTutorial
                ? `<label class="mono" style="font-size:11px; display:flex; align-items:center; gap:5px; cursor:pointer; color:${this.blackoutMode ? '#ff7c6e' : '#9aa7b3'};">
                    <input type="checkbox" id="chk-blackout" ${this.blackoutMode ? 'checked' : ''}/>
                    BLACKOUT (+80% VALUE)
                  </label>`
                : ''
            }
            <button class="btn-tactical primary" id="btn-deploy-sector">DEPLOY TO SURFACE</button>
          </div>
        </div>
      `;
    }

    if (this.activeTab === 'loadout') {
      const lockboxSlots = save.loadout.lockbox
        .map((st, idx) => {
          if (!st) {
            return `<div class="item-row"><span class="meta">SLOT ${idx + 1}: EMPTY SAFE SLOT</span></div>`;
          }
          const def = LOOT_ITEMS[st.itemId];
          return `
            <div class="item-row">
              <span>${def?.name ?? st.itemId}</span>
              <button class="hud-pill-btn" data-lock-out="${idx}">TO STASH</button>
            </div>
          `;
        })
        .join('');

      const stashRows =
        save.stash.length === 0
          ? `<div class="mono" style="font-size:11px; color:var(--text-muted);">Bunker stash empty. Raid surface containers to haul salvage.</div>`
          : save.stash
              .map((s) => {
                const def = LOOT_ITEMS[s.itemId];
                return `
                  <div class="item-row">
                    <div>
                      <span class="rarity-${def?.rarity ?? 'common'}">${def?.name ?? s.itemId}</span> ×${s.qty}
                      <div class="meta">${def?.value ?? 0} SC each · ${def?.weight ?? 0.5} kg</div>
                    </div>
                    <div style="display:flex; gap:5px;">
                      <button class="hud-pill-btn" data-to-lock="${s.itemId}">SAFE</button>
                      <button class="hud-pill-btn" data-sell="${s.itemId}">SELL +${def?.value ?? 0}</button>
                    </div>
                  </div>
                `;
              })
              .join('');

      const weaponRows = (Object.keys(WEAPONS) as WeaponId[])
        .filter((w) => WEAPONS[w].slot === 'primary' && save.unlockedWeapons.includes(w))
        .map((wid) => {
          const w = WEAPONS[wid];
          const eq = save.loadout.primary === wid;
          return `
            <div class="item-row">
              <div>
                <strong>${w.name}</strong>
                <div class="meta">DMG ${w.damage}${w.pellets > 1 ? '×' + w.pellets : ''} · AP ${Math.round(w.armorPen * 100)}% · NOISE ${w.noiseRadius}m</div>
              </div>
              <button class="hud-pill-btn" data-eq-prim="${wid}" ${eq ? 'disabled' : ''}>${eq ? 'EQUIPPED' : 'EQUIP'}</button>
            </div>
          `;
        })
        .join('');

      return `
        <div class="hub-split">
          <div class="panel-box">
            <div class="panel-head">
              <span class="panel-title">EQUIPPED PRIMARY & TITANIUM LOCKBOX</span>
            </div>
            ${weaponRows || '<div class="meta">No primary unlocked</div>'}
            <div class="item-row">
              <div><strong>${WEAPONS.m9s.name}</strong><div class="meta">Permanent Suppressed Backup · 18m Noise</div></div>
              <span class="mono" style="font-size:10px; color:var(--emerald);">SIDEARM LOCKED</span>
            </div>
            <div class="panel-title" style="margin-top:6px; color:var(--cyan);">TITANIUM SAFE LOCKBOX (${saveManager.getLockboxCapacity()} SLOTS — NEVER LOST ON KIA)</div>
            ${lockboxSlots}
          </div>
          <div class="panel-box">
            <div class="panel-head">
              <span class="panel-title">BUNKER SALVAGE STASH</span>
              <button class="hud-pill-btn" id="btn-sell-all">SELL TRADE GOODS</button>
            </div>
            ${stashRows}
          </div>
        </div>
      `;
    }

    if (this.activeTab === 'quartermaster') {
      const discount = save.upgrades.armory >= 3 ? 0.8 : 1.0;
      const wepShop = (Object.keys(WEAPONS) as WeaponId[])
        .filter((w) => WEAPONS[w].slot === 'primary')
        .map((wid) => {
          const w = WEAPONS[wid];
          const owned = save.unlockedWeapons.includes(wid);
          const cost = Math.round(w.cost * discount);
          const recipeTxt = w.craftRecipe ? ` + ${w.craftRecipe.scrap} Scrap + ${w.craftRecipe.cores} Cores` : '';
          return `
            <div class="item-row">
              <div>
                <strong>${w.name}</strong>
                <div class="meta">${w.subtitle} · ${owned ? 'Unlocked' : `${cost} SC${recipeTxt}`}</div>
              </div>
              <button class="hud-pill-btn" data-buy-wep="${wid}">${owned ? (save.loadout.primary === wid ? 'EQUIPPED' : 'EQUIP') : 'BUY / CRAFT'}</button>
            </div>
          `;
        })
        .join('');

      const armorShop = ARMOR_TIERS.slice(1)
        .map((a) => {
          const eq = save.loadout.armorTier === a.tier;
          const cost = Math.round(a.cost * discount);
          return `
            <div class="item-row">
              <div><strong>${a.name}</strong><div class="meta">${a.maxArmor} Armor · ${Math.round(a.reduction * 100)}% Mitig. · ${cost} SC</div></div>
              <button class="hud-pill-btn" data-buy-arm="${a.tier}" ${eq ? 'disabled' : ''}>${eq ? 'WORN' : `EQUIP ${cost} SC`}</button>
            </div>
          `;
        })
        .join('');

      const consShop = (Object.keys(CONSUMABLES) as ConsumableId[])
        .map((cid) => {
          const c = CONSUMABLES[cid];
          const cur = save.loadout.consumables[cid] ?? 0;
          const cost = Math.round(c.cost * discount);
          return `
            <div class="item-row">
              <div><strong>${c.name}</strong> (${cur}/${c.maxStack})<div class="meta">${c.description}</div></div>
              <button class="hud-pill-btn" data-buy-cons="${cid}" ${cur >= c.maxStack ? 'disabled' : ''}>+${cost} SC</button>
            </div>
          `;
        })
        .join('');

      const upgRows = BUNKER_UPGRADES.map((u) => {
        const lvl = save.upgrades[u.id];
        const maxed = lvl >= u.maxLevel;
        const c = maxed ? null : u.costs[lvl];
        return `
          <div class="item-row">
            <div>
              <strong>${u.name}</strong> (Lv.${lvl}/${u.maxLevel})
              <div class="meta">${maxed ? u.effectSummary[lvl - 1] : `Next: ${u.effectSummary[lvl]} (${c!.scrip} SC · ${c!.scrap} Scrap · ${c!.cores} Cores)`}</div>
            </div>
            <button class="hud-pill-btn" data-upg="${u.id}" ${maxed ? 'disabled' : ''}>${maxed ? 'MAX' : 'UPGRADE'}</button>
          </div>
        `;
      }).join('');

      return `
        <div class="hub-split">
          <div class="panel-box">
            <div class="panel-title">WEAPONS & BALLISTIC ARMOR</div>
            ${wepShop}
            ${armorShop}
          </div>
          <div class="panel-box">
            <div class="panel-title">FIELD MEDS, GADGETS & BUNKER UPGRADES</div>
            ${consShop}
            <div class="panel-title" style="margin-top:6px;">STATION 14 INFRASTRUCTURE</div>
            ${upgRows}
          </div>
        </div>
      `;
    }

    // Archive Tab
    const logsHtml = STORY_LOGS.map((l) => {
      const unlocked = save.discoveredLogs.includes(l.id);
      return `
        <div class="panel-box" style="opacity:${unlocked ? 1 : 0.48};">
          <div class="panel-head">
            <span class="panel-title">${unlocked ? `${l.code} — ${l.title}` : `${l.code} — ENCRYPTED`}</span>
            <span class="meta mono">${l.chapterHint}</span>
          </div>
          <div style="font-size:12px; line-height:1.45; color:#d2dae2;">
            ${unlocked ? l.body : 'Recover the corresponding Black-Box or vault cache on the surface to decrypt this transmission.'}
          </div>
          ${unlocked ? `<div class="mono" style="font-size:10px; color:var(--text-muted);">SOURCE: ${l.author}</div>` : ''}
        </div>
      `;
    }).join('');
    return `<div class="hub-grid">${logsHtml}</div>`;
  }

  private bindEvents(): void {
    this.el.querySelectorAll('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        this.activeTab = b.getAttribute('data-tab') as HubTab;
        this.toastMsg = '';
        this.render();
      })
    );

    this.el.querySelector('#btn-hub-title')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.onBackToTitle();
    });

    this.el.querySelectorAll('[data-ch]').forEach((card) =>
      card.addEventListener('click', () => {
        const cid = card.getAttribute('data-ch') as ChapterId;
        if (!saveManager.get().unlockedChapters.includes(cid)) return;
        audioManager.playSfx('ui_click');
        this.selectedChapter = cid;
        this.render();
      })
    );

    this.el.querySelector('#chk-blackout')?.addEventListener('change', (e) => {
      this.blackoutMode = (e.target as HTMLInputElement).checked;
      this.render();
    });

    this.el.querySelector('#btn-deploy-sector')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.onLaunch(this.selectedChapter, this.blackoutMode);
    });

    this.el.querySelectorAll('[data-eq-prim]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        saveManager.equipPrimary(b.getAttribute('data-eq-prim') as WeaponId);
        this.setToast('Primary rifle equipped.');
      })
    );

    this.el.querySelectorAll('[data-to-lock]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        const ok = saveManager.moveStashToLockbox(b.getAttribute('data-to-lock')!);
        this.setToast(ok ? 'Item secured in Titanium Lockbox.' : 'Titanium Lockbox is full!');
      })
    );

    this.el.querySelectorAll('[data-lock-out]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        saveManager.moveLockboxToStash(Number(b.getAttribute('data-lock-out')));
        this.setToast('Returned item to bunker stash.');
      })
    );

    this.el.querySelectorAll('[data-sell]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        const g = saveManager.sellStashItem(b.getAttribute('data-sell')!);
        this.setToast(`Sold item for +${g} Scrip.`);
      })
    );

    this.el.querySelector('#btn-sell-all')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      const g = saveManager.sellAllNonCraftLoot();
      this.setToast(g > 0 ? `Liquidated trade goods for +${g} Scrip.` : 'No non-crafting trade goods to sell.');
    });

    this.el.querySelectorAll('[data-buy-wep]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        const res = saveManager.buyOrEquipWeapon(b.getAttribute('data-buy-wep') as WeaponId);
        this.setToast(res.msg);
      })
    );

    this.el.querySelectorAll('[data-buy-arm]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        const res = saveManager.buyArmor(Number(b.getAttribute('data-buy-arm')));
        this.setToast(res.msg);
      })
    );

    this.el.querySelectorAll('[data-buy-cons]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        const res = saveManager.buyConsumable(b.getAttribute('data-buy-cons') as ConsumableId);
        this.setToast(res.msg);
      })
    );

    this.el.querySelectorAll('[data-upg]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        const res = saveManager.upgradeBunker(b.getAttribute('data-upg') as 'medbay' | 'armory' | 'lockbox' | 'decrypter');
        this.setToast(res.msg);
      })
    );
  }
}
