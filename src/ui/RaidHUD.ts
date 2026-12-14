import { audioManager } from '../audio/AudioManager';
import { inputManager } from '../core/InputManager';
import { LOOT_ITEMS } from '../data/items';
import { RaidHudSnapshot, RaidManager } from '../gameplay/RaidManager';
import { WorldMarkerKind } from '../types/game';
import { ConfirmRequest } from './TitleScreen';

export interface RaidHudCallbacks {
  onOpenSettings: () => void;
  onRequestConfirm: (req: ConfirmRequest) => void;
  onTouchVisibilityChange?: (visible: boolean) => void;
}

interface PooledMarkerNode {
  root: HTMLDivElement;
  icon: HTMLSpanElement;
  meta: HTMLSpanElement;
  visible: boolean;
  kind: WorldMarkerKind | '';
  metaText: string;
}

const MARKER_POOL_SIZE = 12;
const XR9_CIRCUMFERENCE = 2 * Math.PI * 20; // r=20
const ACTION_CIRCUMFERENCE = 2 * Math.PI * 13; // r=13

const MARKER_ICONS: Record<WorldMarkerKind, string> = {
  objective: '◆',
  extract: '▲',
  extract_conduit: '◈',
  supply_drop: '★',
  shelter: '⌂',
  vault: '▣',
  terminal: '⌘',
  hijacker: '⚠',
  waypoint: '▼',
};

const COMPASS_CARDS: { deg: number; label: string }[] = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: 225, label: 'SW' },
  { deg: 270, label: 'W' },
  { deg: 315, label: 'NW' },
];

export class RaidHUD {
  readonly el: HTMLDivElement;

  private callbacks: RaidHudCallbacks;
  private activeRaid: RaidManager | null = null;
  private lastSnap: RaidHudSnapshot | null = null;

  // Modal state
  private showBagModal = false;
  private showMapModal = false;
  private showPauseModal = false;
  private externalModalOpen = false;

  // Cached canvas contexts
  private compassCanvas: HTMLCanvasElement;
  private compassCtx: CanvasRenderingContext2D;
  private radarCanvas: HTMLCanvasElement;
  private radarCtx: CanvasRenderingContext2D;
  private mapCanvas: HTMLCanvasElement;
  private mapCtx: CanvasRenderingContext2D;
  private radialCanvas: HTMLCanvasElement;
  private radialCtx: CanvasRenderingContext2D;
  private radialHadContent = false;

  // Cached DOM references (P2-1: ZERO per-frame querySelector or innerHTML thrashing)
  private elHpTxt: HTMLSpanElement;
  private elHpBar: HTMLDivElement;
  private elArmTxt: HTMLSpanElement;
  private elArmBar: HTMLDivElement;
  private elRaidTimer: HTMLSpanElement;
  private elStamBar: HTMLDivElement;
  private elWeightTxt: HTMLSpanElement;
  private elBleedTag: HTMLSpanElement;
  private elTraumaTag: HTMLSpanElement;
  private elAdrenTag: HTMLSpanElement;
  private elCoverTag: HTMLSpanElement;
  private elRoofTag: HTMLSpanElement;
  private elOverweightTag: HTMLSpanElement;

  private elObjStrip: HTMLDivElement;
  private elObjText: HTMLSpanElement;
  private elObjProg: HTMLSpanElement;
  private elPoiBanner: HTMLDivElement;
  private elSweepBanner: HTMLDivElement;
  private elExtractBanner: HTMLDivElement;
  private elAlertBanner: HTMLDivElement;
  private elTutorialBanner: HTMLDivElement;
  private elBossBar: HTMLDivElement;
  private elBossName: HTMLSpanElement;
  private elBossPhase: HTMLSpanElement;
  private elBossHp: HTMLSpanElement;
  private elBossFill: HTMLDivElement;

  private elCrosshair: HTMLDivElement;
  private elHitmarker: HTMLDivElement;
  private elXr9Svg: SVGSVGElement;
  private elXr9Circle: SVGCircleElement;

  private elActionWrap: HTMLDivElement;
  private elActionCircle: SVGCircleElement;
  private elActionLabel: HTMLSpanElement;
  private elActionTime: HTMLSpanElement;

  private elToast: HTMLDivElement;
  private elRadioWrap: HTMLDivElement;
  private elRadioSender: HTMLDivElement;
  private elRadioText: HTMLDivElement;
  private elInteractBtn: HTMLButtonElement;
  private elInteractMain: HTMLSpanElement;
  private elInteractSub: HTMLSpanElement;

  private elWepName: HTMLElement;
  private elWepSec: HTMLSpanElement;
  private elAmmoTxt: HTMLSpanElement;
  private elStanceTxt: HTMLSpanElement;
  private elReloadBar: HTMLDivElement;

  // Utility belt cached refs
  private btnUtilMed: HTMLButtonElement;
  private elCntMed: HTMLSpanElement;
  private btnUtilPlate: HTMLButtonElement;
  private elCntPlate: HTMLSpanElement;
  private btnUtilFlare: HTMLButtonElement;
  private elCntFlare: HTMLSpanElement;
  private btnUtilEmp: HTMLButtonElement;
  private elCntEmp: HTMLSpanElement;
  private btnUtilSuture: HTMLButtonElement;
  private elCntSuture: HTMLSpanElement;
  private btnUtilAmmo: HTMLButtonElement;
  private elCntAmmo: HTMLSpanElement;

  // Touch overlay refs
  private touchOverlay: HTMLDivElement;
  private joyBase: HTMLDivElement;
  private joyKnob: HTMLDivElement;
  private joySprintTag: HTMLDivElement;
  private joyHint: HTMLDivElement;
  private btnTouchAds: HTMLButtonElement;
  private btnTouchCrouch: HTMLButtonElement;
  private btnTouchReload: HTMLButtonElement;

  // Modals & Quick-Loot Strip refs
  private elLootStrip: HTMLDivElement;
  private elLootTitle: HTMLSpanElement;
  private elLootSearchWrap: HTMLDivElement;
  private elLootSearchFill: HTMLDivElement;
  private elLootSearchPct: HTMLSpanElement;
  private elLootItems: HTMLDivElement;

  private elBagModal: HTMLDivElement;
  private elBagWeight: HTMLSpanElement;
  private elBagList: HTMLDivElement;
  private elLockboxTitle: HTMLSpanElement;
  private elLockboxList: HTMLDivElement;

  private elMapModal: HTMLDivElement;
  private elMapTitle: HTMLSpanElement;
  private elMapWaypointTxt: HTMLDivElement;
  private btnClearWaypoint: HTMLButtonElement;

  private elPauseModal: HTMLDivElement;
  private elPauseSector: HTMLDivElement;
  private elPauseTimer: HTMLDivElement;
  private elPauseObj: HTMLDivElement;

  // Pooled 3D->2D world markers
  private markerPool: PooledMarkerNode[] = [];

  // POI fade state
  private lastPoiName = '';
  private poiHideAtMs = 0;
  private poiVisible = false;

  // Dirty-check cache
  private prev = {
    hpKey: '',
    armKey: '',
    raidSec: -1,
    stamPct: -1,
    stamExhausted: false,
    weightKey: '',
    bleeding: -1,
    legTrauma: false,
    adren: false,
    inCover: false,
    underRoof: false,
    overweight: false,
    objKey: '',
    objComplete: false,
    sweepKey: '',
    extractKey: '',
    alertKey: '',
    bossKey: '',
    tutorialText: '',
    xhairGap: '',
    isAds: false,
    hitKey: '',
    chargePct: -1,
    actionKey: '',
    toastText: '',
    radioKey: '',
    interactKey: '',
    wepKey: '',
    ammoKey: '',
    reloadPct: -1,
    stanceKey: '',
    countsKey: '',
    medUrgent: false,
    plateUrgent: false,
    lootSig: '',
    lootOpen: false,
    bagSig: '',
    waypointKey: '',
    compassHeadingQ: -9999,
    compassBlipsSig: '',
    mapTitle: '',
  };

