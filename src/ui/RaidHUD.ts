import { audioManager } from '../audio/AudioManager';
import { inputManager } from '../core/InputManager';
import { saveManager } from '../core/SaveManager';
import { LOOT_ITEMS } from '../data/items';
import { RaidHudSnapshot, RaidManager } from '../gameplay/RaidManager';
import { GraphicsPreset, TouchMode } from '../types/game';

export class RaidHUD {
  readonly el: HTMLDivElement;
  private radarCanvas: HTMLCanvasElement;
  private radarCtx: CanvasRenderingContext2D;
  private mapCanvas: HTMLCanvasElement;
  private mapCtx: CanvasRenderingContext2D;
  private joyBase: HTMLDivElement;
  private joyKnob: HTMLDivElement;
  private joyHint: HTMLDivElement;
  private touchOverlay: HTMLDivElement;

  private showBackpackModal = false;
  private showMapModal = false;
  private showPauseModal = false;
  private activeRaid: RaidManager | null = null;
  private lastOpenContainerId: string | null = null;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'raid-hud';
    this.el.className = 'hidden';

    this.el.innerHTML = `
      <div class="hud-top-row">
        <div class="hud-vitals">
          <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:600;">
            <span id="hud-hp-txt">HP 100/100</span>
            <span id="hud-bleed-txt" style="color:#ff5448;"></span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="hud-hp-bar" style="background:#d2463a; width:100%;"></div></div>
          <div style="display:flex; justify-content:space-between; font-size:10px; color:#9db0c4;">
            <span id="hud-arm-txt">ARM 45</span>
            <span id="hud-noise-txt">NOISE 10dB</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="hud-arm-bar" style="background:#4f9fd6; width:100%;"></div></div>
          <div class="bar-track" style="height:3px;"><div class="bar-fill" id="hud-stam-bar" style="background:#d8a348; width:100%;"></div></div>
        </div>

        <div class="hud-center-top">
          <div class="hud-obj-box" id="hud-obj-box"></div>
          <div class="hud-tutorial-banner hidden" id="hud-tutorial-banner"></div>
          <div class="hud-extract-banner hidden" id="hud-extract-banner"></div>
          <div class="hud-boss-bar hidden" id="hud-boss-bar">
            <div class="mono" id="hud-boss-name" style="font-size:10px; color:#ff7f73;"></div>
            <div class="bar-track"><div class="bar-fill" id="hud-boss-fill" style="background:#d93628; width:100%;"></div></div>
          </div>
        </div>

        <div class="hud-radar-wrap">
          <canvas id="radar-canvas" width="96" height="96"></canvas>
          <div class="hud-mini-actions">
            <button class="hud-pill-btn" id="btn-hud-bag">BAG</button>
            <button class="hud-pill-btn" id="btn-hud-map">MAP</button>
            <button class="hud-pill-btn" id="btn-hud-pause">MENU</button>
          </div>
        </div>
      </div>

      <div class="crosshair" id="hud-crosshair">
        <div class="ch-tick ch-top"></div>
        <div class="ch-tick ch-bot"></div>
        <div class="ch-tick ch-left"></div>
        <div class="ch-tick ch-right"></div>
        <div class="ch-tick ch-dot"></div>
      </div>
      <div class="hitmarker" id="hud-hitmarker"></div>

      <div class="hud-bottom-center">
        <div class="radio-caption hidden" id="hud-radio-caption"></div>
        <button class="interact-cta hidden" id="btn-hud-interact"></button>
        <div class="weapon-strip">
          <strong id="hud-wep-name" style="font-family:var(--font-display); letter-spacing:0.06em;">K-47</strong>
          <span class="mono" id="hud-ammo-txt" style="color:var(--amber-bright);">30 / 120</span>
          <span class="mono" id="hud-stance-txt" style="color:var(--text-muted);">STAND</span>
          <span class="mono" id="hud-fps-txt" style="color:var(--text-muted);">60 FPS</span>
        </div>
      </div>

      <div id="touch-overlay" class="hidden">
        <div class="joy-hint" id="joy-hint">MOVE</div>
        <div class="joy-base hidden" id="joy-base"><div class="joy-knob" id="joy-knob"></div></div>

        <div class="touch-left-utils">
          <button class="t-btn" id="t-heal">WRAP</button>
          <button class="t-btn" id="t-flare">FLARE</button>
          <button class="t-btn" id="t-emp">EMP</button>
        </div>

        <div class="touch-right-cluster">
          <button class="t-btn" id="t-swap">SWAP</button>
          <button class="t-btn" id="t-reload">RLD</button>
          <button class="t-btn" id="t-ads">ADS</button>
          <button class="t-btn" id="t-crouch">CROUCH</button>
          <button class="t-btn" id="t-roll">ROLL</button>
          <button class="t-btn fire-btn" id="t-fire">FIRE</button>
          <button class="t-btn hidden" id="t-use" style="grid-column:1 / span 2; width:104px; border-radius:20px; background:rgba(216,131,44,0.85);">LOOT</button>
        </div>
      </div>

      <div class="loot-drawer hidden" id="loot-drawer"></div>
      <div class="tactical-map-modal hidden" id="tactical-map-modal">
        <div class="panel-head" style="width:100%;">
          <span class="panel-title">SECTOR ACOUSTIC MAP</span>
          <button class="hud-pill-btn" id="btn-close-map">CLOSE [M]</button>
        </div>
        <canvas id="tactical-map-canvas" width="320" height="320" style="border:1px solid var(--border-dim); background:#080a0d;"></canvas>
        <div class="mono" style="font-size:10px; color:var(--text-muted);">
          GREEN: EXTRACTS · CYAN: OBJECTIVES · AMBER/RED: TRIPODS · TAN: ASH-RUNNERS · CRIMSON: IRON CHOIR
        </div>
      </div>

      <div class="modal-backdrop hidden" id="pause-modal"></div>
    `;

