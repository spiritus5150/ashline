import './styles/main.css';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { StatusBar } from '@capacitor/status-bar';
import { audioManager } from './audio/AudioManager';
import { AssetLoadError, assetLoader } from './core/AssetLoader';
import { inputManager } from './core/InputManager';
import { saveManager } from './core/SaveManager';
import { CHAPTERS } from './data/chapters';
import { RaidHudSnapshot, RaidManager } from './gameplay/RaidManager';
import { SceneRenderer } from './rendering/SceneRenderer';
import {
  AdsMode,
  AimAssistMode,
  ChapterId,
  GraphicsPreset,
  RaidResult,
  TouchMode,
} from './types/game';
import { BriefingOverlay } from './ui/BriefingOverlay';
import { RaidHUD } from './ui/RaidHUD';
import { RaidSummaryModal } from './ui/RaidSummaryModal';
import { ShelterHubUI } from './ui/ShelterHubUI';
import { ConfirmRequest, TitleScreen } from './ui/TitleScreen';

const MASTER_VOL_KEY = 'ashline_master_vol';

function loadMasterVolume(): number {
  try {
    const raw = localStorage.getItem(MASTER_VOL_KEY);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 1) return n;
    }
  } catch {
    // Ignore storage errors
  }
  return 1.0;
}

function saveMasterVolume(v: number): void {
  try {
    localStorage.setItem(MASTER_VOL_KEY, String(v));
  } catch {
    // Ignore storage errors
  }
}

