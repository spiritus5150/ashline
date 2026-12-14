import './styles/main.css';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { StatusBar } from '@capacitor/status-bar';
import { audioManager } from './audio/AudioManager';
import { assetLoader } from './core/AssetLoader';
import { inputManager } from './core/InputManager';
import { saveManager } from './core/SaveManager';
import { CHAPTERS } from './data/chapters';
import { RaidManager } from './gameplay/RaidManager';
import { SceneRenderer } from './rendering/SceneRenderer';
import { ChapterId, RaidResult } from './types/game';
import { BriefingOverlay } from './ui/BriefingOverlay';
import { RaidHUD } from './ui/RaidHUD';
import { RaidSummaryModal } from './ui/RaidSummaryModal';
import { ShelterHubUI } from './ui/ShelterHubUI';
import { TitleScreen } from './ui/TitleScreen';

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

  // First-gesture audio unlock
  const unlock = () => {
    audioManager.ensureContext();
    const s = saveManager.get().settings;
    audioManager.setVolumes(s.musicVol, s.sfxVol);
  };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  const sceneRenderer = new SceneRenderer(canvas);
  inputManager.attachCanvas(canvas);
  const s = saveManager.get().settings;
  inputManager.configure(s.touchMode, s.sensitivity, s.invertY);
  sceneRenderer.applyGraphicsPreset(s.graphics);

  window.addEventListener('resize', () => sceneRenderer.resize());

  let activeRaid: RaidManager | null = null;

  const briefing = new BriefingOverlay();
  const raidHud = new RaidHUD();
  const summaryModal = new RaidSummaryModal();
  let hub!: ShelterHubUI;
  let titleScreen!: TitleScreen;

  const startRaid = (chapterId: ChapterId, blackoutMode: boolean) => {
    if (activeRaid) {
      activeRaid.dispose();
      activeRaid = null;
    }
    titleScreen.hide();
    hub.hide();

    activeRaid = new RaidManager(chapterId, blackoutMode, sceneRenderer, (result: RaidResult) => {
      raidHud.detachRaid();
      if (activeRaid) {
        activeRaid.dispose();
        activeRaid = null;
      }
      summaryModal.show(result, () => {
        hub.show();
      });
    });

    raidHud.attachRaid(activeRaid);
    inputManager.setActive(true);
  };

  const openBriefingAndDeploy = (chapterId: ChapterId, blackoutMode: boolean) => {
    const ch = CHAPTERS[chapterId];
    briefing.show(
      ch,
      blackoutMode,
      () => startRaid(chapterId, blackoutMode),
      () => {
        if (!activeRaid) hub.show();
      }
    );
  };

  hub = new ShelterHubUI(
    (cid, blackout) => openBriefingAndDeploy(cid, blackout),
    () => {
      hub.hide();
      titleScreen.render(
        () => {
          titleScreen.hide();
          hub.show();
        },
        () => openBriefingAndDeploy('prologue', false)
      );
      titleScreen.show();
    }
  );

  titleScreen = new TitleScreen(
    () => {
      titleScreen.hide();
      hub.show();
    },
    () => {
      titleScreen.hide();
      openBriefingAndDeploy('prologue', false);
    }
  );

  appEl.appendChild(titleScreen.el);
  appEl.appendChild(hub.el);
  appEl.appendChild(raidHud.el);
  appEl.appendChild(briefing.el);
  appEl.appendChild(summaryModal.el);

  window.addEventListener('keydown', (e) => raidHud.handleKeyboardToggles(e));

  // Preload all 12 Blender GLBs & 5 PBR texture sets
  await assetLoader.preloadAll(sceneRenderer.getMaxAnisotropy(), (pct, label) => {
    loadFill.style.width = `${pct}%`;
    loadSub.textContent = `${pct}% // ${label.toUpperCase()}`;
  });

  loadEl.classList.add('hidden');
  titleScreen.show();

  let lastTime = performance.now();
  const minFrameMs = sceneRenderer.isSoftwareRenderer ? 240 : 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const elapsedMs = now - lastTime;
    if (elapsedMs < minFrameMs) return;
    const dt = elapsedMs / 1000;
    lastTime = now;
    if (activeRaid) {
      activeRaid.update(dt);
      raidHud.update(activeRaid.getHudSnapshot());
    }
  };
  requestAnimationFrame(loop);
}

bootstrap().catch((err) => {
  console.error('ASHLINE bootstrap error:', err);
});