    this.radarCanvas = this.el.querySelector('#radar-canvas')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.mapCanvas = this.el.querySelector('#tactical-map-canvas')!;
    this.mapCtx = this.mapCanvas.getContext('2d')!;
    this.joyBase = this.el.querySelector('#joy-base')!;
    this.joyKnob = this.el.querySelector('#joy-knob')!;
    this.joyHint = this.el.querySelector('#joy-hint')!;
    this.touchOverlay = this.el.querySelector('#touch-overlay')!;

    this.bindControls();
  }

  private bindControls(): void {
    inputManager.setCallbacks(
      (active, ox, oy, dx, dy) => {
        if (active) {
          this.joyBase.classList.remove('hidden');
          this.joyHint.classList.add('hidden');
          this.joyBase.style.left = `${ox}px`;
          this.joyBase.style.top = `${oy}px`;
          this.joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        } else {
          this.joyBase.classList.add('hidden');
          this.joyHint.classList.remove('hidden');
        }
      },
      (visible) => {
        this.touchOverlay.classList.toggle('hidden', !visible);
      }
    );

    const bind = (sel: string, act: Parameters<typeof inputManager.bindTouchButton>[1]) => {
      const btn = this.el.querySelector(sel) as HTMLElement | null;
      if (btn) inputManager.bindTouchButton(btn, act);
    };
    bind('#t-fire', 'fire');
    bind('#t-ads', 'ads');
    bind('#t-crouch', 'crouch');
    bind('#t-roll', 'roll');
    bind('#t-reload', 'reload');
    bind('#t-swap', 'swap');
    bind('#t-heal', 'heal');
    bind('#t-flare', 'flare');
    bind('#t-emp', 'emp');
    bind('#t-use', 'interact');

    this.el.querySelector('#btn-hud-interact')?.addEventListener('click', () => {
      this.activeRaid?.['handleInteract']?.();
    });
    this.radarCanvas.addEventListener('click', () => this.toggleMap());
    this.el.querySelector('#btn-hud-map')?.addEventListener('click', () => this.toggleMap());
    this.el.querySelector('#btn-close-map')?.addEventListener('click', () => this.toggleMap());
    this.el.querySelector('#btn-hud-bag')?.addEventListener('click', () => {
      this.showBackpackModal = !this.showBackpackModal;
      if (!this.showBackpackModal) this.activeRaid?.closeContainer();
      this.renderLootDrawer();
    });
    this.el.querySelector('#btn-hud-pause')?.addEventListener('click', () => this.togglePause());
  }

  attachRaid(raid: RaidManager): void {
    this.activeRaid = raid;
    this.showBackpackModal = false;
    this.showMapModal = false;
    this.showPauseModal = false;
    this.lastOpenContainerId = null;
    this.el.classList.remove('hidden');
    this.el.querySelector('#loot-drawer')?.classList.add('hidden');
    this.el.querySelector('#tactical-map-modal')?.classList.add('hidden');
    this.el.querySelector('#pause-modal')?.classList.add('hidden');
  }

  detachRaid(): void {
    this.activeRaid = null;
    this.el.classList.add('hidden');
  }

  toggleMap(): void {
    this.showMapModal = !this.showMapModal;
    this.el.querySelector('#tactical-map-modal')?.classList.toggle('hidden', !this.showMapModal);
    audioManager.playSfx('ui_click', 0.65);
  }

  togglePause(): void {
    if (!this.activeRaid) return;
    this.showPauseModal = !this.showPauseModal;
    this.activeRaid.setPaused(this.showPauseModal);
    inputManager.setActive(!this.showPauseModal);
    const modal = this.el.querySelector('#pause-modal') as HTMLDivElement;
    modal.classList.toggle('hidden', !this.showPauseModal);
    if (this.showPauseModal) this.renderPauseModal(modal);
  }

  handleKeyboardToggles(e: KeyboardEvent): void {
    if (!this.activeRaid) return;
    if (e.code === 'KeyM' || e.code === 'Tab') {
      e.preventDefault();
      this.toggleMap();
    } else if (e.code === 'KeyI' || e.code === 'KeyB') {
      this.showBackpackModal = !this.showBackpackModal;
      if (!this.showBackpackModal) this.activeRaid.closeContainer();
      this.renderLootDrawer();
    } else if (e.code === 'Escape') {
      if (this.showBackpackModal || this.activeRaid.getHudSnapshot().openContainer) {
        this.showBackpackModal = false;
        this.activeRaid.closeContainer();
        this.renderLootDrawer();
      } else if (this.showMapModal) {
        this.toggleMap();
      } else {
        this.togglePause();
      }
    }
  }

  private renderPauseModal(modal: HTMLDivElement): void {
    const s = saveManager.get().settings;
    modal.innerHTML = `
      <div class="panel-box" style="width:min(420px, 92vw);">
        <div class="panel-head">
          <span class="panel-title">TACTICAL PAUSE & SETTINGS</span>
          <button class="hud-pill-btn" id="btn-resume-raid">RESUME</button>
        </div>
        <label class="item-row">
          <span>GRAPHICS QUALITY</span>
          <select id="sel-gfx" class="hud-pill-btn">
            <option value="ultra" ${s.graphics === 'ultra' ? 'selected' : ''}>ULTRA (Bloom + 2048 Shadows)</option>
            <option value="balanced" ${s.graphics === 'balanced' ? 'selected' : ''}>BALANCED</option>
            <option value="performance" ${s.graphics === 'performance' ? 'selected' : ''}>PERFORMANCE</option>
          </select>
        </label>
        <label class="item-row">
          <span>TOUCH OVERLAY</span>
          <select id="sel-touch" class="hud-pill-btn">
            <option value="auto" ${s.touchMode === 'auto' ? 'selected' : ''}>AUTO (Touch Devices)</option>
            <option value="always" ${s.touchMode === 'always' ? 'selected' : ''}>ALWAYS VISIBLE</option>
            <option value="hidden" ${s.touchMode === 'hidden' ? 'selected' : ''}>HIDDEN</option>
          </select>
        </label>
        <label class="item-row">
          <span>LOOK SENSITIVITY (${s.sensitivity.toFixed(1)})</span>
          <input type="range" id="rng-sens" min="0.4" max="2.2" step="0.1" value="${s.sensitivity}" />
        </label>
        <label class="item-row">
          <span>ORCHESTRAL SCORE (${Math.round(s.musicVol * 100)}%)</span>
          <input type="range" id="rng-mus" min="0" max="1" step="0.05" value="${s.musicVol}" />
        </label>
        <label class="item-row">
          <span>COMBAT & STORM SFX (${Math.round(s.sfxVol * 100)}%)</span>
          <input type="range" id="rng-sfx" min="0" max="1" step="0.05" value="${s.sfxVol}" />
        </label>
        <div style="display:flex; justify-content:space-between; margin-top:6px;">
          <button class="btn-tactical danger" id="btn-abort-raid">ABORT TO STATION 14</button>
          <button class="btn-tactical primary" id="btn-resume-raid-2">RETURN TO COMBAT</button>
        </div>
      </div>
    `;

    modal.querySelector('#btn-resume-raid')?.addEventListener('click', () => this.togglePause());
    modal.querySelector('#btn-resume-raid-2')?.addEventListener('click', () => this.togglePause());
    modal.querySelector('#btn-abort-raid')?.addEventListener('click', () => {
      this.togglePause();
      this.activeRaid?.abortToShelter();
    });
    modal.querySelector('#sel-gfx')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as GraphicsPreset;
      saveManager.updateSettings({ graphics: val });
      this.activeRaid?.['sceneRenderer'].applyGraphicsPreset(val);
      this.activeRaid?.['weather'].setGraphicsPreset(val);
    });
    modal.querySelector('#sel-touch')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as TouchMode;
      saveManager.updateSettings({ touchMode: val });
      inputManager.configure(val, saveManager.get().settings.sensitivity, saveManager.get().settings.invertY);
    });
    modal.querySelector('#rng-sens')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      saveManager.updateSettings({ sensitivity: v });
      inputManager.configure(saveManager.get().settings.touchMode, v, saveManager.get().settings.invertY);
    });
    modal.querySelector('#rng-mus')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      saveManager.updateSettings({ musicVol: v });
      audioManager.setVolumes(v, saveManager.get().settings.sfxVol);
    });
    modal.querySelector('#rng-sfx')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      saveManager.updateSettings({ sfxVol: v });
      audioManager.setVolumes(saveManager.get().settings.musicVol, v);
    });
  }

  update(snap: RaidHudSnapshot): void {
    this.el.querySelector('#hud-hp-txt')!.textContent = `HP ${snap.hp}/${snap.maxHp}`;
    (this.el.querySelector('#hud-hp-bar') as HTMLElement).style.width = `${(snap.hp / snap.maxHp) * 100}%`;
    this.el.querySelector('#hud-bleed-txt')!.textContent = snap.bleedStacks > 0 ? `BLEED ×${snap.bleedStacks} [H]` : '';
    this.el.querySelector('#hud-arm-txt')!.textContent = snap.maxArmor > 0 ? `ARM ${snap.armor}` : 'NO ARMOR';
    (this.el.querySelector('#hud-arm-bar') as HTMLElement).style.width = snap.maxArmor > 0 ? `${(snap.armor / snap.maxArmor) * 100}%` : '0%';
    (this.el.querySelector('#hud-stam-bar') as HTMLElement).style.width = `${snap.stamina}%`;
    this.el.querySelector('#hud-noise-txt')!.textContent = `NOISE ${snap.noise}dB`;

    // Objectives
    this.el.querySelector('#hud-obj-box')!.innerHTML = snap.objectives
      .map((o) => `<div style="color:${o.done ? 'var(--emerald)' : '#e6eaee'};">${o.done ? '✓' : '▸'} ${o.label}</div>`)
      .join('');

    const tutEl = this.el.querySelector('#hud-tutorial-banner')!;
    if (snap.tutorialPrompt) {
      tutEl.classList.remove('hidden');
      tutEl.textContent = snap.tutorialPrompt;
    } else {
      tutEl.classList.add('hidden');
    }

    const extEl = this.el.querySelector('#hud-extract-banner')!;
    if (snap.extracting) {
      extEl.classList.remove('hidden');
      extEl.textContent = snap.extracting.pausedOutOfZone
        ? `RETURN TO HATCH PERIMETER (${snap.extracting.secondsLeft}s)`
        : `EXTRACTING (${snap.extracting.name}) — ${snap.extracting.secondsLeft}s`;
    } else {
      extEl.classList.add('hidden');
    }

    const bossEl = this.el.querySelector('#hud-boss-bar')!;
    if (snap.bossStatus) {
      bossEl.classList.remove('hidden');
      this.el.querySelector('#hud-boss-name')!.textContent = `${snap.bossStatus.name} — ${snap.bossStatus.hp}/${snap.bossStatus.maxHp}`;
      (this.el.querySelector('#hud-boss-fill') as HTMLElement).style.width = `${(snap.bossStatus.hp / snap.bossStatus.maxHp) * 100}%`;
    } else {
      bossEl.classList.add('hidden');
    }

    // Crosshair spread & hitmarker
    const ch = this.el.querySelector('#hud-crosshair') as HTMLElement;
    const chSize = snap.ads ? 14 : snap.crouching ? 20 : 28;
    ch.style.width = `${chSize}px`;
    ch.style.height = `${chSize}px`;
    const hm = this.el.querySelector('#hud-hitmarker')!;
    hm.classList.toggle('active', snap.hitMarker.timer > 0);
    hm.classList.toggle('crit', snap.hitMarker.crit);

    // Weapon strip & radio
    this.el.querySelector('#hud-wep-name')!.textContent = snap.weaponName;
    this.el.querySelector('#hud-ammo-txt')!.textContent = snap.reloading ? 'RELOADING...' : `${snap.mag} / ${snap.reserve}`;
    this.el.querySelector('#hud-stance-txt')!.textContent = `${snap.crouching ? 'CROUCH' : 'STAND'} · ${snap.weight}/${snap.maxWeight}kg`;
    this.el.querySelector('#hud-fps-txt')!.textContent = `${snap.fps} FPS`;

    const radEl = this.el.querySelector('#hud-radio-caption')!;
    if (snap.radioCaption) {
      radEl.classList.remove('hidden');
      radEl.innerHTML = `<div class="mono" style="font-size:9px; color:var(--amber-bright);">${snap.radioCaption.speaker}</div><div>${snap.radioCaption.text}</div>`;
    } else {
      radEl.classList.add('hidden');
    }

    // Context interact button
    const interEl = this.el.querySelector('#btn-hud-interact') as HTMLButtonElement;
    const touchUseEl = this.el.querySelector('#t-use') as HTMLButtonElement;
    if (snap.interactPrompt) {
      interEl.classList.remove('hidden');
      interEl.textContent = `[F] ${snap.interactPrompt.label}`;
      touchUseEl.classList.remove('hidden');
      touchUseEl.textContent = snap.interactPrompt.kind === 'extract' ? 'EXTRACT' : 'LOOT';
    } else {
      interEl.classList.add('hidden');
      touchUseEl.classList.add('hidden');
    }

    // Touch consumable badge counts
    this.el.querySelector('#t-heal')!.textContent = `MED\n${(snap.consumables.bandage ?? 0) + (snap.consumables.med_injector ?? 0)}`;
    this.el.querySelector('#t-flare')!.textContent = `FLR\n${snap.consumables.decoy_flare ?? 0}`;
    this.el.querySelector('#t-emp')!.textContent = `EMP\n${snap.consumables.emp_charge ?? 0}`;
    this.el.querySelector('#t-crouch')!.classList.toggle('active', snap.crouching);
    this.el.querySelector('#t-ads')!.classList.toggle('active', snap.ads);

    // Auto-open container drawer when player loots a crate
    const cid = snap.openContainer?.id ?? null;
    if (cid !== this.lastOpenContainerId) {
      this.lastOpenContainerId = cid;
      if (cid) this.showBackpackModal = true;
      this.renderLootDrawer();
    }

    this.drawRadar(snap);
    if (this.showMapModal) this.drawFullMap(snap);
  }

  private renderLootDrawer(): void {
    const drawer = this.el.querySelector('#loot-drawer') as HTMLDivElement;
    if (!this.activeRaid) return;
    const snap = this.activeRaid.getHudSnapshot();
    const visible = this.showBackpackModal || snap.openContainer !== null;
    drawer.classList.toggle('hidden', !visible);
    if (!visible) return;

    const containerHtml = snap.openContainer
      ? snap.openContainer.items.length === 0
        ? '<div class="mono" style="font-size:11px; color:var(--text-muted);">Container empty.</div>'
        : snap.openContainer.items
            .map((s, i) => {
              const d = LOOT_ITEMS[s.itemId];
              return `
                <div class="item-row">
                  <div><span class="rarity-${d?.rarity ?? 'common'}">${d?.name ?? s.itemId}</span> ×${s.qty}<div class="meta">${d?.value ?? 0} SC · ${d?.weight ?? 0.5} kg</div></div>
                  <div style="display:flex; gap:4px;">
                    <button class="hud-pill-btn" data-take-bp="${i}">PACK</button>
                    <button class="hud-pill-btn" data-take-lock="${i}" style="color:var(--cyan);">SAFE</button>
                  </div>
                </div>
              `;
            })
            .join('')
      : '<div class="mono" style="font-size:11px; color:var(--text-muted);">Walk up to a crate or fallen pack and press [F] / LOOT to inspect contents.</div>';

    const bpHtml = snap.backpack.length === 0
      ? '<div class="mono" style="font-size:11px; color:var(--text-muted);">Backpack empty.</div>'
      : snap.backpack
          .map((s, i) => {
            const d = LOOT_ITEMS[s.itemId];
            return `
              <div class="item-row">
                <div><span class="rarity-${d?.rarity ?? 'common'}">${d?.name ?? s.itemId}</span> ×${s.qty}</div>
                <div style="display:flex; gap:4px;">
                  <button class="hud-pill-btn" data-bp-lock="${i}" style="color:var(--cyan);">LOCK IN SAFE</button>
                  <button class="hud-pill-btn" data-bp-drop="${i}">DROP</button>
                </div>
              </div>
            `;
          })
          .join('');

    const lockHtml = snap.lockbox
      .map((s, i) => {
        if (!s) return `<div class="item-row"><span class="meta">LOCKBOX SLOT ${i + 1}: EMPTY</span></div>`;
        const d = LOOT_ITEMS[s.itemId];
        return `<div class="item-row"><span style="color:var(--cyan);">🔒 ${d?.name ?? s.itemId}</span><span class="mono">${d?.value ?? 0} SC</span></div>`;
      })
      .join('');

    drawer.innerHTML = `
      <div class="panel-head">
        <span class="panel-title">${snap.openContainer ? snap.openContainer.name.toUpperCase() : 'FIELD PACK & TITANIUM LOCKBOX'}</span>
        <button class="hud-pill-btn" id="btn-close-loot">CLOSE [ESC]</button>
      </div>
      <div class="loot-cols">
        <div class="panel-box">
          <div class="panel-title">CONTAINER / CRATE</div>
          ${containerHtml}
        </div>
        <div class="panel-box">
          <div class="panel-title">BACKPACK (${snap.weight}/${snap.maxWeight} kg)</div>
          ${bpHtml}
          <div class="panel-title" style="color:var(--cyan); margin-top:4px;">TITANIUM SAFE LOCKBOX</div>
          ${lockHtml}
        </div>
      </div>
    `;

    drawer.querySelector('#btn-close-loot')?.addEventListener('click', () => {
      this.showBackpackModal = false;
      this.activeRaid?.closeContainer();
      this.renderLootDrawer();
    });
    drawer.querySelectorAll('[data-take-bp]').forEach((b) =>
      b.addEventListener('click', () => {
        this.activeRaid?.takeItemFromContainer(Number(b.getAttribute('data-take-bp')), false);
        this.renderLootDrawer();
      })
    );
    drawer.querySelectorAll('[data-take-lock]').forEach((b) =>
      b.addEventListener('click', () => {
        this.activeRaid?.takeItemFromContainer(Number(b.getAttribute('data-take-lock')), true);
        this.renderLootDrawer();
      })
    );
    drawer.querySelectorAll('[data-bp-lock]').forEach((b) =>
      b.addEventListener('click', () => {
        this.activeRaid?.secureBackpackToLockbox(Number(b.getAttribute('data-bp-lock')));
        this.renderLootDrawer();
      })
    );
    drawer.querySelectorAll('[data-bp-drop]').forEach((b) =>
      b.addEventListener('click', () => {
        this.activeRaid?.dropBackpackItem(Number(b.getAttribute('data-bp-drop')));
        this.renderLootDrawer();
      })
    );
  }

  private drawRadar(snap: RaidHudSnapshot): void {
    const ctx = this.radarCtx;
    const w = 96;
    const cx = w / 2;
    ctx.clearRect(0, 0, w, w);

    // Rings
    ctx.strokeStyle = 'rgba(180,196,210,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cx, 22, 0, Math.PI * 2);
    ctx.arc(cx, cx, 44, 0, Math.PI * 2);
    ctx.stroke();

    // Player FOV cone
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.beginPath();
    ctx.moveTo(cx, cx);
    ctx.arc(cx, cx, 44, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    const scale = 44 / snap.radarRange;
    const cosY = Math.cos(snap.yaw);
    const sinY = Math.sin(snap.yaw);

    for (const b of snap.blips) {
      const dx = b.x - snap.playerPos.x;
      const dz = b.z - snap.playerPos.z;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      let px = cx + rx * scale;
      let py = cx + rz * scale;
      const d = Math.hypot(px - cx, py - cx);
      if (d > 43 && (b.type === 'extract' || b.type === 'objective' || b.type === 'harvester')) {
        px = cx + ((px - cx) / d) * 43;
        py = cx + ((py - cx) / d) * 43;
      } else if (d > 44) {
        continue;
      }

      ctx.fillStyle =
        b.type === 'extract'
          ? '#38c97a'
          : b.type === 'objective'
          ? '#4fc3e8'
          : b.type === 'harvester'
          ? b.alerted
            ? '#ff2a1a'
            : '#ff9c38'
          : b.type === 'stalker'
          ? '#ff5a32'
          : b.type === 'choir'
          ? '#d63a2f'
          : b.type === 'flare'
          ? '#ffd145'
          : '#c4a472';

      ctx.beginPath();
      ctx.arc(px, py, b.type === 'harvester' ? 4.2 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player center triangle
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cx - 4);
    ctx.lineTo(cx - 3, cx + 3);
    ctx.lineTo(cx + 3, cx + 3);
    ctx.closePath();
    ctx.fill();
  }

  private drawFullMap(snap: RaidHudSnapshot): void {
    const ctx = this.mapCtx;
    const size = 320;
    const half = snap.mapSize * 0.5;
    ctx.clearRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let g = 40; g < size; g += 40) {
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, size);
      ctx.moveTo(0, g);
      ctx.lineTo(size, g);
      ctx.stroke();
    }

    const toPx = (wx: number, wz: number) => [((wx + half) / snap.mapSize) * size, ((wz + half) / snap.mapSize) * size];

    for (const b of snap.blips) {
      const [x, y] = toPx(b.x, b.z);
      ctx.fillStyle =
        b.type === 'extract'
          ? '#38c97a'
          : b.type === 'objective'
          ? '#4fc3e8'
          : b.type === 'harvester'
          ? '#ff9c38'
          : b.type === 'stalker'
          ? '#ff5a32'
          : b.type === 'choir'
          ? '#d63a2f'
          : b.type === 'flare'
          ? '#ffd145'
          : '#c4a472';
      ctx.beginPath();
      ctx.arc(x, y, b.type === 'harvester' ? 6.5 : 4, 0, Math.PI * 2);
      ctx.fill();
    }

    const [px, py] = toPx(snap.playerPos.x, snap.playerPos.z);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
  }
}