async function initNativeMobile(): Promise<void> {
  try {
    await StatusBar.hide();
  } catch {
    // Web browser fallback
  }
  try {
    await ScreenOrientation.lock({ orientation: 'landscape' });
  } catch {
    // Web browser fallback
  }
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

async function bootstrap(): Promise<void> {
  await initNativeMobile();

  const appEl = document.getElementById('app')!;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const loadEl = document.getElementById('loading-screen')!;
  const loadFill = document.getElementById('load-bar-fill')!;
  const loadSub = document.getElementById('load-sub')!;

  let masterVol = loadMasterVolume();
  const applyAudioVolumes = () => {
    const s = saveManager.get().settings;
    audioManager.setVolumes(s.musicVol * masterVol, s.sfxVol * masterVol);
  };

  // Sync .touch-device vs .desktop-device body class dynamically (P2-4)
  const syncDeviceBodyClass = (forceTouchVisible?: boolean) => {
    const tm = saveManager.get().settings.touchMode;
    const isTouchUI =
      tm === 'always'
        ? true
        : tm === 'hidden'
        ? false
        : typeof forceTouchVisible === 'boolean'
        ? forceTouchVisible || inputManager.isTouch()
        : inputManager.isTouch();
    document.body.classList.toggle('touch-device', isTouchUI);
    document.body.classList.toggle('desktop-device', !isTouchUI);
  };

  // Persistent audio volume application on first gesture
  const unlockAudio = () => {
    audioManager.ensureContext();
    applyAudioVolumes();
  };
  window.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
  window.addEventListener('touchstart', unlockAudio, { once: true, capture: true });
  window.addEventListener('keydown', unlockAudio, { once: true, capture: true });

  // WebGL Context Lost Overlay (#context-lost-modal — P0-1, P1-9)
  const contextLostModal = document.createElement('div');
  contextLostModal.id = 'context-lost-modal';
  contextLostModal.className = 'modal-backdrop hidden';
  contextLostModal.innerHTML = `
    <div class="confirm-card" style="border-color:var(--crimson);">
      <div class="panel-head">
        <span class="panel-title" style="color:#ff7c70;">GRAPHICS CONTEXT INTERRUPTED</span>
      </div>
      <div style="font-size:12px; color:#d2dce6; line-height:1.45;">
        The device GPU temporarily released the WebGL surface. Simulation is safely paused while attempting automatic recovery.
      </div>
      <div class="modal-footer" style="justify-content:flex-end;">
        <button class="btn-tactical primary sm" id="btn-ctx-reload" type="button">RELOAD SECTOR</button>
      </div>
    </div>
  `;
  contextLostModal.querySelector('#btn-ctx-reload')?.addEventListener('click', () => {
    window.location.reload();
  });

  // Styled Confirmation Modal (#confirm-modal — P0-1, P2-5)
  const confirmModal = document.createElement('div');
  confirmModal.id = 'confirm-modal';
  confirmModal.className = 'modal-backdrop hidden';
  let confirmOpen = false;
  let activeConfirmHandler: (() => void) | null = null;

  confirmModal.innerHTML = `
    <div class="confirm-card">
      <div class="panel-head">
        <span class="panel-title" id="confirm-title">CONFIRM ACTION</span>
      </div>
      <div id="confirm-msg" style="font-size:12px; color:#d4dde6; line-height:1.45;"></div>
      <div class="modal-footer" style="justify-content:flex-end;">
        <button class="btn-tactical sm" id="btn-confirm-cancel" type="button">CANCEL</button>
        <button class="btn-tactical primary sm" id="btn-confirm-ok" type="button">CONFIRM</button>
      </div>
    </div>
  `;
  const elConfirmTitle = confirmModal.querySelector('#confirm-title') as HTMLSpanElement;
  const elConfirmMsg = confirmModal.querySelector('#confirm-msg') as HTMLDivElement;
  const btnConfirmCancel = confirmModal.querySelector('#btn-confirm-cancel') as HTMLButtonElement;
  const btnConfirmOk = confirmModal.querySelector('#btn-confirm-ok') as HTMLButtonElement;

  let activeRaid: RaidManager | null = null;
  let raidHud!: RaidHUD;
  let settingsOpen = false;
  let hudUpdatedThisFrame = false;

  const syncExternalModalState = () => {
    raidHud?.setExternalModalOpen(settingsOpen || confirmOpen);
  };

  const closeConfirm = () => {
    if (!confirmOpen) return;
    confirmOpen = false;
    activeConfirmHandler = null;
    confirmModal.classList.add('hidden');
    syncExternalModalState();
  };

  const openConfirm = (req: ConfirmRequest) => {
    confirmOpen = true;
    activeConfirmHandler = req.onConfirm;
    elConfirmTitle.textContent = req.title;
    elConfirmMsg.textContent = req.message;
    btnConfirmCancel.textContent = req.cancelLabel ?? 'CANCEL';
    btnConfirmOk.textContent = req.confirmLabel;
    btnConfirmOk.className = `btn-tactical sm ${req.danger ? 'danger' : 'primary'}`;
    confirmModal.classList.remove('hidden');
    syncExternalModalState();
  };

  btnConfirmCancel.addEventListener('click', () => {
    audioManager.playSfx('ui_click', 0.65);
    closeConfirm();
  });
  btnConfirmOk.addEventListener('click', () => {
    audioManager.playSfx('ui_click', 0.75);
    const fn = activeConfirmHandler;
    closeConfirm();
    fn?.();
  });
  confirmModal.addEventListener('click', (e) => {
    if (e.target === confirmModal) closeConfirm();
  });

  // SceneRenderer with WebGL context-loss handler
  const sceneRenderer = new SceneRenderer(canvas, (lost) => {
    contextLostModal.classList.toggle('hidden', !lost);
    if (lost) {
      if (activeRaid) {
        activeRaid.setPaused(true);
        activeRaid.setModalBlocking(true);
      }
    } else {
      sceneRenderer.resize();
      if (activeRaid && !settingsOpen && !confirmOpen) {
        raidHud.setPauseVisible(true, false);
      }
    }
  });

  inputManager.attachCanvas(canvas);
  const initSettings = saveManager.get().settings;
  inputManager.configure(
    initSettings.touchMode,
    initSettings.sensitivity,
    initSettings.invertY,
    initSettings.adsMode
  );
  sceneRenderer.applyGraphicsPreset(initSettings.graphics);
  applyAudioVolumes();
  syncDeviceBodyClass();

  // Orientation + visualViewport resize support (P1-9)
  const handleResize = () => sceneRenderer.resize();
  window.addEventListener('resize', handleResize);
  window.addEventListener('orientationchange', () => setTimeout(handleResize, 120));
  window.visualViewport?.addEventListener('resize', handleResize);

  // Shared Settings Modal (#settings-modal — accessible from Title, Hub, AND Pause — P2-3!)
  const settingsModal = document.createElement('div');
  settingsModal.id = 'settings-modal';
  settingsModal.className = 'modal-backdrop hidden';

  let hub!: ShelterHubUI;
  let titleScreen!: TitleScreen;
  const briefing = new BriefingOverlay();
  const summaryModal = new RaidSummaryModal();

  const closeSettings = () => {
    if (!settingsOpen) return;
    settingsOpen = false;
    settingsModal.classList.add('hidden');
    syncExternalModalState();
  };

  const renderSettingsModal = () => {
    const s = saveManager.get().settings;
    settingsModal.innerHTML = `
      <div class="settings-card">
        <div class="panel-head">
          <span class="panel-title">SETTINGS & TACTICAL CONTROLS</span>
          <button class="hud-pill-btn" id="btn-settings-close" type="button">CLOSE<span class="kb-hint"> [ESC]</span></button>
        </div>

        <div class="settings-scroll">
          <label class="setting-row">
            <span>LOOK SENSITIVITY <strong class="mono" id="val-sens" style="color:var(--amber-bright); margin-left:6px;">${s.sensitivity.toFixed(1)}×</strong></span>
            <input type="range" id="rng-sens" min="0.4" max="2.2" step="0.1" value="${s.sensitivity}" />
          </label>

          <label class="setting-row">
            <span>MASTER VOLUME <strong class="mono" id="val-master" style="color:var(--amber-bright); margin-left:6px;">${Math.round(masterVol * 100)}%</strong></span>
            <input type="range" id="rng-master" min="0" max="1" step="0.05" value="${masterVol}" />
          </label>

          <label class="setting-row">
            <span>ORCHESTRAL SCORE <strong class="mono" id="val-mus" style="color:var(--amber-bright); margin-left:6px;">${Math.round(s.musicVol * 100)}%</strong></span>
            <input type="range" id="rng-mus" min="0" max="1" step="0.05" value="${s.musicVol}" />
          </label>

          <label class="setting-row">
            <span>COMBAT & STORM SFX <strong class="mono" id="val-sfx" style="color:var(--amber-bright); margin-left:6px;">${Math.round(s.sfxVol * 100)}%</strong></span>
            <input type="range" id="rng-sfx" min="0" max="1" step="0.05" value="${s.sfxVol}" />
          </label>

          <label class="setting-row">
            <span>INVERT Y-AXIS LOOK</span>
            <input type="checkbox" id="chk-invert-y" ${s.invertY ? 'checked' : ''} />
          </label>

          <label class="setting-row">
            <span>TOUCH AIM ASSIST</span>
            <select id="sel-aim-assist" class="hud-pill-btn">
              <option value="standard" ${s.aimAssist === 'standard' ? 'selected' : ''}>STANDARD</option>
              <option value="subtle" ${s.aimAssist === 'subtle' ? 'selected' : ''}>SUBTLE</option>
              <option value="off" ${s.aimAssist === 'off' ? 'selected' : ''}>OFF</option>
            </select>
          </label>

          <label class="setting-row">
            <span>ADS INPUT MODE</span>
            <select id="sel-ads-mode" class="hud-pill-btn">
              <option value="toggle" ${s.adsMode === 'toggle' ? 'selected' : ''}>TOGGLE</option>
              <option value="hold" ${s.adsMode === 'hold' ? 'selected' : ''}>HOLD</option>
            </select>
          </label>

          <label class="setting-row">
            <span>GRAPHICS PRESET</span>
            <select id="sel-gfx" class="hud-pill-btn">
              <option value="ultra" ${s.graphics === 'ultra' ? 'selected' : ''}>ULTRA (Bloom + 2K Shadows)</option>
              <option value="balanced" ${s.graphics === 'balanced' ? 'selected' : ''}>BALANCED</option>
              <option value="performance" ${s.graphics === 'performance' ? 'selected' : ''}>PERFORMANCE</option>
            </select>
          </label>

          <label class="setting-row">
            <span>TOUCH CONTROLS</span>
            <select id="sel-touch" class="hud-pill-btn">
              <option value="auto" ${s.touchMode === 'auto' ? 'selected' : ''}>AUTO</option>
              <option value="always" ${s.touchMode === 'always' ? 'selected' : ''}>ON (ALWAYS)</option>
              <option value="hidden" ${s.touchMode === 'hidden' ? 'selected' : ''}>OFF (HIDDEN)</option>
            </select>
          </label>
        </div>

        <div class="modal-footer">
          <button class="btn-tactical danger sm" id="btn-settings-reset-save" type="button">RESET SAVE</button>
          <button class="btn-tactical primary sm" id="btn-settings-done" type="button">DONE</button>
        </div>
      </div>
    `;

    settingsModal.querySelector('#btn-settings-close')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click', 0.65);
      closeSettings();
    });
    settingsModal.querySelector('#btn-settings-done')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click', 0.65);
      closeSettings();
    });

    const valSens = settingsModal.querySelector('#val-sens') as HTMLElement;
    const valMaster = settingsModal.querySelector('#val-master') as HTMLElement;
    const valMus = settingsModal.querySelector('#val-mus') as HTMLElement;
    const valSfx = settingsModal.querySelector('#val-sfx') as HTMLElement;

    const pushInputConfig = () => {
      const cur = saveManager.get().settings;
      inputManager.configure(cur.touchMode, cur.sensitivity, cur.invertY, cur.adsMode);
      syncDeviceBodyClass();
    };

    settingsModal.querySelector('#rng-sens')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      valSens.textContent = `${v.toFixed(1)}×`;
      saveManager.updateSettings({ sensitivity: v });
      pushInputConfig();
    });

    settingsModal.querySelector('#rng-master')?.addEventListener('input', (e) => {
      masterVol = Number((e.target as HTMLInputElement).value);
      valMaster.textContent = `${Math.round(masterVol * 100)}%`;
      saveMasterVolume(masterVol);
      applyAudioVolumes();
    });

    settingsModal.querySelector('#rng-mus')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      valMus.textContent = `${Math.round(v * 100)}%`;
      saveManager.updateSettings({ musicVol: v });
      applyAudioVolumes();
    });

    settingsModal.querySelector('#rng-sfx')?.addEventListener('input', (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      valSfx.textContent = `${Math.round(v * 100)}%`;
      saveManager.updateSettings({ sfxVol: v });
      applyAudioVolumes();
    });

    settingsModal.querySelector('#chk-invert-y')?.addEventListener('change', (e) => {
      const checked = (e.target as HTMLInputElement).checked;
      saveManager.updateSettings({ invertY: checked });
      pushInputConfig();
    });

    settingsModal.querySelector('#sel-aim-assist')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as AimAssistMode;
      saveManager.updateSettings({ aimAssist: val });
    });

    settingsModal.querySelector('#sel-ads-mode')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as AdsMode;
      saveManager.updateSettings({ adsMode: val });
      pushInputConfig();
    });

    settingsModal.querySelector('#sel-gfx')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as GraphicsPreset;
      saveManager.updateSettings({ graphics: val });
      sceneRenderer.applyGraphicsPreset(val);
      activeRaid?.setGraphicsPreset(val);
    });

    settingsModal.querySelector('#sel-touch')?.addEventListener('change', (e) => {
      const val = (e.target as HTMLSelectElement).value as TouchMode;
      saveManager.updateSettings({ touchMode: val });
      pushInputConfig();
    });

    settingsModal.querySelector('#btn-settings-reset-save')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      openConfirm({
        title: 'RESET ALL CAMPAIGN DATA?',
        message:
          'This permanently erases your Station 14 Scrip, unlocked weapons, owned armor, bunker upgrades, stash, and Signal Logs. Control & audio settings are kept.',
        confirmLabel: 'ERASE SAVE DATA',
        danger: true,
        onConfirm: () => {
          closeSettings();
          if (activeRaid) {
            raidHud.detachRaid();
            activeRaid.dispose();
            activeRaid = null;
          }
          inputManager.setActive(false);
          saveManager.resetCampaign();
          briefing.hide();
          summaryModal.hide();
          hub.hide();
          titleScreen.show();
        },
      });
    });
  };

  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) closeSettings();
  });

  const openSettings = () => {
    settingsOpen = true;
    renderSettingsModal();
    settingsModal.classList.remove('hidden');
    syncExternalModalState();
  };

  // Instantiate UI components
  raidHud = new RaidHUD({
    onOpenSettings: openSettings,
    onRequestConfirm: openConfirm,
    onTouchVisibilityChange: (visible) => syncDeviceBodyClass(visible),
  });

  const startRaid = (chapterId: ChapterId, blackoutMode: boolean) => {
    if (activeRaid) {
      raidHud.detachRaid();
      activeRaid.dispose();
      activeRaid = null;
    }
    titleScreen.hide();
    hub.hide();
    briefing.hide();
    summaryModal.hide();

    const chapter = CHAPTERS[chapterId];
    const effectiveBlackout = chapter.isTutorial ? false : blackoutMode;

    activeRaid = new RaidManager(sceneRenderer, inputManager, audioManager, saveManager, {
      onHudUpdate: (snap: RaidHudSnapshot) => {
        hudUpdatedThisFrame = true;
        raidHud.update(snap);
      },
      onRaidComplete: (result: RaidResult) => {
        raidHud.detachRaid();
        inputManager.setActive(false);
        if (activeRaid) {
          activeRaid.dispose();
          activeRaid = null;
        }
        summaryModal.show(result, () => {
          hub.show();
        });
      },
      onPauseToggle: (paused: boolean) => {
        raidHud.setPauseVisible(paused, true);
      },
    });

    raidHud.attachRaid(activeRaid);
    activeRaid.startRaid(chapter, { blackoutMode: effectiveBlackout });
    inputManager.setActive(true);
    raidHud.update(activeRaid.getSnapshot());
  };

  const openBriefingAndDeploy = (chapterId: ChapterId, blackoutMode: boolean) => {
    const ch = CHAPTERS[chapterId];
    const effectiveBlackout = ch.isTutorial ? false : blackoutMode;
    briefing.show(
      ch,
      effectiveBlackout,
      () => startRaid(chapterId, effectiveBlackout),
      () => {
        if (!activeRaid) hub.show();
      }
    );
  };

  hub = new ShelterHubUI({
    onLaunch: (cid, blackout) => openBriefingAndDeploy(cid, blackout),
    onBackToTitle: () => {
      hub.hide();
      titleScreen.show();
    },
    onOpenSettings: openSettings,
    onRequestConfirm: openConfirm,
  });

  titleScreen = new TitleScreen({
    onEnterHub: () => {
      titleScreen.hide();
      hub.show();
    },
    onStartPrologue: () => {
      titleScreen.hide();
      openBriefingAndDeploy('prologue', false);
    },
    onOpenSettings: openSettings,
    onRequestConfirm: openConfirm,
  });

  // Mount UI layers in clean DOM order
  appEl.appendChild(titleScreen.el);
  appEl.appendChild(hub.el);
  appEl.appendChild(raidHud.el);
  appEl.appendChild(briefing.el);
  appEl.appendChild(summaryModal.el);
  appEl.appendChild(settingsModal);
  appEl.appendChild(confirmModal);
  appEl.appendChild(contextLostModal);

  // Scoped global keyboard handling (never leaks into Title/Hub/Briefing/Summary)
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (confirmOpen) {
        e.preventDefault();
        closeConfirm();
        return;
      }
      if (settingsOpen) {
        e.preventDefault();
        closeSettings();
        return;
      }
    }
    if (activeRaid && !confirmOpen && !settingsOpen) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const inEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (!inEditable && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.code === 'KeyZ' && raidHud.isMapOpen()) {
          e.preventDefault();
          raidHud.toggleMapZoom();
          return;
        }
        if (e.code === 'KeyC' && (e.shiftKey || raidHud.isBagOpen() || raidHud.isLootStripOpen())) {
          e.preventDefault();
          raidHud.toggleBag(true);
          return;
        }
      }
      raidHud.handleKeyboardToggles(e);
    }
  });

  // Resilient asset preloading with clean Retry UI on AssetLoadError (P2-5 / P2-6)
  const loadErrorBox = document.createElement('div');
  loadErrorBox.className = 'load-error-box hidden';
  loadEl.appendChild(loadErrorBox);

  const runAssetLoad = async (): Promise<void> => {
    loadErrorBox.classList.add('hidden');
    loadFill.style.width = '0%';
    loadSub.textContent = '0% // INITIALIZING SURFACE TELEMETRY';
    try {
      await assetLoader.loadAll(sceneRenderer.getMaxAnisotropy(), (pct, label) => {
        loadFill.style.width = `${pct}%`;
        loadSub.textContent = `${pct}% // ${label.toUpperCase()}`;
      });
      loadEl.classList.add('hidden');
      titleScreen.show();
    } catch (err) {
      const detail =
        err instanceof AssetLoadError
          ? `Failed to load ${err.failedAssets.length}/${err.totalCount} tactical assets (${err.failedAssets
              .slice(0, 3)
              .map((f) => f.key)
              .join(', ')}${err.failedAssets.length > 3 ? '...' : ''}).`
          : err instanceof Error
          ? err.message
          : 'Network or asset decode interruption.';
      loadSub.textContent = 'ASSET STREAM INTERRUPTED';
      loadErrorBox.classList.remove('hidden');
      loadErrorBox.innerHTML = `
        <div class="mono" style="font-size:11px; color:#ff9e96;">${detail}</div>
        <div style="display:flex; gap:8px;">
          <button class="btn-tactical primary sm" id="btn-retry-assets" type="button">RETRY LOAD</button>
          <button class="btn-tactical sm" id="btn-reload-app" type="button">RELOAD PAGE</button>
        </div>
      `;
      loadErrorBox.querySelector('#btn-retry-assets')?.addEventListener('click', () => {
        void runAssetLoad();
      });
      loadErrorBox.querySelector('#btn-reload-app')?.addEventListener('click', () => {
        window.location.reload();
      });
    }
  };

  await runAssetLoad();

  // Main render & raid simulation loop
  let lastTime = performance.now();
  const minFrameMs = sceneRenderer.isSoftwareRenderer ? 240 : 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const elapsedMs = now - lastTime;
    if (elapsedMs < minFrameMs) return;
    const dt = Math.min(0.1, elapsedMs / 1000);
    lastTime = now;
    if (activeRaid && !sceneRenderer.isContextLost()) {
      hudUpdatedThisFrame = false;
      activeRaid.update(dt);
      if (activeRaid && !hudUpdatedThisFrame) {
        raidHud.update(activeRaid.getSnapshot());
      }
    }
  };
  requestAnimationFrame(loop);
}

bootstrap().catch((err) => {
  console.error('ASHLINE bootstrap error:', err);
});
