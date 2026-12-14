import { audioManager } from '../audio/AudioManager';
import { saveManager } from '../core/SaveManager';
import { CHAPTER_ORDER, CHAPTERS } from '../data/chapters';
import { BUNKER_UPGRADES, LOOT_ITEMS } from '../data/items';
import { STORY_LOGS } from '../data/storyLogs';
import { ARMOR_TIERS, CONSUMABLES, WEAPONS } from '../data/weapons';
import { ChapterId, ConsumableId, WeaponId } from '../types/game';
import { ConfirmRequest } from './TitleScreen';

type HubTab = 'deploy' | 'loadout' | 'quartermaster' | 'archive';

export interface ShelterHubCallbacks {
  onLaunch: (chapterId: ChapterId, blackoutMode: boolean) => void;
  onBackToTitle: () => void;
  onOpenSettings: () => void;
  onRequestConfirm: (req: ConfirmRequest) => void;
}

const POI_SHORT: Record<string, string> = {
  med: 'MED',
  armory: 'ARMORY',
  salvage: 'SALVAGE',
  alien: 'ALIEN',
  objective: 'OBJ',
  extract: 'EXFIL',
};

const CHAPTER_ARC_LABELS: Record<ChapterId, string> = {
  prologue: 'PROLOGUE: OUTSKIRTS',
  ch1: 'CH. I: PERIMETER',
  ch2: 'CH. II: INDUSTRIAL RING',
  ch3: 'CH. III: DOWNTOWN',
  ch4: 'CH. IV: GROUND ZERO',
};

export class ShelterHubUI {
  readonly el: HTMLDivElement;
  private activeTab: HubTab = 'deploy';
  private selectedChapter: ChapterId = 'prologue';
  private blackoutMode = false;
  private toastMsg = '';
  private callbacks: ShelterHubCallbacks;

  constructor(callbacks: ShelterHubCallbacks) {
    this.el = document.createElement('div');
    this.el.id = 'shelter-hub';
    this.el.className = 'hub-shell hidden';
    this.callbacks = callbacks;
  }

  show(): void {
    this.el.classList.remove('hidden');
    audioManager.setMusicMood('shelter');
    audioManager.setRainActive(false);
    const s = saveManager.get();
    const nextUnfinished = CHAPTER_ORDER.find(
      (id) => s.unlockedChapters.includes(id) && !s.completedChapters.includes(id)
    );
    if (nextUnfinished) {
      this.selectedChapter = nextUnfinished;
    } else if (!s.unlockedChapters.includes(this.selectedChapter)) {
      this.selectedChapter = 'prologue';
    }
    if (CHAPTERS[this.selectedChapter].isTutorial) {
      this.blackoutMode = false;
    }
    this.toastMsg = '';
    this.render(false);
  }

  hide(): void {
    this.el.classList.add('hidden');
  }

  private setToast(msg: string): void {
    this.toastMsg = msg;
    this.render(true);
  }

  render(preserveScroll = false): void {
    const prevScrollTop = preserveScroll
      ? this.el.querySelector('#hub-body-scroll')?.scrollTop ?? 0
      : 0;

    const save = saveManager.get();
    const scrapCount = saveManager.getStashCount('scrap_alloy');
    const coreCount = saveManager.getStashCount('harmonic_core');

    // Guard P0-13: Prologue NEVER permits Blackout Mode
    if (CHAPTERS[this.selectedChapter].isTutorial) {
      this.blackoutMode = false;
    }

    this.el.innerHTML = `
      <div class="hub-bg" style="background-image:url('./assets/art/chapter_bunker.jpg')"></div>
      <div class="hub-topbar">
        <div class="hub-brand">
          <h2>STATION 14</h2>
          <div class="hub-tabs">
            <button class="hub-tab ${this.activeTab === 'deploy' ? 'active' : ''}" data-tab="deploy" type="button">DEPLOY</button>
            <button class="hub-tab ${this.activeTab === 'loadout' ? 'active' : ''}" data-tab="loadout" type="button">LOADOUT & SAFE</button>
            <button class="hub-tab ${this.activeTab === 'quartermaster' ? 'active' : ''}" data-tab="quartermaster" type="button">QUARTERMASTER</button>
            <button class="hub-tab ${this.activeTab === 'archive' ? 'active' : ''}" data-tab="archive" type="button">SIGNAL LOGS (${save.discoveredLogs.length}/${STORY_LOGS.length})</button>
          </div>
        </div>
        <div class="hub-resources">
          <span>${save.scrip} SC</span>
          <span style="color:#b7c0c9;">${scrapCount} SCRAP</span>
          <span style="color:var(--cyan);">${coreCount} CORES</span>
          <button class="hud-pill-btn" id="btn-hub-settings" type="button">SETTINGS</button>
          <button class="hud-pill-btn" id="btn-hub-title" type="button">MENU</button>
        </div>
      </div>
      ${this.toastMsg ? `<div class="hub-toast-bar">▸ ${this.toastMsg}</div>` : ''}
      <div class="hub-body" id="hub-body-scroll">
        ${this.renderTabBody()}
      </div>
    `;

    this.bindEvents();

    if (preserveScroll) {
      const scrollEl = this.el.querySelector('#hub-body-scroll');
      if (scrollEl) scrollEl.scrollTop = prevScrollTop;
    }
  }

