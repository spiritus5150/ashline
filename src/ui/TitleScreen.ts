import { audioManager } from '../audio/AudioManager';
import { saveManager } from '../core/SaveManager';

export class TitleScreen {
  readonly el: HTMLDivElement;

  constructor(onEnterHub: () => void, onStartPrologue: () => void) {
    this.el = document.createElement('div');
    this.el.className = 'screen-overlay';
    this.render(onEnterHub, onStartPrologue);
  }

  render(onEnterHub: () => void, onStartPrologue: () => void): void {
    const save = saveManager.get();
    const isFresh = save.stats.raids === 0 && !save.tutorialDone;
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone;

    this.el.innerHTML = `
      <div class="title-bg" style="background-image:url('./assets/art/title_keyart.jpg')"></div>
      <div class="title-scrim"></div>
      <div class="title-content">
        <div>
          <div class="title-kicker">SECTOR 04 // SURFACE EXTRACTION SURVIVAL</div>
          <h1 class="title-logo">ASHLINE</h1>
          <p class="title-tagline">
            Day 47 after the First Harmonic. Scavenge the ash-choked surface, outwit ruthless survivor factions, and evade the 34-meter alien TriPods hunting every acoustic signature.
          </p>
          <div class="title-actions">
            <button class="btn-tactical primary" id="btn-title-play">
              ${isFresh ? 'BEGIN PROLOGUE // TUTORIAL' : 'ENTER STATION 14 BUNKER'}
            </button>
            ${!isFresh ? '<button class="btn-tactical" id="btn-title-prologue">REPLAY PROLOGUE</button>' : ''}
            <button class="btn-tactical" id="btn-title-reset">NEW CAMPAIGN</button>
          </div>
        </div>
        <div class="title-footer">
          <span>ORCHESTRAL & CHOIR SCORE ACTIVE</span>
          <span>${save.stats.extractions} EXTRACTIONS // ${save.stats.tripodsDestroyed} TRIPODS DOWN</span>
          ${isIOS && !isStandalone ? '<span style="color:#f0a44b;">SAFARI TIP: SHARE → ADD TO HOME SCREEN FOR FULLSCREEN</span>' : ''}
        </div>
      </div>
    `;

    this.el.querySelector('#btn-title-play')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      if (isFresh) onStartPrologue();
      else onEnterHub();
    });

    this.el.querySelector('#btn-title-prologue')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      onStartPrologue();
    });

    this.el.querySelector('#btn-title-reset')?.addEventListener('click', () => {
      audioManager.ensureContext();
      audioManager.playSfx('ui_click');
      if (save.stats.raids === 0 || window.confirm('Reset campaign progression, stash, and bunker upgrades?')) {
        saveManager.resetCampaign();
        onEnterHub();
      }
    });
  }

  show(): void {
    this.el.classList.remove('hidden');
    audioManager.setMusicMood('menu');
  }

  hide(): void {
    this.el.classList.add('hidden');
  }
}