  constructor(callbacks: RaidHudCallbacks) {
    this.callbacks = callbacks;
    this.el = document.createElement('div');
    this.el.id = 'raid-hud';
    this.el.className = 'hidden';

    this.el.innerHTML = `
      <div class="hud-top-row">
        <div class="hud-vitals">
          <div class="vitals-line">
            <span id="hud-hp-txt">HP 100/100</span>
            <span class="mono" id="hud-weight-txt" style="font-size:9.5px; color:var(--text-soft);">0.0/14kg</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="hud-hp-bar" style="background:#d9483b; width:100%;"></div></div>
          <div class="vitals-line" style="font-size:9.5px; color:#9eb8d0;">
            <span id="hud-arm-txt">ARM 0/0</span>
            <span class="mono" style="font-size:9px; color:var(--text-muted);" id="hud-raid-timer">00:00</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="hud-arm-bar" style="background:#4fa8de; width:0%;"></div></div>
          <div class="bar-track thin"><div class="bar-fill" id="hud-stam-bar" style="background:#e4a846; width:100%;"></div></div>
          <div class="vitals-badges">
            <span class="status-tag bleed-light hidden" id="tag-bleed">BLEED</span>
            <span class="status-tag trauma hidden" id="tag-trauma">LIMP</span>
            <span class="status-tag adren hidden" id="tag-adren">ADREN</span>
            <span class="status-tag cover hidden" id="tag-cover">CONCEALED</span>
            <span class="status-tag roof hidden" id="tag-roof">ROOF</span>
            <span class="status-tag overweight hidden" id="tag-overweight">HEAVY</span>
          </div>
        </div>

        <div class="hud-center-top">
          <div class="compass-wrap">
            <canvas id="compass-canvas" width="600" height="48"></canvas>
          </div>
          <div class="hud-obj-strip" id="hud-obj-strip">
            <span id="hud-obj-text">▸ Initializing...</span>
            <span class="mono" id="hud-obj-prog" style="color:var(--cyan);"></span>
          </div>
          <div class="hud-poi-banner hidden" id="hud-poi-banner"></div>
          <div class="hud-sweep-banner hidden" id="hud-sweep-banner"></div>
          <div class="hud-extract-banner hidden" id="hud-extract-banner"></div>
          <div class="hud-alert-banner hidden" id="hud-alert-banner"></div>
          <div class="hud-boss-bar hidden" id="hud-boss-bar">
            <div class="hud-boss-head">
              <span id="hud-boss-name">SOVEREIGN-01</span>
              <span style="display:flex; align-items:center; gap:5px;">
                <span class="hud-boss-phase" id="hud-boss-phase">ARMORED</span>
                <span id="hud-boss-hp">0/0</span>
              </span>
            </div>
            <div class="bar-track"><div class="bar-fill" id="hud-boss-fill" style="background:linear-gradient(90deg, #b82218 0%, #ff5447 100%); width:100%;"></div></div>
          </div>
          <div class="hud-tutorial-banner hidden" id="hud-tutorial-banner"></div>
        </div>

        <div class="hud-radar-wrap">
          <canvas id="radar-canvas" width="184" height="184"></canvas>
          <div class="hud-mini-actions">
            <button class="hud-pill-btn" id="btn-hud-bag" type="button">BAG<span class="kb-hint"> [B]</span></button>
            <button class="hud-pill-btn" id="btn-hud-map" type="button">MAP<span class="kb-hint"> [M]</span></button>
            <button class="hud-pill-btn" id="btn-hud-pause" type="button">MENU</button>
          </div>
        </div>
      </div>

      <div id="world-markers-layer"></div>
      <canvas id="radial-fx-canvas" width="480" height="480"></canvas>

      <div class="crosshair" id="hud-crosshair">
        <div class="ch-tick ch-top"></div>
        <div class="ch-tick ch-bot"></div>
        <div class="ch-tick ch-left"></div>
        <div class="ch-tick ch-right"></div>
        <div class="ch-tick ch-dot"></div>
      </div>

      <div class="hitmarker" id="hud-hitmarker">
        <div class="hm-arm hm-tl"></div>
        <div class="hm-arm hm-tr"></div>
        <div class="hm-arm hm-bl"></div>
        <div class="hm-arm hm-br"></div>
      </div>

      <svg class="xr9-charge-ring hidden" id="hud-xr9-ring" viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="20" fill="none" stroke="rgba(79,200,240,0.22)" stroke-width="2.5"></circle>
        <circle id="hud-xr9-circle" cx="24" cy="24" r="20" fill="none" stroke="#5ce0ff" stroke-width="3" stroke-linecap="round" stroke-dasharray="${XR9_CIRCUMFERENCE.toFixed(2)}" stroke-dashoffset="${XR9_CIRCUMFERENCE.toFixed(2)}"></circle>
      </svg>

      <div class="action-ring-wrap hidden" id="hud-action-wrap">
        <svg class="action-ring-svg" viewBox="0 0 32 32">
          <circle cx="16" cy="16" r="13" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="3"></circle>
          <circle id="hud-action-circle" cx="16" cy="16" r="13" fill="none" stroke="#f4ad54" stroke-width="3" stroke-linecap="round" stroke-dasharray="${ACTION_CIRCUMFERENCE.toFixed(2)}" stroke-dashoffset="${ACTION_CIRCUMFERENCE.toFixed(2)}"></circle>
        </svg>
        <div style="display:flex; flex-direction:column; gap:1px;">
          <span class="mono" id="hud-action-label" style="font-size:10px; font-weight:700; color:#fff;">CHANNELING</span>
          <span class="mono" id="hud-action-time" style="font-size:9px; color:var(--amber-bright);">0.0s</span>
        </div>
      </div>

      <div id="loot-strip" class="hidden">
        <div class="loot-strip-head">
          <span class="panel-title" id="loot-strip-title" style="font-size:12px;">CONTAINER</span>
          <div style="display:flex; gap:5px;">
            <button class="hud-pill-btn accent-emerald" id="btn-loot-all" type="button">TAKE ALL</button>
            <button class="hud-pill-btn" id="btn-loot-close" type="button">CLOSE</button>
          </div>
        </div>
        <div id="loot-search-wrap" class="hidden" style="display:flex; align-items:center; gap:8px;">
          <div class="bar-track" style="flex:1; height:6px;"><div class="bar-fill" id="loot-search-fill" style="background:var(--amber-bright); width:0%;"></div></div>
          <span class="mono" id="loot-search-pct" style="font-size:9.5px; color:var(--amber-bright);">SEARCHING 0%</span>
        </div>
        <div class="loot-strip-items" id="loot-strip-items"></div>
      </div>

      <div class="hud-bottom-center">
        <div class="hud-toast hidden" id="hud-toast"></div>
        <div class="radio-caption hidden" id="hud-radio-caption">
          <div class="mono" id="hud-radio-sender" style="font-size:9px; color:var(--amber-bright);"></div>
          <div id="hud-radio-text"></div>
        </div>
        <button class="interact-cta hidden" id="btn-hud-interact" type="button">
          <span><span class="kb-hint" style="opacity:0.85;">[F] </span><span id="hud-interact-main">INTERACT</span></span>
          <span class="interact-sub hidden" id="hud-interact-sub"></span>
        </button>
        <div class="hud-utility-belt" id="hud-utility-belt">
          <button class="util-chip" id="util-med" type="button"><span class="kb-hint">H</span><span>MED</span><span class="util-count" id="cnt-med">0</span></button>
          <button class="util-chip" id="util-plate" type="button"><span class="kb-hint">V</span><span>PLATE</span><span class="util-count" id="cnt-plate">0</span></button>
          <button class="util-chip" id="util-flare" type="button"><span class="kb-hint">G</span><span>FLR</span><span class="util-count" id="cnt-flare">0</span></button>
          <button class="util-chip" id="util-emp" type="button"><span class="kb-hint">T</span><span>EMP</span><span class="util-count" id="cnt-emp">0</span></button>
          <button class="util-chip hidden" id="util-suture" type="button"><span class="kb-hint">7</span><span>SUT</span><span class="util-count" id="cnt-suture">0</span></button>
          <button class="util-chip hidden" id="util-ammo" type="button"><span class="kb-hint">6</span><span>AMMO</span><span class="util-count" id="cnt-ammo">0</span></button>
        </div>
        <div class="weapon-strip">
          <strong id="hud-wep-name" style="font-family:var(--font-display); letter-spacing:0.06em; font-size:12px;">K-47</strong>
          <span class="mono" id="hud-ammo-txt" style="color:var(--amber-bright); font-weight:700;">30 / 120</span>
          <span class="mono" id="hud-wep-sec" style="color:var(--text-muted); font-size:9.5px;"></span>
          <span class="mono" id="hud-stance-txt" style="color:var(--text-soft); font-size:9.5px;">STAND</span>
          <div class="weapon-reload-bar" id="hud-reload-bar"></div>
        </div>
      </div>

      <div id="touch-overlay" class="hidden">
        <div class="joy-hint" id="joy-hint">MOVE</div>
        <div class="joy-base hidden" id="joy-base">
          <div class="joy-sprint-tag hidden" id="joy-sprint-tag">SPRINT LOCK</div>
          <div class="joy-knob" id="joy-knob"></div>
        </div>
        <div class="touch-right-arc">
          <button class="t-btn" id="t-swap" type="button">SWAP</button>
          <button class="t-btn" id="t-reload" type="button">RLD</button>
          <button class="t-btn" id="t-ads" type="button">ADS</button>
          <button class="t-btn" id="t-crouch" type="button">CRCH</button>
          <button class="t-btn" id="t-roll" type="button">ROLL</button>
          <button class="t-btn" id="t-fire" type="button">FIRE</button>
        </div>
      </div>

      <div class="modal-backdrop hidden" id="bag-modal">
        <div class="bag-card">
          <div class="panel-head">
            <span class="panel-title">FIELD BACKPACK & TITANIUM LOCKBOX</span>
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="mono" id="bag-weight-hdr" style="font-size:10.5px; color:var(--amber-bright);">0.0 / 14 kg</span>
              <button class="hud-pill-btn" id="btn-close-bag" type="button">CLOSE<span class="kb-hint"> [ESC]</span></button>
            </div>
          </div>
          <div class="bag-scroll">
            <div class="panel-box" style="padding:8px 10px;">
              <div class="panel-title">BACKPACK HAUL</div>
              <div id="bag-items-list" style="display:flex; flex-direction:column; gap:5px;"></div>
            </div>
            <div class="panel-box" style="padding:8px 10px;">
              <div class="panel-title" id="bag-lockbox-title" style="color:var(--cyan);">TITANIUM SAFE LOCKBOX</div>
              <div id="bag-lockbox-list" style="display:flex; flex-direction:column; gap:5px;"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-backdrop hidden" id="tactical-map-modal">
        <div class="tactical-map-card">
          <div class="panel-head">
            <span class="panel-title" id="map-sector-title">SECTOR TACTICAL MAP</span>
            <button class="hud-pill-btn" id="btn-close-map" type="button">CLOSE<span class="kb-hint"> [M]</span></button>
          </div>
          <div class="tactical-map-layout">
            <div class="tactical-map-canvas-wrap">
              <canvas id="tactical-map-canvas" width="540" height="540"></canvas>
            </div>
            <div class="tactical-map-side">
              <div style="display:flex; flex-direction:column; gap:7px;">
                <div class="mono" style="font-size:10px; color:var(--cyan);">
                  TAP OR CLICK MAP TO PIN CUSTOM WAYPOINT
                </div>
                <div class="map-legend-grid">
                  <div><span class="legend-dot" style="background:#ffffff;"></span>YOU / FOV</div>
                  <div><span class="legend-dot" style="background:#38c97a;"></span>EXTRACT</div>
                  <div><span class="legend-dot" style="background:#4fc8f0;"></span>OBJECTIVE</div>
                  <div><span class="legend-dot" style="background:#6eb6ff;"></span>WAYPOINT</div>
                  <div><span class="legend-dot" style="background:#ff9c38;"></span>HARVESTER</div>
                  <div><span class="legend-dot" style="background:#ff5a32;"></span>STALKER</div>
                  <div><span class="legend-dot" style="background:#d63c31;"></span>IRON CHOIR</div>
                  <div><span class="legend-dot" style="background:#c4a472;"></span>ASH-RUNNER</div>
                  <div><span class="legend-dot" style="background:#ffb74a;"></span>SUPPLY POD</div>
                  <div><span class="legend-dot" style="background:#6be2ff;"></span>ROOF SHELTER</div>
                </div>
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; border-top:1px solid rgba(255,255,255,0.08); padding-top:7px;">
                <div class="mono" id="map-waypoint-txt" style="font-size:10px; color:var(--text-soft);">WAYPOINT: NONE SET</div>
                <button class="hud-pill-btn accent-cyan" id="btn-clear-waypoint" type="button" disabled>CLEAR WAYPOINT</button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-backdrop hidden" id="pause-modal">
        <div class="pause-card">
          <div class="panel-head">
            <span class="panel-title">TACTICAL PAUSE</span>
            <button class="hud-pill-btn" id="btn-resume-top" type="button">RESUME<span class="kb-hint"> [ESC]</span></button>
          </div>
          <div class="item-row">
            <div>
              <strong id="pause-sector-name">SECTOR</strong>
              <div class="meta" id="pause-obj-text">Objective in progress</div>
            </div>
            <span class="mono" id="pause-raid-timer" style="color:var(--amber-bright);">00:00</span>
          </div>
          <div style="display:flex; flex-direction:column; gap:8px; margin-top:2px;">
            <button class="btn-tactical primary" id="btn-resume-raid" type="button">RESUME COMBAT</button>
            <button class="btn-tactical" id="btn-pause-settings" type="button">SETTINGS & CONTROLS</button>
            <button class="btn-tactical danger" id="btn-abort-raid" type="button">ABORT TO STATION 14 (KIA)</button>
          </div>
        </div>
      </div>
    `;

    // Cache canvases
    this.compassCanvas = this.el.querySelector('#compass-canvas')!;
    this.compassCtx = this.compassCanvas.getContext('2d')!;
    this.radarCanvas = this.el.querySelector('#radar-canvas')!;
    this.radarCtx = this.radarCanvas.getContext('2d')!;
    this.mapCanvas = this.el.querySelector('#tactical-map-canvas')!;
    this.mapCtx = this.mapCanvas.getContext('2d')!;
    this.radialCanvas = this.el.querySelector('#radial-fx-canvas')!;
    this.radialCtx = this.radialCanvas.getContext('2d')!;

    // Cache vitals
    this.elHpTxt = this.el.querySelector('#hud-hp-txt')!;
    this.elHpBar = this.el.querySelector('#hud-hp-bar')!;
    this.elArmTxt = this.el.querySelector('#hud-arm-txt')!;
    this.elArmBar = this.el.querySelector('#hud-arm-bar')!;
    this.elRaidTimer = this.el.querySelector('#hud-raid-timer')!;
    this.elStamBar = this.el.querySelector('#hud-stam-bar')!;
    this.elWeightTxt = this.el.querySelector('#hud-weight-txt')!;
    this.elBleedTag = this.el.querySelector('#tag-bleed')!;
    this.elTraumaTag = this.el.querySelector('#tag-trauma')!;
    this.elAdrenTag = this.el.querySelector('#tag-adren')!;
    this.elCoverTag = this.el.querySelector('#tag-cover')!;
    this.elRoofTag = this.el.querySelector('#tag-roof')!;
    this.elOverweightTag = this.el.querySelector('#tag-overweight')!;

    // Cache top-center
    this.elObjStrip = this.el.querySelector('#hud-obj-strip')!;
    this.elObjText = this.el.querySelector('#hud-obj-text')!;
    this.elObjProg = this.el.querySelector('#hud-obj-prog')!;
    this.elPoiBanner = this.el.querySelector('#hud-poi-banner')!;
    this.elSweepBanner = this.el.querySelector('#hud-sweep-banner')!;
    this.elExtractBanner = this.el.querySelector('#hud-extract-banner')!;
    this.elAlertBanner = this.el.querySelector('#hud-alert-banner')!;
    this.elTutorialBanner = this.el.querySelector('#hud-tutorial-banner')!;
    this.elBossBar = this.el.querySelector('#hud-boss-bar')!;
    this.elBossName = this.el.querySelector('#hud-boss-name')!;
    this.elBossPhase = this.el.querySelector('#hud-boss-phase')!;
    this.elBossHp = this.el.querySelector('#hud-boss-hp')!;
    this.elBossFill = this.el.querySelector('#hud-boss-fill')!;

    // Cache reticle & action
    this.elCrosshair = this.el.querySelector('#hud-crosshair')!;
    this.elHitmarker = this.el.querySelector('#hud-hitmarker')!;
    this.elXr9Svg = this.el.querySelector('#hud-xr9-ring')!;
    this.elXr9Circle = this.el.querySelector('#hud-xr9-circle')!;
    this.elActionWrap = this.el.querySelector('#hud-action-wrap')!;
    this.elActionCircle = this.el.querySelector('#hud-action-circle')!;
    this.elActionLabel = this.el.querySelector('#hud-action-label')!;
    this.elActionTime = this.el.querySelector('#hud-action-time')!;

    // Cache bottom-center
    this.elToast = this.el.querySelector('#hud-toast')!;
    this.elRadioWrap = this.el.querySelector('#hud-radio-caption')!;
    this.elRadioSender = this.el.querySelector('#hud-radio-sender')!;
    this.elRadioText = this.el.querySelector('#hud-radio-text')!;
    this.elInteractBtn = this.el.querySelector('#btn-hud-interact')!;
    this.elInteractMain = this.el.querySelector('#hud-interact-main')!;
    this.elInteractSub = this.el.querySelector('#hud-interact-sub')!;
    this.elWepName = this.el.querySelector('#hud-wep-name')!;
    this.elWepSec = this.el.querySelector('#hud-wep-sec')!;
    this.elAmmoTxt = this.el.querySelector('#hud-ammo-txt')!;
    this.elStanceTxt = this.el.querySelector('#hud-stance-txt')!;
    this.elReloadBar = this.el.querySelector('#hud-reload-bar')!;

    // Utility belt
    this.btnUtilMed = this.el.querySelector('#util-med')!;
    this.elCntMed = this.el.querySelector('#cnt-med')!;
    this.btnUtilPlate = this.el.querySelector('#util-plate')!;
    this.elCntPlate = this.el.querySelector('#cnt-plate')!;
    this.btnUtilFlare = this.el.querySelector('#util-flare')!;
    this.elCntFlare = this.el.querySelector('#cnt-flare')!;
    this.btnUtilEmp = this.el.querySelector('#util-emp')!;
    this.elCntEmp = this.el.querySelector('#cnt-emp')!;
    this.btnUtilSuture = this.el.querySelector('#util-suture')!;
    this.elCntSuture = this.el.querySelector('#cnt-suture')!;
    this.btnUtilAmmo = this.el.querySelector('#util-ammo')!;
    this.elCntAmmo = this.el.querySelector('#cnt-ammo')!;

    // Touch controls
    this.touchOverlay = this.el.querySelector('#touch-overlay')!;
    this.joyBase = this.el.querySelector('#joy-base')!;
    this.joyKnob = this.el.querySelector('#joy-knob')!;
    this.joySprintTag = this.el.querySelector('#joy-sprint-tag')!;
    this.joyHint = this.el.querySelector('#joy-hint')!;
    this.btnTouchAds = this.el.querySelector('#t-ads')!;
    this.btnTouchCrouch = this.el.querySelector('#t-crouch')!;
    this.btnTouchReload = this.el.querySelector('#t-reload')!;

    // Quick-Loot strip
    this.elLootStrip = this.el.querySelector('#loot-strip')!;
    this.elLootTitle = this.el.querySelector('#loot-strip-title')!;
    this.elLootSearchWrap = this.el.querySelector('#loot-search-wrap')!;
    this.elLootSearchFill = this.el.querySelector('#loot-search-fill')!;
    this.elLootSearchPct = this.el.querySelector('#loot-search-pct')!;
    this.elLootItems = this.el.querySelector('#loot-strip-items')!;

    // Modals
    this.elBagModal = this.el.querySelector('#bag-modal')!;
    this.elBagWeight = this.el.querySelector('#bag-weight-hdr')!;
    this.elBagList = this.el.querySelector('#bag-items-list')!;
    this.elLockboxTitle = this.el.querySelector('#bag-lockbox-title')!;
    this.elLockboxList = this.el.querySelector('#bag-lockbox-list')!;

    this.elMapModal = this.el.querySelector('#tactical-map-modal')!;
    this.elMapTitle = this.el.querySelector('#map-sector-title')!;
    this.elMapWaypointTxt = this.el.querySelector('#map-waypoint-txt')!;
    this.btnClearWaypoint = this.el.querySelector('#btn-clear-waypoint')!;

    this.elPauseModal = this.el.querySelector('#pause-modal')!;
    this.elPauseSector = this.el.querySelector('#pause-sector-name')!;
    this.elPauseTimer = this.el.querySelector('#pause-raid-timer')!;
    this.elPauseObj = this.el.querySelector('#pause-obj-text')!;

    this.initMarkerPool();
    this.bindEvents();
  }