  private renderTabBody(): string {
    const save = saveManager.get();

    if (this.activeTab === 'deploy') {
      const sel = CHAPTERS[this.selectedChapter];
      const primName = save.loadout.primary ? WEAPONS[save.loadout.primary].name : 'NONE (Sidearm Only)';
      const armorDef = ARMOR_TIERS[save.loadout.armorTier] ?? ARMOR_TIERS[0];
      const isParka = save.loadout.armorTier === 0 || armorDef.maxArmor <= 0;
      const armorDeployTxt = isParka
        ? '<span style="color:var(--amber-bright);">PARKA (0 ARMOR) — SCAVENGE OR BUY RIG</span>'
        : `${armorDef.name} (${armorDef.maxArmor} ARM)`;
      const canBlackout = save.completedChapters.includes('ch1') || save.completedChapters.includes('ch2');
      const lockboxUsed = save.loadout.lockbox.filter(Boolean).length;
      const lockboxCap = saveManager.getLockboxCapacity();
      const stashCount = save.stash.reduce((acc, s) => acc + s.qty, 0);

      const cards = CHAPTER_ORDER.map((cid) => {
        const ch = CHAPTERS[cid];
        const unlocked = save.unlockedChapters.includes(cid);
        const done = save.completedChapters.includes(cid);
        const districts = ch.neighborhoodCount ?? ch.pois.length;
        const enterableShort = ch.enterableCount ? ` · ${ch.enterableCount} BLDGS` : '';
        const arcLabel = CHAPTER_ARC_LABELS[cid] ?? ch.numberLabel;
        const tags: string[] = [];
        if (ch.hasThermalSweep) tags.push('SWEEP');
        if (ch.hasSupplyDrop) tags.push('DROP');
        if (ch.bossName) tags.push('APEX');
        return `
          <div class="chapter-card ${cid === this.selectedChapter ? 'selected' : ''} ${unlocked ? '' : 'locked'}" data-ch="${cid}">
            <div class="chapter-thumb" style="background-image:url('${ch.artPath}')"></div>
            <div class="chapter-info">
              <div class="mono" style="font-size:8.8px; font-weight:700; color:${done ? 'var(--emerald)' : 'var(--amber-bright)'}; letter-spacing:0.04em;">
                ${arcLabel} ${done ? '✓' : unlocked ? '' : '🔒'}
              </div>
              <div style="font-family:var(--font-display); font-size:13.5px; letter-spacing:0.05em; line-height:1.15;">${ch.title}</div>
              <div class="mono" style="font-size:8.8px; color:var(--cyan); opacity:0.92; white-space:nowrap;">
                ${ch.mapSize}×${ch.mapSize}m · ${districts} DIST${enterableShort}
              </div>
              <div class="mono" style="font-size:9.5px; color:var(--text-muted);">
                ${ch.harvesters}H · ${ch.stalkers}S · +${ch.rewardScrip} SC
              </div>
              ${
                tags.length > 0
                  ? `<div style="display:flex; gap:3px; flex-wrap:wrap; margin-top:1px;">${tags
                      .map((t) => `<span class="badge-chip ${t === 'DROP' ? 'event' : 'hazard'}" style="padding:0 4px; font-size:8px;">${t}</span>`)
                      .join('')}</div>`
                  : ''
              }
            </div>
          </div>
        `;
      }).join('');

      const selDistricts = sel.neighborhoodCount ?? sel.pois.length;
      const selEnterable = sel.enterableCount ? ` · ${sel.enterableCount} ENTERABLE BUILDINGS` : '';
      const selScaleTelemetry = `${sel.mapSize}×${sel.mapSize}m · ${selDistricts} DISTRICTS${selEnterable}`;
      const selOptList = sel.optionalObjectives ?? [];
      const selOptBonus = selOptList.reduce((acc, o) => acc + o.bonusScrip, 0);

      const poiTags = sel.pois
        .map(
          (p) =>
            `<span class="badge-chip poi-${p.category}">${POI_SHORT[p.category] ?? p.category.toUpperCase()} · ${p.name}</span>`
        )
        .join('');

      const hazardPills: string[] = [];
      if (sel.hasThermalSweep) hazardPills.push('<span class="badge-chip hazard">⚠ THERMAL SWEEP</span>');
      if (sel.hasSupplyDrop) hazardPills.push('<span class="badge-chip event">★ SUPPLY DROPS</span>');
      if (sel.bossName) hazardPills.push(`<span class="badge-chip hazard">☠ ${sel.bossName}</span>`);
      if (sel.isTutorial) hazardPills.push('<span class="badge-chip poi-extract">TRAINING PROTECTION</span>');
      if (selOptList.length > 0) {
        hazardPills.push(`<span class="badge-chip poi-objective">${selOptList.length} CONTRACTS (+${selOptBonus} SC)</span>`);
      }

      return `
        <div class="deploy-grid">${cards}</div>
        <div class="panel-box" style="gap:7px;">
          <div style="display:flex; flex-wrap:wrap; justify-content:space-between; align-items:flex-start; gap:8px;">
            <div style="flex:1; min-width:240px;">
              <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px;">
                <span class="panel-title">${CHAPTER_ARC_LABELS[sel.id]} // ${sel.title}</span>
                ${hazardPills.join('')}
              </div>
              <div class="mono" style="font-size:10px; color:var(--cyan); margin-top:3px;">
                OPEN-WORLD SECTOR: ${selScaleTelemetry} · ${sel.subtitle}
              </div>
              <div class="mono" style="font-size:10.5px; color:#c8d4e0; margin-top:3px;">
                KIT: ${primName} + ${WEAPONS[save.loadout.sidearm].name} | ${armorDeployTxt} | LOCKBOX ${lockboxUsed}/${lockboxCap} | STASH ${stashCount} ITEMS
              </div>
              <div class="mono" style="font-size:10px; color:var(--text-muted); margin-top:2px;">
                CONSUMABLES: WRAPS ${save.loadout.consumables.bandage} · MED ${save.loadout.consumables.med_injector} · FLARE ${save.loadout.consumables.decoy_flare} · EMP ${save.loadout.consumables.emp_charge}
              </div>
            </div>
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
              ${
                canBlackout && !sel.isTutorial
                  ? `<label class="mono" style="font-size:10.5px; display:flex; align-items:center; gap:5px; cursor:pointer; color:${this.blackoutMode ? '#ff7c6e' : '#9aa7b3'};">
                      <input type="checkbox" id="chk-blackout" ${this.blackoutMode ? 'checked' : ''}/>
                      BLACKOUT (+80% VALUE)
                    </label>`
                  : ''
              }
              <button class="btn-tactical primary" id="btn-deploy-sector" type="button">DEPLOY TO SURFACE</button>
            </div>
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:4px; padding-top:4px; border-top:1px solid rgba(255,255,255,0.06);">
            ${poiTags}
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
              <div>
                <span class="rarity-${def?.rarity ?? 'common'}">🔒 ${def?.name ?? st.itemId}</span>
                ${def?.craftMaterial ? '<span class="craft-mat-tag">CRAFT MAT</span>' : ''}
                <div class="meta">${def?.usableInRaid === 'keycard' ? 'SILENT CONDUIT / VAULT KEYCARD' : `${def?.value ?? 0} SC · NEVER LOST ON KIA`}</div>
              </div>
              <button class="hud-pill-btn" data-lock-out="${idx}" type="button">TO STASH</button>
            </div>
          `;
        })
        .join('');

