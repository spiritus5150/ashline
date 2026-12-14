import { audioManager } from '../audio/AudioManager';
import { saveManager } from '../core/SaveManager';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export interface TitleScreenCallbacks {
  onEnterHub: () => void;
  onStartPrologue: () => void;
  onOpenSettings: () => void;
  onRequestConfirm: (req: ConfirmRequest) => void;
}

export class TitleScreen {
  readonly el: HTMLDivElement;
  private callbacks: TitleScreenCallbacks;

  constructor(callbacks: TitleScreenCallbacks) {
    this.el = document.createElement('div');
    this.el.id = 'title-screen';
    this.el.className = 'screen-overlay hidden';
    this.callbacks = callbacks;
    this.render();
  }

  render(): void {
    const save = saveManager.get();
    const isFresh = save.stats.raids === 0 && !save.tutorialDone;
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((navigator as unknown as { standalone?: boolean }).standalone);

    this.el.innerHTML = `
      <div class="title-bg" style="background-image:url('./assets/art/title_keyart.jpg')"></div>
      <div class="title-scrim"></div>
      <div class="title-content">
        <div class="title-top-bar">
          <div class="title-kicker">STATION 14 // DAY 47 · ACOUSTIC ALERT LEVEL IV</div>
          <div style="display:flex; align-items:center; gap:6px;">
            <button class="hud-pill-btn accent-emerald" id="btn-title-audio" type="button">AUDIO READY</button>
          </div>
        </div>

        <div class="title-lower-deck">
          <div class="title-hero">
            <div class="title-subtitle-arc">OUTSKIRTS TO GROUND ZERO · SURVIVAL EXTRACTION</div>
            <h1 class="title-logo">ASHLINE</h1>
            <p class="title-tagline">
              Day 47 after the First Harmonic. Scavenge rain-soaked suburbs to Ground Zero, field-craft scarce supplies, and survive 34-meter TriPods hunting every acoustic signature.
            </p>
          </div>
          <div class="title-actions">
            <button class="btn-tactical primary" id="btn-title-play" type="button">
              ${isFresh ? 'BEGIN PROLOGUE' : 'ENTER STATION 14'}
            </button>
            ${
              isFresh
                ? '<button class="btn-tactical" id="btn-title-hub" type="button">STATION 14 BUNKER</button>'
                : '<button class="btn-tactical" id="btn-title-prologue" type="button">REPLAY PROLOGUE</button>'
            }
            <button class="btn-tactical" id="btn-title-settings" type="button">SETTINGS</button>
            <button class="btn-tactical" id="btn-title-reset" type="button">NEW CAMPAIGN</button>
          </div>
          <div class="title-footer">
            <span>ADAPTIVE ORCHESTRAL SCORE</span>
            <span>${save.stats.extractions} EXTRACTIONS // ${save.stats.tripodsDestroyed} TRIPODS DOWN // ${save.discoveredLogs.length}/10 LOGS</span>
            ${
              isIOS && !isStandalone
                ? '<span style="color:var(--amber-bright);">SAFARI TIP: SHARE → ADD TO HOME SCREEN FOR FULLSCREEN</span>'
                : ''
            }
          </div>
        </div>
      </div>
    `;

    this.el.querySelector('#btn-title-audio')?.addEventListener('click', (e) => {
      audioManager.ensureContext();
      audioManager.setMusicMood('menu');
      audioManager.playSfx('ui_click');
      const btn = e.currentTarget as HTMLButtonElement;
      btn.textContent = 'AUDIO ACTIVE';
    });

    this.el.querySelector('#btn-title-settings')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      this.callbacks.onOpenSettings();
    });

    this.el.querySelector('#btn-title-play')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      if (isFresh) this.callbacks.onStartPrologue();
      else this.callbacks.onEnterHub();
    });

    this.el.querySelector('#btn-title-hub')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      this.callbacks.onEnterHub();
    });

    this.el.querySelector('#btn-title-prologue')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      this.callbacks.onStartPrologue();
    });

    this.el.querySelector('#btn-title-reset')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      const doReset = () => {
        saveManager.resetCampaign();
        this.render();
        this.callbacks.onStartPrologue();
      };
      if (save.stats.raids === 0 && save.completedChapters.length === 0) {
        doReset();
      } else {
        this.callbacks.onRequestConfirm({
          title: 'START NEW CAMPAIGN?',
          message:
            'This erases your current Station 14 Scrip, unlocked weapons, stash, bunker upgrades, and Signal Logs, then drops you into Day 47: Oakridge Suburbs with lean hardcore survival rations.',
          confirmLabel: 'RESET & BEGIN PROLOGUE',
          danger: true,
          onConfirm: doReset,
        });
      }
    });
  }

  show(): void {
    this.render();
    this.el.classList.remove('hidden');
    audioManager.setMusicMood('menu');
  }

  hide(): void {
    this.el.classList.add('hidden');
  }
}
