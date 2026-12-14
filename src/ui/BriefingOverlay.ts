import { audioManager } from '../audio/AudioManager';
import { ChapterDef } from '../types/game';

export class BriefingOverlay {
  readonly el: HTMLDivElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop hidden';
  }

  show(chapter: ChapterDef, blackoutMode: boolean, onDeploy: () => void, onCancel: () => void): void {
    this.el.classList.remove('hidden');
    const linesHtml = chapter.briefingLines
      .map(
        (line) => `
        <div style="border-left:2px solid #d8832c; padding-left:9px; margin-bottom:8px;">
          <div class="mono" style="font-size:10px; color:#f0a44b;">${line.speaker}</div>
          <div style="font-size:12px; color:#d7dfe6; line-height:1.4;">${line.text}</div>
        </div>`
      )
      .join('');

    this.el.innerHTML = `
      <div class="briefing-card">
        <div class="briefing-art" style="background-image:url('${chapter.artPath}')"></div>
        <div class="briefing-body">
          <div>
            <div class="mono" style="font-size:10px; color:#f0a44b; letter-spacing:0.12em;">
              ${chapter.numberLabel} ${blackoutMode ? ' // BLACKOUT PROTOCOL (+80% VALUE)' : ''}
            </div>
            <h2 style="margin:3px 0 4px; font-family:var(--font-display); letter-spacing:0.08em; font-size:22px;">
              ${chapter.title}
            </h2>
            <div class="mono" style="font-size:10px; color:var(--text-muted); margin-bottom:10px;">
              ${chapter.subtitle}
            </div>
            ${linesHtml}
            <div class="mono" style="font-size:10px; color:#9eb2c4; margin-top:8px;">
              THREAT INTEL: ${chapter.harvesters} HARVESTER · ${chapter.stalkers} STALKER · ${chapter.ashRunners} ASH-RUNNERS · ${chapter.ironChoir} IRON CHOIR
            </div>
          </div>
          <div style="display:flex; gap:8px; justify-content:flex-end;">
            <button class="btn-tactical" id="btn-brief-cancel">ABORT</button>
            <button class="btn-tactical primary" id="btn-brief-deploy">INSERT INTO SECTOR</button>
          </div>
        </div>
      </div>
    `;

    this.el.querySelector('#btn-brief-cancel')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.hide();
      onCancel();
    });
    this.el.querySelector('#btn-brief-deploy')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.hide();
      onDeploy();
    });
  }

  hide(): void {
    this.el.classList.add('hidden');
  }
}