      const stashRows =
        save.stash.length === 0
          ? `<div class="mono" style="font-size:11px; color:var(--text-muted);">Bunker stash empty. Raid surface homes, trunks &amp; cabinets to haul salvage.</div>`
          : save.stash
              .map((s) => {
                const def = LOOT_ITEMS[s.itemId];
                const isKey = def?.usableInRaid === 'keycard';
                const isCraft = Boolean(def?.craftMaterial);
                const isRation = def?.usableInRaid === 'ration';
                return `
                  <div class="item-row">
                    <div>
                      <span class="rarity-${def?.rarity ?? 'common'}">${def?.name ?? s.itemId}</span> ×${s.qty}
                      ${isCraft ? '<span class="craft-mat-tag">CRAFT MAT</span>' : ''}
                      ${isRation ? '<span class="ration-tag">RATION</span>' : ''}
                      ${isKey ? '<span class="badge-chip poi-extract" style="margin-left:4px;">KEYCARD</span>' : ''}
                      <div class="meta">${def?.value ?? 0} SC each · ${def?.weight ?? 0.5} kg</div>
                    </div>
                    <div style="display:flex; gap:5px;">
                      <button class="hud-pill-btn accent-cyan" data-to-lock="${s.itemId}" type="button">SAFE</button>
                      <button class="hud-pill-btn" data-sell="${s.itemId}" type="button">SELL +${def?.value ?? 0}</button>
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
              <button class="hud-pill-btn ${eq ? 'accent-emerald' : ''}" data-eq-prim="${wid}" ${eq ? 'disabled' : ''} type="button">${eq ? 'EQUIPPED' : 'EQUIP'}</button>
            </div>
          `;
        })
        .join('');