  private initMarkerPool(): void {
    const layer = this.el.querySelector('#world-markers-layer') as HTMLDivElement;
    for (let i = 0; i < MARKER_POOL_SIZE; i++) {
      const root = document.createElement('div');
      root.className = 'world-marker hidden';
      const icon = document.createElement('span');
      icon.className = 'wm-icon';
      const meta = document.createElement('span');
      meta.className = 'wm-meta';
      root.appendChild(icon);
      root.appendChild(meta);
      layer.appendChild(root);
      this.markerPool.push({
        root,
        icon,
        meta,
        visible: false,
        kind: '',
        metaText: '',
      });
    }
  }

  private bindEvents(): void {
    // Floating joystick visual callback (includes 6th arg sprintLocked)
    inputManager.setCallbacks(
      (active, ox, oy, dx, dy, sprintLocked) => {
        if (active) {
          this.joyBase.classList.remove('hidden');
          this.joyHint.classList.add('hidden');
          this.joyBase.style.left = `${ox}px`;
          this.joyBase.style.top = `${oy}px`;
          this.joyKnob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
          const locked = Boolean(sprintLocked);
          this.joyBase.classList.toggle('sprint-locked', locked);
          this.joySprintTag.classList.toggle('hidden', !locked);
        } else {
          this.joyBase.classList.add('hidden');
          this.joyBase.classList.remove('sprint-locked');
          this.joySprintTag.classList.add('hidden');
          this.joyHint.classList.remove('hidden');
        }
      },
      (visible) => {
        this.touchOverlay.classList.toggle('hidden', !visible);
        this.callbacks.onTouchVisibilityChange?.(visible);
      }
    );

    const bindTouch = (sel: string, act: Parameters<typeof inputManager.bindTouchButton>[1]) => {
      const el = this.el.querySelector(sel) as HTMLElement | null;
      if (el) inputManager.bindTouchButton(el, act);
    };

    bindTouch('#t-fire', 'fire');
    bindTouch('#t-ads', 'ads');
    bindTouch('#t-crouch', 'crouch');
    bindTouch('#t-roll', 'roll');
    bindTouch('#t-reload', 'reload');
    bindTouch('#t-swap', 'swap');

    // Unified Context Interact CTA works identically on touch tap & desktop click
    inputManager.bindTouchButton(this.elInteractBtn, 'interact');

    // Bottom utility belt chips call frozen RaidManager.triggerQuickUse
    const bindUtil = (
      btn: HTMLButtonElement,
      kind: 'med' | 'plate' | 'suture' | 'ammo' | 'flare' | 'emp'
    ) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!this.activeRaid || this.hasBlockingModal()) return;
        inputManager.haptic('light');
        this.activeRaid.triggerQuickUse(kind);
      });
    };
    bindUtil(this.btnUtilMed, 'med');
    bindUtil(this.btnUtilPlate, 'plate');
    bindUtil(this.btnUtilFlare, 'flare');
    bindUtil(this.btnUtilEmp, 'emp');
    bindUtil(this.btnUtilSuture, 'suture');
    bindUtil(this.btnUtilAmmo, 'ammo');

    // Top-right radar & HUD pills
    this.radarCanvas.addEventListener('click', () => this.toggleMap());
    this.el.querySelector('#btn-hud-map')?.addEventListener('click', () => this.toggleMap());
    this.el.querySelector('#btn-close-map')?.addEventListener('click', () => this.closeMap());
    this.el.querySelector('#btn-hud-bag')?.addEventListener('click', () => this.toggleBag());
    this.el.querySelector('#btn-close-bag')?.addEventListener('click', () => this.closeBag());
    this.el.querySelector('#btn-hud-pause')?.addEventListener('click', () => this.togglePause());

    // Backdrop click closes Bag / Map cleanly
    this.elBagModal.addEventListener('click', (e) => {
      if (e.target === this.elBagModal) this.closeBag();
    });
    this.elMapModal.addEventListener('click', (e) => {
      if (e.target === this.elMapModal) this.closeMap();
    });

    // Quick-Loot strip actions
    this.el.querySelector('#btn-loot-all')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audioManager.playSfx('ui_click', 0.65);
      this.activeRaid?.takeAllLoot();
    });
    this.el.querySelector('#btn-loot-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      audioManager.playSfx('ui_click', 0.65);
      this.activeRaid?.closeLootDrawer();
    });
    this.elLootItems.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest('button[data-loot-act]') as HTMLButtonElement | null;
      if (!target || !this.activeRaid) return;
      e.stopPropagation();
      const act = target.getAttribute('data-loot-act');
      const idx = Number(target.getAttribute('data-idx'));
      audioManager.playSfx('ui_click', 0.6);
      if (act === 'take') this.activeRaid.takeLootItem(idx);
      else if (act === 'safe') this.activeRaid.takeLootToLockbox(idx);
      else if (act === 'use') this.activeRaid.useLootItemImmediately(idx);
    });

    // Bag modal delegated item actions
    this.elBagList.addEventListener('click', (e) => {
      const target = (e.target as HTMLElement).closest('button[data-bag-act]') as HTMLButtonElement | null;
      if (!target || !this.activeRaid) return;
      const act = target.getAttribute('data-bag-act');
      const idx = Number(target.getAttribute('data-idx'));
      audioManager.playSfx('ui_click', 0.6);
      if (act === 'use') this.activeRaid.useBagItem(idx);
      else if (act === 'safe') this.activeRaid.moveBagItemToLockbox(idx);
      else if (act === 'drop') this.activeRaid.dropBagItem(idx);
    });

    // Tactical Map Tap/Click-to-Pin Custom Waypoint
    this.mapCanvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.activeRaid || !this.lastSnap) return;
      const rect = this.mapCanvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const u = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
      const v = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
      const wx = (u - 0.5) * this.lastSnap.mapSize;
      const wz = (v - 0.5) * this.lastSnap.mapSize;
      audioManager.playSfx('ui_click', 0.7);
      this.activeRaid.setCustomWaypoint(wx, wz);
    });

    this.btnClearWaypoint.addEventListener('click', () => {
      audioManager.playSfx('ui_click', 0.65);
      this.activeRaid?.clearCustomWaypoint();
    });

    // Pause Modal actions
    const resume = () => this.setPauseVisible(false, false);
    this.el.querySelector('#btn-resume-top')?.addEventListener('click', resume);
    this.el.querySelector('#btn-resume-raid')?.addEventListener('click', resume);
    this.el.querySelector('#btn-pause-settings')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.callbacks.onOpenSettings();
    });
    this.el.querySelector('#btn-abort-raid')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      const isPrologue = this.lastSnap?.chapterId === 'prologue';
      this.callbacks.onRequestConfirm({
        title: 'ABORT RAID & SIGNAL KIA?',
        message: isPrologue
          ? 'Aborting the Prologue returns you to Station 14 immediately. Your Prologue starter kit is protected, and Lockbox items stay safe.'
          : 'Aborting counts as KIA: you will lose your unsecured backpack haul, primary weapon, and armor rig. Items sealed in your Titanium Lockbox are preserved.',
        confirmLabel: 'ABORT TO STATION 14',
        danger: true,
        onConfirm: () => {
          // Never flash inputManager active before aborting (fixes P1-7)
          this.showPauseModal = false;
          this.elPauseModal.classList.add('hidden');
          this.activeRaid?.setModalBlocking(true);
          this.activeRaid?.abortRaid();
        },
      });
    });
  }

  private hasBlockingModal(): boolean {
    return this.showBagModal || this.showMapModal || this.showPauseModal || this.externalModalOpen;
  }

  private syncModalBlocking(): void {
    this.activeRaid?.setModalBlocking(this.hasBlockingModal());
  }

  setExternalModalOpen(open: boolean): void {
    this.externalModalOpen = open;
    this.syncModalBlocking();
  }

  resetForRaid(): void {
    this.showBagModal = false;
    this.showMapModal = false;
    this.showPauseModal = false;
    this.externalModalOpen = false;
    this.lastSnap = null;
    this.lastPoiName = '';
    this.poiHideAtMs = 0;
    this.poiVisible = false;

    this.elBagModal.classList.add('hidden');
    this.elMapModal.classList.add('hidden');
    this.elPauseModal.classList.add('hidden');
    this.elLootStrip.classList.add('hidden');
    this.elPoiBanner.classList.add('hidden');
    this.elSweepBanner.classList.add('hidden');
    this.elExtractBanner.classList.add('hidden');
    this.elAlertBanner.classList.add('hidden');
    this.elBossBar.classList.add('hidden');
    this.elTutorialBanner.classList.add('hidden');
    this.elActionWrap.classList.add('hidden');
    this.elRadioWrap.classList.add('hidden');
    this.elToast.classList.add('hidden');
    this.elInteractBtn.classList.add('hidden');
    this.elXr9Svg.classList.add('hidden');
    this.elHitmarker.style.opacity = '0';

    this.elBleedTag.classList.add('hidden');
    this.elTraumaTag.classList.add('hidden');
    this.elAdrenTag.classList.add('hidden');
    this.elCoverTag.classList.add('hidden');
    this.elRoofTag.classList.add('hidden');
    this.elOverweightTag.classList.add('hidden');

    for (const m of this.markerPool) {
      m.visible = false;
      m.kind = '';
      m.metaText = '';
      m.root.classList.add('hidden');
    }

    this.compassCtx.clearRect(0, 0, this.compassCanvas.width, this.compassCanvas.height);
    this.radarCtx.clearRect(0, 0, this.radarCanvas.width, this.radarCanvas.height);
    this.mapCtx.clearRect(0, 0, this.mapCanvas.width, this.mapCanvas.height);
    this.radialCtx.clearRect(0, 0, this.radialCanvas.width, this.radialCanvas.height);
    this.radialHadContent = false;

    this.prev = {
      hpKey: '',
      armKey: '',
      raidSec: -1,
      stamPct: -1,
      stamExhausted: false,
      weightKey: '',
      bleeding: -1,
      legTrauma: false,
      adren: false,
      inCover: false,
      underRoof: false,
      overweight: false,
      objKey: '',
      objComplete: false,
      sweepKey: '',
      extractKey: '',
      alertKey: '',
      bossKey: '',
      tutorialText: '',
      xhairGap: '',
      isAds: false,
      hitKey: '',
      chargePct: -1,
      actionKey: '',
      toastText: '',
      radioKey: '',
      interactKey: '',
      wepKey: '',
      ammoKey: '',
      reloadPct: -1,
      stanceKey: '',
      countsKey: '',
      medUrgent: false,
      plateUrgent: false,
      lootSig: '',
      lootOpen: false,
      bagSig: '',
      waypointKey: '',
      compassHeadingQ: -9999,
      compassBlipsSig: '',
      mapTitle: '',
    };
  }

  attachRaid(raid: RaidManager): void {
    this.activeRaid = raid;
    this.resetForRaid();
    this.el.classList.remove('hidden');
    this.touchOverlay.classList.toggle('hidden', !inputManager.shouldShowTouchControls());
  }

  detachRaid(): void {
    this.activeRaid = null;
    this.resetForRaid();
    this.el.classList.add('hidden');
  }

  // Modal mutual exclusion (P0-8)
  private closeBag(): void {
    if (!this.showBagModal) return;
    this.showBagModal = false;
    this.elBagModal.classList.add('hidden');
    this.syncModalBlocking();
  }

  private closeMap(): void {
    if (!this.showMapModal) return;
    this.showMapModal = false;
    this.elMapModal.classList.add('hidden');
    this.syncModalBlocking();
  }

  toggleBag(): void {
    if (!this.activeRaid) return;
    audioManager.playSfx('ui_click', 0.65);
    if (this.showBagModal) {
      this.closeBag();
      return;
    }
    this.closeMap();
    if (this.showPauseModal) this.setPauseVisible(false, false);
    this.showBagModal = true;
    this.elBagModal.classList.remove('hidden');
    this.prev.bagSig = '';
    this.syncModalBlocking();
    if (this.lastSnap) this.renderBagModal(this.lastSnap);
  }

  toggleMap(): void {
    if (!this.activeRaid) return;
    audioManager.playSfx('ui_click', 0.65);
    if (this.showMapModal) {
      this.closeMap();
      return;
    }
    this.closeBag();
    if (this.showPauseModal) this.setPauseVisible(false, false);
    if (this.lastSnap?.lootDrawer) this.activeRaid.closeLootDrawer();
    this.showMapModal = true;
    this.elMapModal.classList.remove('hidden');
    this.syncModalBlocking();
    if (this.lastSnap) this.drawFullMap(this.lastSnap);
  }

  togglePause(): void {
    if (!this.activeRaid) return;
    this.setPauseVisible(!this.showPauseModal, false);
  }

  setPauseVisible(visible: boolean, fromRaidCallback: boolean): void {
    if (!this.activeRaid) return;
    if (this.showPauseModal === visible) {
      if (!fromRaidCallback) this.syncModalBlocking();
      return;
    }
    if (visible) {
      this.closeBag();
      this.closeMap();
      if (this.lastSnap?.lootDrawer) this.activeRaid.closeLootDrawer();
    }
    this.showPauseModal = visible;
    this.elPauseModal.classList.toggle('hidden', !visible);
    if (visible && this.lastSnap) {
      this.updatePauseCardInfo(this.lastSnap);
    }
    if (!fromRaidCallback) {
      this.activeRaid.setPaused(visible);
    }
    this.syncModalBlocking();
  }

  private updatePauseCardInfo(snap: RaidHudSnapshot): void {
    this.elPauseSector.textContent = `${snap.chapterTitle.toUpperCase()}${snap.blackoutMode ? ' // BLACKOUT' : ''}`;
    const mins = String(Math.floor(snap.raidTimeSec / 60)).padStart(2, '0');
    const secs = String(Math.floor(snap.raidTimeSec % 60)).padStart(2, '0');
    this.elPauseTimer.textContent = `${mins}:${secs}`;
    this.elPauseObj.textContent = snap.objectiveComplete
      ? `✓ ${snap.objectiveText} — READY TO EXTRACT`
      : `${snap.objectiveText} (${snap.objectiveProgress})`;
  }

  handleKeyboardToggles(e: KeyboardEvent): void {
    if (!this.activeRaid || this.el.classList.contains('hidden')) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.code === 'Escape') {
      e.preventDefault();
      if (this.showMapModal) {
        this.closeMap();
      } else if (this.showBagModal) {
        this.closeBag();
      } else if (this.lastSnap?.lootDrawer) {
        this.activeRaid.closeLootDrawer();
      } else {
        this.togglePause();
      }
      return;
    }

    if (inEditable || this.externalModalOpen) return;

    if (e.code === 'KeyM' || e.code === 'Tab') {
      e.preventDefault();
      this.toggleMap();
    } else if (e.code === 'KeyI' || e.code === 'KeyB') {
      e.preventDefault();
      this.toggleBag();
    }
  }

  // ==========================================================================
  // PER-FRAME DIRTY-CHECKED UPDATE (ZERO DOM THRASHING — P2-1)
  // ==========================================================================
  update(snap: RaidHudSnapshot): void {
    this.lastSnap = snap;
    const now = performance.now();

    // 1. Vitals & Status Badges
    const hpR = Math.ceil(snap.hp);
    const maxHpR = Math.max(1, Math.round(snap.maxHp));
    const hpKey = `${hpR}/${maxHpR}`;
    if (hpKey !== this.prev.hpKey) {
      this.prev.hpKey = hpKey;
      this.elHpTxt.textContent = `HP ${hpKey}`;
      this.elHpBar.style.width = `${Math.max(0, Math.min(100, (snap.hp / maxHpR) * 100)).toFixed(1)}%`;
    }

    const armR = Math.ceil(snap.armor);
    const maxArmR = Math.round(snap.maxArmor);
    const armKey = `${armR}/${maxArmR}`;
    if (armKey !== this.prev.armKey) {
      this.prev.armKey = armKey;
      this.elArmTxt.textContent = maxArmR > 0 ? `ARM ${armKey}` : 'NO ARMOR';
      this.elArmBar.style.width =
        maxArmR > 0 ? `${Math.max(0, Math.min(100, (snap.armor / maxArmR) * 100)).toFixed(1)}%` : '0%';
    }

    const raidSec = Math.floor(Math.max(0, snap.raidTimeSec));
    if (raidSec !== this.prev.raidSec) {
      this.prev.raidSec = raidSec;
      const m = String(Math.floor(raidSec / 60)).padStart(2, '0');
      const s = String(raidSec % 60).padStart(2, '0');
      this.elRaidTimer.textContent = `${m}:${s}`;
    }

    const stamPct = Math.round(Math.max(0, Math.min(100, (snap.stamina / Math.max(1, snap.maxStamina)) * 100)));
    if (stamPct !== this.prev.stamPct) {
      this.prev.stamPct = stamPct;
      this.elStamBar.style.width = `${stamPct}%`;
    }
    if (snap.staminaExhausted !== this.prev.stamExhausted) {
      this.prev.stamExhausted = snap.staminaExhausted;
      this.elStamBar.classList.toggle('exhausted', snap.staminaExhausted);
    }

    const weightKey = `${snap.weightKg.toFixed(1)}/${snap.maxWeightKg.toFixed(0)}kg|${snap.encumbranceTier}`;
    if (weightKey !== this.prev.weightKey) {
      this.prev.weightKey = weightKey;
      this.elWeightTxt.textContent = `${snap.weightKg.toFixed(1)}/${snap.maxWeightKg.toFixed(0)}kg`;
      this.elWeightTxt.style.color =
        snap.encumbranceTier === 'overburdened'
          ? '#ff7d47'
          : snap.encumbranceTier === 'loaded'
          ? '#f4ad54'
          : 'var(--text-soft)';
    }

    if (snap.bleeding !== this.prev.bleeding) {
      this.prev.bleeding = snap.bleeding;
      if (snap.bleeding === 0) {
        this.elBleedTag.classList.add('hidden');
      } else {
        this.elBleedTag.classList.remove('hidden');
        this.elBleedTag.className = `status-tag ${snap.bleeding === 2 ? 'bleed-heavy' : 'bleed-light'}`;
        this.elBleedTag.textContent = snap.bleeding === 2 ? 'HEAVY BLEED' : 'BLEED';
      }
    }
    if (snap.legTrauma !== this.prev.legTrauma) {
      this.prev.legTrauma = snap.legTrauma;
      this.elTraumaTag.classList.toggle('hidden', !snap.legTrauma);
    }
    if (snap.adrenalineActive !== this.prev.adren) {
      this.prev.adren = snap.adrenalineActive;
      this.elAdrenTag.classList.toggle('hidden', !snap.adrenalineActive);
    }
    if (snap.inCover !== this.prev.inCover) {
      this.prev.inCover = snap.inCover;
      this.elCoverTag.classList.toggle('hidden', !snap.inCover);
      this.btnTouchCrouch.classList.toggle('in-cover', snap.inCover);
    }
    if (snap.underRoof !== this.prev.underRoof) {
      this.prev.underRoof = snap.underRoof;
      this.elRoofTag.classList.toggle('hidden', !snap.underRoof);
    }
    const isOver = snap.encumbranceTier === 'overburdened';
    if (isOver !== this.prev.overweight) {
      this.prev.overweight = isOver;
      this.elOverweightTag.classList.toggle('hidden', !isOver);
    }

    // 2. Objective, POI Banner, Thermal Sweep, Extract & Alerts
    const objKey = `${snap.objectiveText}|${snap.objectiveProgress}|${snap.objectiveComplete}`;
    if (objKey !== this.prev.objKey) {
      this.prev.objKey = objKey;
      this.elObjText.textContent = `${snap.objectiveComplete ? '✓' : '▸'} ${snap.objectiveText}`;
      this.elObjProg.textContent = snap.objectiveProgress;
      this.elObjStrip.classList.toggle('complete', snap.objectiveComplete);
    }

    if (snap.poiName && snap.poiName !== this.lastPoiName) {
      this.lastPoiName = snap.poiName;
      this.elPoiBanner.textContent = `SECTOR // ${snap.poiName}`;
      this.elPoiBanner.classList.remove('hidden');
      this.elPoiBanner.style.opacity = '1';
      this.poiVisible = true;
      this.poiHideAtMs = now + 2800;
    } else if (this.poiVisible && now >= this.poiHideAtMs) {
      this.poiVisible = false;
      this.elPoiBanner.style.opacity = '0';
      this.elPoiBanner.classList.add('hidden');
    }

    // Thermal Sweep Alert
    let sweepKey = '';
    if (snap.thermalSweepActive) {
      sweepKey = snap.underRoof ? 'active_safe' : 'active_danger';
    } else if (snap.thermalSweepCountdown > 0) {
      sweepKey = `warn_${Math.ceil(snap.thermalSweepCountdown)}_${snap.underRoof ? 1 : 0}`;
    }
    if (sweepKey !== this.prev.sweepKey) {
      this.prev.sweepKey = sweepKey;
      if (!sweepKey) {
        this.elSweepBanner.classList.add('hidden');
      } else {
        this.elSweepBanner.classList.remove('hidden');
        if (snap.underRoof) {
          this.elSweepBanner.className = 'hud-sweep-banner safe';
          this.elSweepBanner.textContent = snap.thermalSweepActive
            ? '✓ THERMAL SWEEP ACTIVE — UNDER ROOF COVER'
            : `✓ UNDER COVER — THERMAL SWEEP IN ${Math.ceil(snap.thermalSweepCountdown)}s`;
        } else {
          this.elSweepBanner.className = 'hud-sweep-banner danger';
          this.elSweepBanner.textContent = snap.thermalSweepActive
            ? '⚠ THERMAL SWEEP ACTIVE — SEEK HARD ROOF IMMEDIATELY!'
            : `⚠ THERMAL SWEEP IN ${Math.ceil(snap.thermalSweepCountdown)}s — SEEK ROOF`;
        }
      }
    }

    // Extraction / Winch Hijack Alert
    let extractKey = '';
    if (snap.extractActive) {
      extractKey = `${snap.extractHijacked ? 'H' : 'E'}_${Math.ceil(snap.extractTimeLeft)}_${snap.extractHijackerAlive ? 1 : 0}`;
    }
    if (extractKey !== this.prev.extractKey) {
      this.prev.extractKey = extractKey;
      if (!extractKey) {
        this.elExtractBanner.classList.add('hidden');
      } else {
        this.elExtractBanner.classList.remove('hidden');
        this.elExtractBanner.classList.toggle('hijacked', snap.extractHijacked);
        if (snap.extractHijacked) {
          this.elExtractBanner.textContent = `⚠ WINCH HIJACKED (${Math.ceil(snap.extractTimeLeft)}s PAUSED)\nELIMINATE IRON CHOIR JAMMER!`;
        } else {
          this.elExtractBanner.textContent = `EXTRACTING — HOLD PERIMETER (${Math.ceil(snap.extractTimeLeft)}s)`;
        }
      }
    }

    // Harvester Beam Lock / Supply Drop Alert
    const alertKey = snap.harvesterBeamLock
      ? 'beam_lock'
      : snap.harvesterAlertLevel >= 0.65
      ? 'harv_alert'
      : snap.supplyDropActive
      ? 'supply_drop'
      : '';
    if (alertKey !== this.prev.alertKey) {
      this.prev.alertKey = alertKey;
      if (!alertKey) {
        this.elAlertBanner.classList.add('hidden');
      } else {
        this.elAlertBanner.classList.remove('hidden');
        if (alertKey === 'beam_lock') {
          this.elAlertBanner.textContent = '⚠ HARVESTER HEAT-RAY LOCK — DIVE FOR COVER!';
          this.elAlertBanner.style.borderColor = '#ff4b3e';
        } else if (alertKey === 'harv_alert') {
          this.elAlertBanner.textContent = '⚠ TRIPOD OCULAR SWEEP TRACKING';
          this.elAlertBanner.style.borderColor = '#f4ad54';
        } else {
          this.elAlertBanner.textContent = '★ VANGUARD SUPPLY POD DEPLOYED IN SECTOR';
          this.elAlertBanner.style.borderColor = '#f4ad54';
        }
      }
    }

    // Ch4 Sovereign-01 Boss HP Bar
    const bb = snap.bossBar ?? null;
    const bossKey = bb ? `${bb.name}|${Math.ceil(bb.hp)}/${Math.round(bb.maxHp)}|${bb.phase}` : '';
    if (bossKey !== this.prev.bossKey) {
      this.prev.bossKey = bossKey;
      if (!bb) {
        this.elBossBar.classList.add('hidden');
      } else {
        this.elBossBar.classList.remove('hidden');
        this.elBossName.textContent = bb.name.toUpperCase();
        const phaseUp = (bb.phase || '').toUpperCase();
        this.elBossPhase.textContent = phaseUp;
        this.elBossPhase.classList.toggle('hidden', !phaseUp);
        const isVuln = /VENT|STUN|OPEN|VULN|EXPOS|EMP/.test(phaseUp);
        this.elBossPhase.classList.toggle('vulnerable', isVuln);
        const maxHp = Math.max(1, Math.round(bb.maxHp));
        const curHp = Math.max(0, Math.ceil(bb.hp));
        this.elBossHp.textContent = `${curHp}/${maxHp}`;
        this.elBossFill.style.width = `${Math.max(0, Math.min(100, (bb.hp / maxHp) * 100)).toFixed(1)}%`;
      }
    }

    const tutText = snap.tutorialStepText ?? '';
    if (tutText !== this.prev.tutorialText) {
      this.prev.tutorialText = tutText;
      this.elTutorialBanner.classList.toggle('hidden', !tutText);
      if (tutText) this.elTutorialBanner.textContent = tutText;
    }

    // 3. Dynamic Crosshair, Hitmarker & XR-9 Charge Ring (P0-6)
    const gapPx = Math.max(
      3,
      Math.min(34, (snap.isAds ? 3.2 : 6.4) + snap.spreadDeg * (snap.isAds ? 2.1 : 3.2))
    );
    const gapStr = `${gapPx.toFixed(1)}px`;
    if (gapStr !== this.prev.xhairGap) {
      this.prev.xhairGap = gapStr;
      this.elCrosshair.style.setProperty('--xhair-gap', gapStr);
    }
    if (snap.isAds !== this.prev.isAds) {
      this.prev.isAds = snap.isAds;
      this.elCrosshair.classList.toggle('ads', snap.isAds);
      this.btnTouchAds.classList.toggle('active', snap.isAds);
    }

    const hitAlphaQ = Math.round(snap.hitmarkerAlpha * 20) / 20;
    const hitKey = snap.hitmarkerKind !== 'none' && hitAlphaQ > 0 ? `${snap.hitmarkerKind}|${hitAlphaQ}` : '';
    if (hitKey !== this.prev.hitKey) {
      this.prev.hitKey = hitKey;
      if (!hitKey) {
        this.elHitmarker.style.opacity = '0';
      } else {
        this.elHitmarker.className = `hitmarker hm-${snap.hitmarkerKind}`;
        this.elHitmarker.style.opacity = hitAlphaQ.toFixed(2);
      }
    }

    const chargePct = Math.round(Math.max(0, Math.min(1, snap.chargeProgress)) * 100);
    if (chargePct !== this.prev.chargePct) {
      this.prev.chargePct = chargePct;
      if (chargePct <= 1) {
        this.elXr9Svg.classList.add('hidden');
      } else {
        this.elXr9Svg.classList.remove('hidden');
        this.elXr9Circle.style.strokeDashoffset = (XR9_CIRCUMFERENCE * (1 - chargePct / 100)).toFixed(2);
      }
    }

    // 4. Channeled Action Radial Ring
    const actKey = snap.action
      ? `${snap.action.kind}|${snap.action.label}|${Math.round(snap.action.progress * 100)}`
      : '';
    if (actKey !== this.prev.actionKey) {
      this.prev.actionKey = actKey;
      if (!snap.action) {
        this.elActionWrap.classList.add('hidden');
      } else {
        this.elActionWrap.classList.remove('hidden');
        const p = Math.max(0, Math.min(1, snap.action.progress));
        this.elActionCircle.style.strokeDashoffset = (ACTION_CIRCUMFERENCE * (1 - p)).toFixed(2);
        this.elActionLabel.textContent = snap.action.label.toUpperCase();
        const rem = Math.max(0, snap.action.duration * (1 - p));
        this.elActionTime.textContent = `${rem.toFixed(1)}s`;
      }
    }

    // 5. Status Toast, Radio, Unified Interact Prompt
    const toastStr = snap.statusToast ?? '';
    if (toastStr !== this.prev.toastText) {
      this.prev.toastText = toastStr;
      this.elToast.classList.toggle('hidden', !toastStr);
      if (toastStr) this.elToast.textContent = toastStr;
    }

    const radioKey = snap.radioMessage
      ? `${snap.radioMessage.sender}|${snap.radioMessage.text}|${snap.radioMessage.urgent ? 1 : 0}`
      : '';
    if (radioKey !== this.prev.radioKey) {
      this.prev.radioKey = radioKey;
      if (!snap.radioMessage) {
        this.elRadioWrap.classList.add('hidden');
      } else {
        this.elRadioWrap.classList.remove('hidden');
        this.elRadioWrap.classList.toggle('urgent', Boolean(snap.radioMessage.urgent));
        this.elRadioSender.textContent = snap.radioMessage.sender;
        this.elRadioText.textContent = snap.radioMessage.text;
      }
    }

    const ip = snap.interactPrompt;
    const interactKey = ip
      ? `${ip.kind}|${ip.id}|${ip.label}|${ip.sublabel ?? ''}|${ip.hasKeycard ? 1 : 0}|${ip.canEarlyExfil ? 1 : 0}`
      : '';
    if (interactKey !== this.prev.interactKey) {
      this.prev.interactKey = interactKey;
      if (!ip) {
        this.elInteractBtn.classList.add('hidden');
      } else {
        this.elInteractBtn.classList.remove('hidden');
        this.elInteractBtn.className = `interact-cta ${
          ip.kind === 'extract' ? 'kind-extract' : ip.kind === 'extract_conduit' ? 'kind-conduit' : ''
        }`;
        this.elInteractMain.textContent = ip.label.toUpperCase();
        const sub =
          ip.sublabel ??
          (ip.canEarlyExfil
            ? 'EARLY EXFIL AVAILABLE (OBJ INCOMPLETE)'
            : ip.requiresKeycard
            ? ip.hasKeycard
              ? 'KEYCARD READY'
              : 'KEYCARD REQUIRED / LOUD BREACH'
            : '');
        if (sub) {
          this.elInteractSub.classList.remove('hidden');
          this.elInteractSub.textContent = sub;
        } else {
          this.elInteractSub.classList.add('hidden');
        }
      }
    }

    // 6. Utility Belt & Weapon Strip
    const medTotal = snap.bandageCount + snap.medkitCount;
    const countsKey = `${medTotal}|${snap.armorPlateCount}|${snap.flareCount}|${snap.empCount}|${snap.sutureCount}|${snap.ammoTinCount}`;
    if (countsKey !== this.prev.countsKey) {
      this.prev.countsKey = countsKey;
      this.elCntMed.textContent = String(medTotal);
      this.btnUtilMed.classList.toggle('empty', medTotal <= 0);
      this.elCntPlate.textContent = String(snap.armorPlateCount);
      this.btnUtilPlate.classList.toggle('empty', snap.armorPlateCount <= 0);
      this.elCntFlare.textContent = String(snap.flareCount);
      this.btnUtilFlare.classList.toggle('empty', snap.flareCount <= 0);
      this.elCntEmp.textContent = String(snap.empCount);
      this.btnUtilEmp.classList.toggle('empty', snap.empCount <= 0);
      this.elCntSuture.textContent = String(snap.sutureCount);
      this.btnUtilSuture.classList.toggle('hidden', snap.sutureCount <= 0);
      this.elCntAmmo.textContent = String(snap.ammoTinCount);
      this.btnUtilAmmo.classList.toggle('hidden', snap.ammoTinCount <= 0);
    }

    const medUrgent = (snap.bleeding > 0 || snap.hp < snap.maxHp * 0.45) && medTotal > 0;
    if (medUrgent !== this.prev.medUrgent) {
      this.prev.medUrgent = medUrgent;
      this.btnUtilMed.classList.toggle('urgent-red', medUrgent);
    }
    const plateUrgent = snap.armorPlateCount > 0 && snap.maxArmor > 0 && snap.armor < snap.maxArmor * 0.35;
    if (plateUrgent !== this.prev.plateUrgent) {
      this.prev.plateUrgent = plateUrgent;
      this.btnUtilPlate.classList.toggle('urgent-cyan', plateUrgent);
    }

    const wepKey = `${snap.activeWeaponName}|${snap.secondaryWeaponName ?? ''}|${snap.activeSlot}`;
    if (wepKey !== this.prev.wepKey) {
      this.prev.wepKey = wepKey;
      this.elWepName.textContent = snap.activeWeaponName;
      this.elWepSec.textContent = snap.secondaryWeaponName ? `ALT: ${snap.secondaryWeaponName}` : '';
    }

    const ammoKey = snap.isReloading ? 'RELOADING' : `${snap.magAmmo}/${snap.reserveAmmo}`;
    if (ammoKey !== this.prev.ammoKey) {
      this.prev.ammoKey = ammoKey;
      this.elAmmoTxt.textContent = snap.isReloading
        ? 'RELOADING...'
        : `${snap.magAmmo} / ${snap.reserveAmmo}`;
      this.elAmmoTxt.style.color =
        !snap.isReloading && snap.magAmmo <= Math.max(2, Math.floor(snap.magSize * 0.2))
          ? '#ff6b5e'
          : 'var(--amber-bright)';
    }

    const reloadPct = snap.isReloading ? Math.round(snap.reloadProgress * 100) : 0;
    if (reloadPct !== this.prev.reloadPct) {
      this.prev.reloadPct = reloadPct;
      this.elReloadBar.style.width = `${reloadPct}%`;
      this.btnTouchReload.classList.toggle('active', snap.isReloading);
    }

    const stanceKey = `${snap.isCrouching ? 'CROUCH' : snap.isSprinting ? 'SPRINT' : 'STAND'}${
      snap.sprintLocked ? ' LOCK' : ''
    }`;
    if (stanceKey !== this.prev.stanceKey) {
      this.prev.stanceKey = stanceKey;
      this.elStanceTxt.textContent = stanceKey;
      this.btnTouchCrouch.classList.toggle('active', snap.isCrouching);
    }

    // 7. Non-blocking Quick-Loot Strip (#loot-strip)
    this.updateLootStrip(snap);

    // 8. Bag Modal (if open)
    if (this.showBagModal) {
      this.renderBagModal(snap);
    }

    // 9. Pause Modal timer update (if open)
    if (this.showPauseModal) {
      this.updatePauseCardInfo(snap);
    }

    // 10. 3D->2D World Markers, Compass, Radial Audio/Damage FX, Radar & Tactical Map
    this.updateWorldMarkers(snap);
    this.drawCompass(snap);
    this.drawRadialFx(snap);
    this.drawRadar(snap);
    if (this.showMapModal) {
      this.drawFullMap(snap);
    }
  }

  private updateLootStrip(snap: RaidHudSnapshot): void {
    const ld = snap.lootDrawer;
    if (!ld) {
      if (this.prev.lootOpen) {
        this.prev.lootOpen = false;
        this.prev.lootSig = '';
        this.elLootStrip.classList.add('hidden');
      }
      return;
    }

    if (!this.prev.lootOpen) {
      this.prev.lootOpen = true;
      this.elLootStrip.classList.remove('hidden');
      // P0-8: exit desktop pointer lock so mouse can immediately click TAKE / SAFE / USE without blocking movement
      inputManager.exitPointerLock();
    }

    // Update search bar progress without rebuilding DOM
    this.elLootSearchWrap.classList.toggle('hidden', !ld.isSearching);
    if (ld.isSearching) {
      const pct = Math.round(Math.max(0, Math.min(1, ld.searchProgress)) * 100);
      this.elLootSearchFill.style.width = `${pct}%`;
      this.elLootSearchPct.textContent = `SEARCHING ${pct}%`;
    }

    const sig = `${ld.containerId}|${ld.title}|${ld.revealedCount}|${ld.items
      .map((s) => `${s.itemId}:${s.qty}`)
      .join(',')}`;
    if (sig === this.prev.lootSig) return;
    this.prev.lootSig = sig;

    this.elLootTitle.textContent = ld.title.toUpperCase();
    const visibleItems = ld.items.slice(0, ld.revealedCount);
    const hiddenCount = Math.max(0, ld.items.length - ld.revealedCount);

    if (ld.items.length === 0) {
      this.elLootItems.innerHTML =
        '<div class="mono" style="font-size:10.5px; color:var(--text-muted); padding:6px 4px;">Container empty.</div>';
      return;
    }

    const rows = visibleItems
      .map((s, idx) => {
        const def = LOOT_ITEMS[s.itemId];
        const canUse =
          def?.usableInRaid === 'heal' || def?.usableInRaid === 'plate' || def?.usableInRaid === 'ammo';
        return `
          <div class="loot-strip-row">
            <div style="min-width:0; overflow:hidden;">
              <span class="rarity-${def?.rarity ?? 'common'}" style="font-weight:600;">${def?.name ?? s.itemId}</span>
              <span class="mono" style="color:var(--text-soft);"> ×${s.qty}</span>
              <div class="mono" style="font-size:9px; color:var(--text-muted);">${def?.value ?? 0} SC · ${def?.weight ?? 0.5} kg</div>
            </div>
            <div style="display:flex; gap:4px; flex:0 0 auto;">
              ${
                canUse
                  ? `<button class="hud-pill-btn accent-emerald" data-loot-act="use" data-idx="${idx}" type="button">USE</button>`
                  : ''
              }
              <button class="hud-pill-btn accent-amber" data-loot-act="take" data-idx="${idx}" type="button">TAKE</button>
              <button class="hud-pill-btn accent-cyan" data-loot-act="safe" data-idx="${idx}" type="button">🔒 SAFE</button>
            </div>
          </div>`;
      })
      .join('');

    const scanningRows =
      hiddenCount > 0
        ? `<div class="mono" style="font-size:10px; color:var(--amber-bright); padding:4px 6px; border:1px dashed rgba(244,173,84,0.35);">SEARCHING COMPARTMENT... (${hiddenCount} UNREVEALED)</div>`
        : '';

    this.elLootItems.innerHTML = rows + scanningRows;
  }

  private renderBagModal(snap: RaidHudSnapshot): void {
    const sig = `${snap.weightKg.toFixed(1)}/${snap.maxWeightKg}|${snap.lockboxSlots}|${snap.bagItems
      .map((x) => `${x.itemId}:${x.qty}`)
      .join(',')}|${snap.lockboxItems.map((x) => `${x.itemId}:${x.qty}`).join(',')}`;
    if (sig === this.prev.bagSig) return;
    this.prev.bagSig = sig;

    this.elBagWeight.textContent = `${snap.weightKg.toFixed(1)} / ${snap.maxWeightKg.toFixed(0)} KG (${snap.encumbranceTier.toUpperCase()})`;
    this.elLockboxTitle.textContent = `TITANIUM SAFE LOCKBOX (${snap.lockboxItems.length}/${snap.lockboxSlots} SLOTS — SAFE ON KIA)`;

    this.elBagList.innerHTML =
      snap.bagItems.length === 0
        ? '<div class="mono" style="font-size:10.5px; color:var(--text-muted);">Backpack empty. Scavenge surface containers to haul salvage.</div>'
        : snap.bagItems
            .map((s, idx) => {
              const def = LOOT_ITEMS[s.itemId];
              const canUse =
                def?.usableInRaid === 'heal' || def?.usableInRaid === 'plate' || def?.usableInRaid === 'ammo';
              return `
                <div class="item-row">
                  <div>
                    <span class="rarity-${def?.rarity ?? 'common'}">${def?.name ?? s.itemId}</span> ×${s.qty}
                    <div class="meta">${def?.value ?? 0} SC · ${(def?.weight ?? 0.5) * s.qty} kg</div>
                  </div>
                  <div style="display:flex; gap:4px; flex-wrap:wrap; justify-content:flex-end;">
                    ${
                      canUse
                        ? `<button class="hud-pill-btn accent-emerald" data-bag-act="use" data-idx="${idx}" type="button">USE</button>`
                        : ''
                    }
                    <button class="hud-pill-btn accent-cyan" data-bag-act="safe" data-idx="${idx}" type="button">🔒 SAFE</button>
                    <button class="hud-pill-btn accent-danger" data-bag-act="drop" data-idx="${idx}" type="button">DROP</button>
                  </div>
                </div>`;
            })
            .join('');

    const lockRows: string[] = [];
    for (let i = 0; i < snap.lockboxSlots; i++) {
      const st = snap.lockboxItems[i];
      if (!st) {
        lockRows.push(`<div class="item-row"><span class="meta">SLOT ${i + 1}: EMPTY SAFE SLOT</span></div>`);
      } else {
        const def = LOOT_ITEMS[st.itemId];
        lockRows.push(`
          <div class="item-row">
            <div>
              <span class="rarity-${def?.rarity ?? 'common'}">🔒 ${def?.name ?? st.itemId}</span> ×${st.qty}
              <div class="meta">${def?.value ?? 0} SC · PRESERVED ON KIA</div>
            </div>
          </div>`);
      }
    }
    this.elLockboxList.innerHTML = lockRows.join('');
  }

  private updateWorldMarkers(snap: RaidHudSnapshot): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const markers = snap.worldMarkers;
    const count = Math.min(MARKER_POOL_SIZE, markers.length);

    for (let i = 0; i < MARKER_POOL_SIZE; i++) {
      const node = this.markerPool[i];
      if (i >= count) {
        if (node.visible) {
          node.visible = false;
          node.root.classList.add('hidden');
        }
        continue;
      }

      const m = markers[i];
      if (!node.visible) {
        node.visible = true;
        node.root.classList.remove('hidden');
      }
      if (node.kind !== m.kind) {
        node.kind = m.kind;
        node.root.className = `world-marker kind-${m.kind}`;
        node.icon.textContent = MARKER_ICONS[m.kind] ?? '◆';
      }
      const distStr = `${Math.round(m.dist)}m`;
      const metaText = m.label ? `${m.label} ${distStr}` : distStr;
      if (node.metaText !== metaText) {
        node.metaText = metaText;
        node.meta.textContent = metaText;
      }

      const px = Math.max(44, Math.min(vw - 44, m.screenX * vw));
      const py = Math.max(42, Math.min(vh - 88, m.screenY * vh));
      const centerDistPx = Math.hypot(px - vw * 0.5, py - vh * 0.5);

      let alpha = m.onScreen ? 0.92 : 0.68;
      if (centerDistPx < 120) {
        const t = Math.max(0, Math.min(1, centerDistPx / 120));
        const smooth = t * t * (3 - 2 * t);
        const minAlpha = m.urgent ? 0.36 : 0.14;
        alpha = minAlpha + smooth * (alpha - minAlpha);
      }
      if (snap.isAds) {
        alpha *= m.urgent ? 0.58 : 0.25;
      }

      node.root.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
      node.root.style.opacity = alpha.toFixed(2);
    }
  }

  private drawCompass(snap: RaidHudSnapshot): void {
    // Heading degrees: 0 = North (-Z), 90 = East (+X), 180 = South (+Z), 270 = West (-X)
    const headingDeg = (((-snap.playerYaw * 180) / Math.PI) % 360 + 360) % 360;
    const headingQ = Math.round(headingDeg * 4);
    const blipsSig = `${snap.radarBlips.length}|${snap.customWaypoint ? `${Math.round(snap.customWaypoint.x)},${Math.round(snap.customWaypoint.z)}` : ''}|${snap.thermalSweepActive ? 1 : 0}`;
    if (headingQ === this.prev.compassHeadingQ && blipsSig === this.prev.compassBlipsSig) {
      return;
    }
    this.prev.compassHeadingQ = headingQ;
    this.prev.compassBlipsSig = blipsSig;

    const ctx = this.compassCtx;
    const w = this.compassCanvas.width; // 600
    const h = this.compassCanvas.height; // 48
    const cx = w * 0.5;
    const fovSpanDeg = 135; // visible degree arc across compass strip
    const pxPerDeg = w / fovSpanDeg;

    ctx.clearRect(0, 0, w, h);

    // Draw 15-degree tick marks and cardinal labels
    const startDeg = Math.floor((headingDeg - fovSpanDeg * 0.55) / 15) * 15;
    const endDeg = Math.ceil((headingDeg + fovSpanDeg * 0.55) / 15) * 15;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let d = startDeg; d <= endDeg; d += 15) {
      const norm = ((d % 360) + 360) % 360;
      const diff = ((d - headingDeg + 540) % 360) - 180;
      const x = cx + diff * pxPerDeg;
      if (x < -20 || x > w + 20) continue;

      const card = COMPASS_CARDS.find((c) => c.deg === norm);
      if (card) {
        const isMain = norm % 90 === 0;
        ctx.fillStyle = norm === 0 ? '#f4ad54' : isMain ? '#eaf0f6' : '#8ea0b2';
        ctx.font = isMain ? '700 20px "IBM Plex Mono", monospace' : '600 16px "IBM Plex Mono", monospace';
        ctx.fillText(card.label, x, 17);
        ctx.strokeStyle = 'rgba(220,234,248,0.42)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, 32);
        ctx.lineTo(x, 44);
        ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(180,196,214,0.25)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 35);
        ctx.lineTo(x, 44);
        ctx.stroke();
      }
    }

    // Embedded Compass Pips (objectives, extracts, supply drops, vaults, shelters during sweep, waypoint)
    const drawPip = (wx: number, wz: number, color: string, shape: 'diamond' | 'tri' | 'dot') => {
      const dx = wx - snap.playerX;
      const dz = wz - snap.playerZ;
      if (dx * dx + dz * dz < 1) return;
      const targetDeg = (((Math.atan2(dx, -dz) * 180) / Math.PI) % 360 + 360) % 360;
      const rel = ((targetDeg - headingDeg + 540) % 360) - 180;
      const clampedRel = Math.max(-fovSpanDeg * 0.47, Math.min(fovSpanDeg * 0.47, rel));
      const x = cx + clampedRel * pxPerDeg;
      const y = 37;
      ctx.fillStyle = color;
      ctx.beginPath();
      if (shape === 'diamond') {
        ctx.moveTo(x, y - 7);
        ctx.lineTo(x + 6, y);
        ctx.lineTo(x, y + 7);
        ctx.lineTo(x - 6, y);
        ctx.closePath();
      } else if (shape === 'tri') {
        ctx.moveTo(x, y - 7);
        ctx.lineTo(x + 6, y + 6);
        ctx.lineTo(x - 6, y + 6);
        ctx.closePath();
      } else {
        ctx.arc(x, y, 5, 0, Math.PI * 2);
      }
      ctx.fill();
    };

    for (const b of snap.radarBlips) {
      if (b.type === 'objective') drawPip(b.x, b.z, '#4fc8f0', 'diamond');
      else if (b.type === 'extract') drawPip(b.x, b.z, '#38c97a', 'tri');
      else if (b.type === 'supply_drop') drawPip(b.x, b.z, '#ffb74a', 'diamond');
      else if (b.type === 'shelter' && (snap.thermalSweepActive || snap.thermalSweepCountdown > 0)) {
        drawPip(b.x, b.z, '#6be2ff', 'tri');
      } else if (b.type === 'harvester' && b.alerted) {
        drawPip(b.x, b.z, '#ff473d', 'dot');
      }
    }
    if (snap.customWaypoint) {
      drawPip(snap.customWaypoint.x, snap.customWaypoint.z, '#6eb6ff', 'diamond');
    }

    // Center heading needle & crisp readout
    ctx.fillStyle = '#f4ad54';
    ctx.beginPath();
    ctx.moveTo(cx, 2);
    ctx.lineTo(cx - 6, 10);
    ctx.lineTo(cx + 6, 10);
    ctx.closePath();
    ctx.fill();
  }

  private drawRadialFx(snap: RaidHudSnapshot): void {
    const hasContent =
      snap.acousticPings.length > 0 ||
      snap.damageArcs.length > 0 ||
      snap.harvesterAlertLevel > 0.15;

    if (!hasContent && !this.radialHadContent) return;

    const ctx = this.radialCtx;
    const size = this.radialCanvas.width; // 480
    const cx = size * 0.5;
    ctx.clearRect(0, 0, size, size);
    this.radialHadContent = hasContent;
    if (!hasContent) return;

    ctx.lineCap = 'round';

    // 1. Acoustic Sound Visualizer Arcs (inner ring r=128)
    for (const p of snap.acousticPings) {
      const alpha = Math.max(0, Math.min(0.85, p.intensity * 0.8));
      if (alpha <= 0.02) continue;
      const ang = p.bearingRad - Math.PI * 0.5;
      const span = p.kind === 'tripod' ? 0.42 : p.kind === 'shriek' ? 0.36 : 0.24;
      ctx.strokeStyle =
        p.kind === 'shriek'
          ? `rgba(255, 58, 92, ${alpha})`
          : p.kind === 'tripod'
          ? `rgba(255, 168, 42, ${alpha})`
          : p.kind === 'gun'
          ? `rgba(244, 134, 48, ${alpha})`
          : `rgba(232, 226, 212, ${alpha * 0.85})`;
      ctx.lineWidth = p.kind === 'tripod' ? 9 : 6;
      ctx.beginPath();
      ctx.arc(cx, cx, 128, ang - span * 0.5, ang + span * 0.5);
      ctx.stroke();
    }

    // 2. Incoming Damage Directional Arcs (outer ring r=178)
    for (const d of snap.damageArcs) {
      const alpha = Math.max(0, Math.min(0.95, d.intensity));
      if (alpha <= 0.02) continue;
      const ang = d.bearingRad - Math.PI * 0.5;
      const span = 0.58;
      ctx.strokeStyle = `rgba(235, 38, 32, ${alpha})`;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(cx, cx, 178, ang - span * 0.5, ang + span * 0.5);
      ctx.stroke();
    }

    // 3. TriPod Ocular Awareness Arc (subtle top gauge around crosshair)
    if (snap.harvesterAlertLevel > 0.15) {
      const lvl = Math.min(1, snap.harvesterAlertLevel);
      const halfSpan = lvl * 0.72;
      ctx.strokeStyle = snap.harvesterBeamLock
        ? 'rgba(255, 52, 42, 0.92)'
        : lvl > 0.6
        ? 'rgba(255, 136, 44, 0.85)'
        : 'rgba(244, 190, 76, 0.65)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cx, 86, -Math.PI * 0.5 - halfSpan, -Math.PI * 0.5 + halfSpan);
      ctx.stroke();
    }
  }

  private drawRadar(snap: RaidHudSnapshot): void {
    const ctx = this.radarCtx;
    const w = this.radarCanvas.width; // 184
    const cx = w * 0.5;
    const rMax = cx - 6;
    ctx.clearRect(0, 0, w, w);

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cx, rMax, 0, Math.PI * 2);
    ctx.clip();

    // Rotate subtle map geometry with playerYaw so radar matches player facing
    const radarRange = 85;
    const scale = rMax / radarRange;
    const cosY = Math.cos(snap.playerYaw);
    const sinY = Math.sin(snap.playerYaw);

    ctx.save();
    ctx.translate(cx, cx);
    ctx.rotate(snap.playerYaw);
    ctx.translate(-snap.playerX * scale, -snap.playerZ * scale);

    // Subtle roads on mini-radar
    ctx.fillStyle = 'rgba(130, 148, 168, 0.16)';
    for (const rd of snap.mapLayout.roads) {
      ctx.save();
      ctx.translate(rd.x * scale, rd.z * scale);
      if (rd.rotY) ctx.rotate(-rd.rotY);
      ctx.fillRect(-rd.w * 0.5 * scale, -rd.d * 0.5 * scale, rd.w * scale, rd.d * scale);
      ctx.restore();
    }
    // Subtle buildings on mini-radar
    for (const b of snap.mapLayout.buildings) {
      ctx.save();
      ctx.translate(b.x * scale, b.z * scale);
      if (b.rotY) ctx.rotate(-b.rotY);
      ctx.fillStyle = b.enterable ? 'rgba(79, 200, 240, 0.22)' : 'rgba(180, 198, 214, 0.24)';
      ctx.fillRect(-b.w * 0.5 * scale, -b.d * 0.5 * scale, b.w * scale, b.d * scale);
      ctx.restore();
    }
    ctx.restore();

    // Range rings
    ctx.strokeStyle = 'rgba(180, 198, 216, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cx, rMax * 0.5, 0, Math.PI * 2);
    ctx.arc(cx, cx, rMax - 1, 0, Math.PI * 2);
    ctx.stroke();

    // Player FOV cone
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.moveTo(cx, cx);
    ctx.arc(cx, cx, rMax, -Math.PI * 0.72, -Math.PI * 0.28);
    ctx.closePath();
    ctx.fill();

    // Radar blips
    const clampEdgeTypes = new Set(['extract', 'objective', 'harvester', 'supply_drop', 'waypoint']);
    for (const b of snap.radarBlips) {
      const dx = b.x - snap.playerX;
      const dz = b.z - snap.playerZ;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      let px = cx + rx * scale;
      let py = cx + rz * scale;
      const distPx = Math.hypot(px - cx, py - cx);
      if (distPx > rMax - 5) {
        if (clampEdgeTypes.has(b.type)) {
          px = cx + ((px - cx) / distPx) * (rMax - 5);
          py = cx + ((py - cx) / distPx) * (rMax - 5);
        } else {
          continue;
        }
      }

      ctx.fillStyle = this.getBlipColor(b.type, b.alerted);
      const rad = b.type === 'harvester' ? 7 : b.type === 'extract' || b.type === 'objective' ? 5.5 : 4.2;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    if (snap.customWaypoint) {
      const dx = snap.customWaypoint.x - snap.playerX;
      const dz = snap.customWaypoint.z - snap.playerZ;
      const rx = dx * cosY - dz * sinY;
      const rz = dx * sinY + dz * cosY;
      let px = cx + rx * scale;
      let py = cx + rz * scale;
      const distPx = Math.hypot(px - cx, py - cx);
      if (distPx > rMax - 5) {
        px = cx + ((px - cx) / distPx) * (rMax - 5);
        py = cx + ((py - cx) / distPx) * (rMax - 5);
      }
      ctx.fillStyle = '#6eb6ff';
      ctx.beginPath();
      ctx.arc(px, py, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player center chevron
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cx - 8);
    ctx.lineTo(cx - 5.5, cx + 6);
    ctx.lineTo(cx + 5.5, cx + 6);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawFullMap(snap: RaidHudSnapshot): void {
    const title = `${snap.chapterTitle.toUpperCase()} — TACTICAL MAP`;
    if (title !== this.prev.mapTitle) {
      this.prev.mapTitle = title;
      this.elMapTitle.textContent = title;
    }

    const wpKey = snap.customWaypoint
      ? `${Math.round(snap.customWaypoint.x)},${Math.round(snap.customWaypoint.z)}`
      : '';
    if (wpKey !== this.prev.waypointKey) {
      this.prev.waypointKey = wpKey;
      if (snap.customWaypoint) {
        this.elMapWaypointTxt.textContent = `PINNED: X ${Math.round(snap.customWaypoint.x)}m · Z ${Math.round(snap.customWaypoint.z)}m`;
        this.elMapWaypointTxt.style.color = '#6eb6ff';
        this.btnClearWaypoint.disabled = false;
      } else {
        this.elMapWaypointTxt.textContent = 'WAYPOINT: NONE SET';
        this.elMapWaypointTxt.style.color = 'var(--text-soft)';
        this.btnClearWaypoint.disabled = true;
      }
    }

    const ctx = this.mapCtx;
    const size = this.mapCanvas.width; // 540
    const half = snap.mapSize * 0.5;
    const toPx = (wx: number, wz: number): [number, number] => [
      ((wx + half) / snap.mapSize) * size,
      ((wz + half) / snap.mapSize) * size,
    ];
    const mScale = size / snap.mapSize;

    ctx.clearRect(0, 0, size, size);

    // Subtle tactical grid
    ctx.strokeStyle = 'rgba(180, 198, 218, 0.08)';
    ctx.lineWidth = 1;
    for (let g = 54; g < size; g += 54) {
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, size);
      ctx.moveTo(0, g);
      ctx.lineTo(size, g);
      ctx.stroke();
    }

    // 1. Water / Crater zones
    for (const wz of snap.mapLayout.waterZones) {
      const [x, y] = toPx(wz.x, wz.z);
      ctx.fillStyle = 'rgba(34, 92, 134, 0.42)';
      ctx.strokeStyle = 'rgba(79, 200, 240, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (wz.radius) {
        ctx.arc(x, y, wz.radius * mScale, 0, Math.PI * 2);
      } else {
        ctx.rect(x - wz.w * 0.5 * mScale, y - wz.d * 0.5 * mScale, wz.w * mScale, wz.d * mScale);
      }
      ctx.fill();
      ctx.stroke();
    }

    // 2. Roads / Rails / Plazas
    for (const rd of snap.mapLayout.roads) {
      const [x, y] = toPx(rd.x, rd.z);
      ctx.save();
      ctx.translate(x, y);
      if (rd.rotY) ctx.rotate(-rd.rotY);
      const rw = rd.w * mScale;
      const rdPx = rd.d * mScale;
      ctx.fillStyle =
        rd.kind === 'rail'
          ? 'rgba(122, 102, 86, 0.42)'
          : rd.kind === 'plaza'
          ? 'rgba(92, 104, 118, 0.34)'
          : 'rgba(66, 76, 88, 0.58)';
      ctx.fillRect(-rw * 0.5, -rdPx * 0.5, rw, rdPx);
      if (rd.kind === 'highway' || rd.kind === 'street') {
        ctx.strokeStyle = 'rgba(217, 160, 74, 0.35)';
        ctx.setLineDash([7, 7]);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (rw > rdPx) {
          ctx.moveTo(-rw * 0.48, 0);
          ctx.lineTo(rw * 0.48, 0);
        } else {
          ctx.moveTo(0, -rdPx * 0.48);
          ctx.lineTo(0, rdPx * 0.48);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();
    }

    // 3. Buildings & Enterable Roof Shelters
    for (const b of snap.mapLayout.buildings) {
      const [x, y] = toPx(b.x, b.z);
      ctx.save();
      ctx.translate(x, y);
      if (b.rotY) ctx.rotate(-b.rotY);
      const bw = b.w * mScale;
      const bd = b.d * mScale;
      if (b.enterable) {
        ctx.fillStyle = 'rgba(54, 128, 152, 0.38)';
        ctx.strokeStyle = 'rgba(107, 226, 255, 0.85)';
        ctx.lineWidth = 2;
      } else {
        ctx.fillStyle = 'rgba(110, 124, 140, 0.48)';
        ctx.strokeStyle = 'rgba(190, 206, 222, 0.45)';
        ctx.lineWidth = 1.2;
      }
      ctx.fillRect(-bw * 0.5, -bd * 0.5, bw, bd);
      ctx.strokeRect(-bw * 0.5, -bd * 0.5, bw, bd);
      ctx.restore();
    }

    // 4. Named Zone Labels (with vertical de-confliction for overlapping labels)
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 13px "IBM Plex Mono", monospace';
    const placedLabels: { x: number; y: number; halfW: number }[] = [];
    for (const zl of snap.mapLayout.zoneLabels) {
      const [rawX, rawY] = toPx(zl.x, zl.z);
      const text = zl.name.toUpperCase();
      const tw = ctx.measureText(text).width + 8;
      const halfW = tw * 0.5;
      const x = Math.max(halfW + 6, Math.min(size - halfW - 6, rawX));
      let y = Math.max(14, Math.min(size - 14, rawY));

      const overlaps = (candY: number) =>
        placedLabels.some(
          (p) => Math.abs(candY - p.y) < 26 && Math.abs(x - p.x) < halfW + p.halfW + 6
        );

      if (overlaps(y)) {
        const offsets = [22, -22, 42, -42, 62, -62];
        for (const dy of offsets) {
          const cand = Math.max(14, Math.min(size - 14, rawY + dy));
          if (!overlaps(cand)) {
            y = cand;
            break;
          }
        }
      }

      placedLabels.push({ x, y, halfW });
      ctx.fillStyle = 'rgba(8, 12, 18, 0.78)';
      ctx.fillRect(x - halfW, y - 9, tw, 18);
      ctx.fillStyle = '#c8d6e4';
      ctx.fillText(text, x, y);
    }

    // 5. Blips, Threat Cones & Shelter Icons
    for (const b of snap.radarBlips) {
      const [x, y] = toPx(b.x, b.z);
      const col = this.getBlipColor(b.type, b.alerted);

      // Threat cones (Harvester / Stalker / Iron Choir when Decrypter reveals yaw)
      if (
        typeof b.yaw === 'number' &&
        (b.type === 'harvester' || b.type === 'stalker' || b.type === 'choir')
      ) {
        const coneLen = b.type === 'harvester' ? 42 * mScale : 24 * mScale;
        const fwdAng = Math.atan2(-Math.cos(b.yaw), -Math.sin(b.yaw));
        ctx.fillStyle = b.alerted ? 'rgba(255, 58, 48, 0.24)' : 'rgba(244, 173, 84, 0.16)';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.arc(x, y, coneLen, fwdAng - 0.38, fwdAng + 0.38);
        ctx.closePath();
        ctx.fill();
      }

      if (b.type === 'harvester') {
        ctx.strokeStyle = b.alerted ? 'rgba(255, 52, 42, 0.65)' : 'rgba(255, 156, 56, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 16, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = col;
      ctx.beginPath();
      if (b.type === 'shelter') {
        ctx.moveTo(x, y - 8);
        ctx.lineTo(x + 8, y + 6);
        ctx.lineTo(x - 8, y + 6);
        ctx.closePath();
      } else if (b.type === 'objective' || b.type === 'vault' || b.type === 'supply_drop') {
        ctx.moveTo(x, y - 9);
        ctx.lineTo(x + 8, y);
        ctx.lineTo(x, y + 9);
        ctx.lineTo(x - 8, y);
        ctx.closePath();
      } else {
        ctx.arc(x, y, b.type === 'harvester' ? 9 : b.type === 'extract' ? 8 : 6, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // 6. Custom Waypoint & Guidance Line
    const [px, py] = toPx(snap.playerX, snap.playerZ);
    if (snap.customWaypoint) {
      const [wx, wy] = toPx(snap.customWaypoint.x, snap.customWaypoint.z);
      ctx.strokeStyle = 'rgba(110, 182, 255, 0.6)';
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(wx, wy);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = '#6eb6ff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(wx, wy, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#6eb6ff';
      ctx.beginPath();
      ctx.arc(wx, wy, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 7. Player Marker & Facing Cone
    const playerFwdAng = Math.atan2(-Math.cos(snap.playerYaw), -Math.sin(snap.playerYaw));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.arc(px, py, 46, playerFwdAng - 0.45, playerFwdAng + 0.45);
    ctx.closePath();
    ctx.fill();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-snap.playerYaw);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -10);
    ctx.lineTo(-7, 8);
    ctx.lineTo(7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private getBlipColor(type: string, alerted?: boolean): string {
    switch (type) {
      case 'extract':
        return '#38c97a';
      case 'objective':
        return '#4fc8f0';
      case 'harvester':
        return alerted ? '#ff3429' : '#ff9c38';
      case 'stalker':
        return '#ff5e36';
      case 'choir':
        return '#d63c31';
      case 'flare':
        return '#ffd449';
      case 'supply_drop':
        return '#ffb74a';
      case 'terminal':
        return '#7be2ff';
      case 'vault':
        return '#f6c453';
      case 'shelter':
        return '#6be2ff';
      case 'waypoint':
        return '#6eb6ff';
      default:
        return '#c9ab78';
    }
  }
}