      const armorSummary = ARMOR_TIERS[save.loadout.armorTier] ?? ARMOR_TIERS[0];
      const isParka = save.loadout.armorTier === 0 || armorSummary.maxArmor <= 0;
      const ownedPaidRigs = save.ownedArmorTiers.filter((t) => t > 0);
      const armorActionHtml = isParka
        ? ownedPaidRigs.length > 0
          ? `<button class="hud-pill-btn accent-cyan" data-buy-arm="${ownedPaidRigs[ownedPaidRigs.length - 1]}" type="button">EQUIP T${ownedPaidRigs[ownedPaidRigs.length - 1]}</button>`
          : `<button class="hud-pill-btn accent-amber" data-tab="quartermaster" type="button">BUY RIG</button>`
        : `<span class="mono" style="font-size:10px; color:var(--cyan);">TIER ${armorSummary.tier}</span>`;

      return `
        <div class="hub-split">
          <div class="panel-box">
            <div class="panel-head">
              <span class="panel-title">EQUIPPED KIT & TITANIUM LOCKBOX</span>
              <span class="mono" style="font-size:10px; color:var(--text-soft);">MAX LOAD ${saveManager.getMaxBackpackWeight()} KG</span>
            </div>
            ${weaponRows || '<div class="meta">No primary weapon unlocked yet.</div>'}
            <div class="item-row">
              <div><strong>${WEAPONS.m9s.name}</strong><div class="meta">Permanent Suppressed Backup · 18m Noise</div></div>
              <span class="mono" style="font-size:10px; color:var(--emerald);">SIDEARM</span>
            </div>
            <div class="item-row" style="${isParka ? 'border-color:rgba(244,173,84,0.45);' : ''}">
              <div>
                <strong style="${isParka ? 'color:var(--amber-bright);' : ''}">
                  ${isParka ? 'PARKA (0 ARMOR) — SCAVENGE OR BUY RIG' : armorSummary.name}
                </strong>
                <div class="meta">
                  ${
                    isParka
                      ? `Rain-Soaked Parka · 0% Mitigation · Strap Ceramic Plate in-raid or buy Tier 1–3 Rig (Owned: ${ownedPaidRigs.map((t) => `T${t}`).join(', ') || 'None'})`
                      : `${armorSummary.maxArmor} Armor · ${Math.round(armorSummary.reduction * 100)}% Mitigation · Owned Tiers: ${ownedPaidRigs.map((t) => `T${t}`).join(', ') || 'None'}`
                  }
                </div>
              </div>
              ${armorActionHtml}
            </div>
            <div class="panel-title" style="margin-top:4px; color:var(--cyan);">TITANIUM SAFE LOCKBOX (${saveManager.getLockboxCapacity()} SLOTS — NEVER LOST ON KIA)</div>
            <div class="mono" style="font-size:9.5px; color:var(--text-muted);">Bring Metro Conduit Keycards or crafting parts in your Safe, or keep slots open to secure high-value cores mid-raid.</div>
            ${lockboxSlots}
          </div>
          <div class="panel-box">
            <div class="panel-head">
              <span class="panel-title">BUNKER SALVAGE STASH</span>
              <button class="hud-pill-btn accent-amber" id="btn-sell-all" type="button">SELL TRADE GOODS</button>
            </div>
            ${stashRows}
          </div>
        </div>
      `;
    }

    if (this.activeTab === 'quartermaster') {
      const discount = saveManager.getDiscountMultiplier();
      const wepShop = (Object.keys(WEAPONS) as WeaponId[])
        .filter((w) => WEAPONS[w].slot === 'primary')
        .map((wid) => {
          const w = WEAPONS[wid];
          const owned = save.unlockedWeapons.includes(wid);
          const equipped = save.loadout.primary === wid;
          const cost = Math.round(w.cost * discount);
          const recipeTxt = w.craftRecipe ? ` + ${w.craftRecipe.scrap} Scrap + ${w.craftRecipe.cores} Cores` : '';
          return `
            <div class="item-row">
              <div>
                <strong>${w.name}</strong>
                <div class="meta">${w.subtitle} · ${owned ? 'Owned' : `${cost} SC${recipeTxt}`}</div>
              </div>
              <button class="hud-pill-btn ${equipped ? 'accent-emerald' : owned ? 'accent-cyan' : ''}" data-buy-wep="${wid}" ${equipped ? 'disabled' : ''} type="button">
                ${equipped ? 'EQUIPPED' : owned ? 'EQUIP' : 'BUY / CRAFT'}
              </button>
            </div>
          `;
        })
        .join('');

      const curArmor = ARMOR_TIERS[save.loadout.armorTier] ?? ARMOR_TIERS[0];
      const isWearingParka = save.loadout.armorTier === 0 || curArmor.maxArmor <= 0;
      const parkaNotice = isWearingParka
        ? `<div class="mono" style="font-size:9.8px; color:var(--amber-bright); background:rgba(82,44,14,0.38); border:1px solid rgba(244,173,84,0.42); padding:5px 8px;">
             ACTIVE RIG: PARKA (0 ARMOR) — SCAVENGE OR BUY RIG BELOW
           </div>`
        : `<div class="mono" style="font-size:9.8px; color:var(--emerald); background:rgba(16,62,38,0.36); border:1px solid rgba(56,201,122,0.38); padding:5px 8px;">
             ACTIVE RIG: ${curArmor.name.toUpperCase()} (${curArmor.maxArmor} ARMOR · ${Math.round(curArmor.reduction * 100)}% MITIGATION)
           </div>`;

      // P0-12 / P0-14 fix: honor saveManager.ownsArmorTier(tier) — owned tiers re-equip FREE
      const armorShop = ARMOR_TIERS.slice(1)
        .map((a) => {
          const worn = save.loadout.armorTier === a.tier;
          const owned = saveManager.ownsArmorTier(a.tier);
          const cost = Math.round(a.cost * discount);
          return `
            <div class="item-row">
              <div>
                <strong>${a.name}</strong>
                <div class="meta">Tier ${a.tier} · ${a.maxArmor} Armor · ${Math.round(a.reduction * 100)}% Mitig. · ${owned ? 'OWNED' : `${cost} SC`}</div>
              </div>
              <button class="hud-pill-btn ${worn ? 'accent-emerald' : owned ? 'accent-cyan' : 'accent-amber'}" data-buy-arm="${a.tier}" ${worn ? 'disabled' : ''} type="button">
                ${worn ? 'WORN' : owned ? 'EQUIP (OWNED)' : `BUY ${cost} SC`}
              </button>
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
              <div>
                <strong>${c.name}</strong> <span class="mono" style="color:var(--amber-bright);">(${cur}/${c.maxStack})</span>
                <div class="meta">${c.description}</div>
              </div>
              <button class="hud-pill-btn" data-buy-cons="${cid}" ${cur >= c.maxStack ? 'disabled' : ''} type="button">+${cost} SC</button>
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
              <strong>${u.name}</strong> <span class="mono" style="color:var(--cyan);">(Lv.${lvl}/${u.maxLevel})</span>
              <div class="meta">${
                maxed
                  ? u.effectSummary[lvl - 1]
                  : `Next: ${u.effectSummary[lvl]} (${c!.scrip} SC · ${c!.scrap} Scrap · ${c!.cores} Cores)`
              }</div>
            </div>
            <button class="hud-pill-btn ${maxed ? 'accent-emerald' : 'accent-amber'}" data-upg="${u.id}" ${maxed ? 'disabled' : ''} type="button">${maxed ? 'MAX' : 'UPGRADE'}</button>
          </div>
        `;
      }).join('');

      return `
        <div class="hub-split">
          <div class="panel-box">
            <div class="panel-head">
              <span class="panel-title">WEAPONS & BALLISTIC ARMOR</span>
              ${discount < 1 ? '<span class="badge-chip poi-extract">-20% ARMORY DISCOUNT</span>' : ''}
            </div>
            ${wepShop}
            <div class="panel-title" style="margin-top:4px;">BALLISTIC ARMOR RIGS</div>
            ${parkaNotice}
            ${armorShop}
          </div>
          <div class="panel-box">
            <div class="panel-title">FIELD MEDS, GADGETS & BUNKER UPGRADES</div>
            ${consShop}
            <div class="panel-title" style="margin-top:4px;">STATION 14 INFRASTRUCTURE</div>
            ${upgRows}
          </div>
        </div>
      `;
    }

    // Archive Tab — P0-15: dedicated .archive-grid (2 clean readable columns, never 5-column crushed!)
    const logsHtml = STORY_LOGS.map((l) => {
      const unlocked = save.discoveredLogs.includes(l.id);
      return `
        <div class="panel-box" style="opacity:${unlocked ? 1 : 0.5};">
          <div class="panel-head">
            <span class="panel-title">${unlocked ? `${l.code} — ${l.title}` : `${l.code} — ENCRYPTED`}</span>
            <span class="meta mono" style="text-align:right;">${l.chapterHint}</span>
          </div>
          <div style="font-size:11.5px; line-height:1.45; color:#d2dce6;">
            ${
              unlocked
                ? l.body
                : 'Recover the corresponding Signal Log node or Black-Box cache on the surface to decrypt this transmission.'
            }
          </div>
          ${unlocked ? `<div class="mono" style="font-size:9.5px; color:var(--text-muted);">SOURCE: ${l.author}</div>` : ''}
        </div>
      `;
    }).join('');
    return `<div class="archive-grid">${logsHtml}</div>`;
  }

  private bindEvents(): void {
    this.el.querySelectorAll('[data-tab]').forEach((b) =>
      b.addEventListener('click', () => {
        audioManager.playSfx('ui_click');
        this.activeTab = b.getAttribute('data-tab') as HubTab;
        this.toastMsg = '';
        this.render(false);
      })
    );

    this.el.querySelector('#btn-hub-settings')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.callbacks.onOpenSettings();
    });

    this.el.querySelector('#btn-hub-title')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.callbacks.onBackToTitle();
    });

    this.el.querySelectorAll('[data-ch]').forEach((card) =>
      card.addEventListener('click', () => {
        const cid = card.getAttribute('data-ch') as ChapterId;
        if (!saveManager.get().unlockedChapters.includes(cid)) return;
        audioManager.playSfx('ui_click');
        if (this.selectedChapter !== cid) {
          this.selectedChapter = cid;
          // P0-13 fix: always reset blackoutMode cleanly when switching chapters
          this.blackoutMode = false;
        }
        this.render(true);
      })
    );

    this.el.querySelector('#chk-blackout')?.addEventListener('change', (e) => {
      const sel = CHAPTERS[this.selectedChapter];
      this.blackoutMode = sel.isTutorial ? false : (e.target as HTMLInputElement).checked;
      this.render(true);
    });

    this.el.querySelector('#btn-deploy-sector')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      const sel = CHAPTERS[this.selectedChapter];
      const launchBlackout = sel.isTutorial ? false : this.blackoutMode;
      this.callbacks.onLaunch(this.selectedChapter, launchBlackout);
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
      this.setToast(
        g > 0
          ? `Liquidated trade goods for +${g} Scrip (preserved Craft Materials, Rations, Field Supplies & Keycards).`
          : 'No non-crafting trade goods to sell.'
      );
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
        const res = saveManager.upgradeBunker(
          b.getAttribute('data-upg') as 'medbay' | 'armory' | 'lockbox' | 'decrypter'
        );
        this.setToast(res.msg);
      })
    );
  }
}
