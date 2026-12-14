import { audioManager } from '../audio/AudioManager';
import { ChapterDef, ChapterId } from '../types/game';

const POI_TAG: Record<string, string> = {
  med: 'MED',
  armory: 'ARMORY',
  salvage: 'SALVAGE',
  alien: 'ALIEN',
  objective: 'OBJECTIVE',
  extract: 'EXTRACT',
};

const CHAPTER_ARC_LABELS: Record<ChapterId, string> = {
  prologue: 'PROLOGUE: OUTSKIRTS',
  ch1: 'CH. I: PERIMETER',
  ch2: 'CH. II: INDUSTRIAL RING',
  ch3: 'CH. III: DOWNTOWN',
  ch4: 'CH. IV: GROUND ZERO',
};

export class BriefingOverlay {
  readonly el: HTMLDivElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'briefing-modal';
    this.el.className = 'modal-backdrop hidden';
  }

  show(chapter: ChapterDef, blackoutMode: boolean, onDeploy: () => void, onCancel: () => void): void {
    const effectiveBlackout = chapter.isTutorial ? false : blackoutMode;
    const mult = effectiveBlackout ? 1.8 : 1.0;
    const effectiveReward = Math.round(chapter.rewardScrip * mult);
    const arcLabel = CHAPTER_ARC_LABELS[chapter.id] ?? chapter.numberLabel;

    this.el.classList.remove('hidden');

    const objHtml = chapter.objectives
      .map(
        (o) => `
          <div class="mono" style="font-size:10.5px; color:#d8e6f2; display:flex; gap:6px; align-items:flex-start;">
            <span style="color:var(--cyan);">▸</span>
            <span>${o.label}</span>
          </div>`
      )
      .join('');

    const optList = chapter.optionalObjectives ?? [];
    const optTotalBonus = optList.reduce((acc, o) => acc + Math.round(o.bonusScrip * mult), 0);
    const optHtml =
      optList.length > 0
        ? `
          <div class="briefing-contracts-box">
            <div class="mono" style="font-size:9.5px; color:var(--amber-bright); letter-spacing:0.1em; display:flex; justify-content:space-between; gap:8px;">
              <span>OPTIONAL SANDBOX CONTRACTS (${optList.length})</span>
              <span>UP TO +${optTotalBonus} SC</span>
            </div>
            ${optList
              .map((opt) => {
                const bonus = Math.round(opt.bonusScrip * mult);
                return `
                  <div class="briefing-contract-row">
                    <span><span style="color:var(--amber-bright);">◇</span> ${opt.label}</span>
                    <span style="color:var(--emerald); flex-shrink:0;">+${bonus} SC</span>
                  </div>`;
              })
              .join('')}
          </div>`
        : '';

    const poiHtml = chapter.pois
      .map(
        (p) =>
          `<span class="badge-chip poi-${p.category}">${POI_TAG[p.category] ?? p.category.toUpperCase()} · ${p.name}</span>`
      )
      .join('');

    const linesHtml = chapter.briefingLines
      .map(
        (line) => `
          <div style="border-left:2px solid var(--amber); padding-left:9px; margin-bottom:5px;">
            <div class="mono" style="font-size:9.5px; color:var(--amber-bright);">${line.speaker}</div>
            <div style="font-size:11.5px; color:#d5dee7; line-height:1.36;">${line.text}</div>
          </div>`
      )
      .join('');

    const hazardBadges: string[] = [];
    if (effectiveBlackout) {
      hazardBadges.push('<span class="badge-chip hazard">BLACKOUT PROTOCOL (+80% VALUE)</span>');
    }
    if (chapter.hasThermalSweep) {
      hazardBadges.push('<span class="badge-chip hazard">⚠ THERMAL SWEEP HAZARD</span>');
    }
    if (chapter.hasSupplyDrop) {
      hazardBadges.push('<span class="badge-chip event">★ VANGUARD SUPPLY DROPS</span>');
    }
    if (chapter.bossName) {
      hazardBadges.push(`<span class="badge-chip hazard">☠ APEX: ${chapter.bossName}</span>`);
    }

    const districtCount = chapter.neighborhoodCount ?? chapter.pois.length;
    const enterablePart = chapter.enterableCount
      ? ` · ${chapter.enterableCount} ENTERABLE BUILDINGS`
      : '';
    const scaleTelemetry = `${chapter.mapSize}×${chapter.mapSize}m · ${districtCount} DISTRICTS${enterablePart}`;

    this.el.innerHTML = `
      <div class="briefing-card">
        <div class="briefing-main">
          <div class="briefing-art" style="background-image:url('${chapter.artPath}')">
            <div class="briefing-art-overlay">
              <div class="mono" style="font-size:9.5px; font-weight:700; color:var(--amber-bright); letter-spacing:0.12em;">
                ${arcLabel}
              </div>
              <div style="font-family:var(--font-display); font-size:19px; letter-spacing:0.07em; line-height:1.05; color:#fff;">
                ${chapter.title}
              </div>
              <div class="mono" style="font-size:9.2px; color:#c6d2de;">
                ${chapter.subtitle}
              </div>
              <div class="mono" style="font-size:8.8px; color:var(--cyan); letter-spacing:0.05em; margin-top:2px;">
                ${scaleTelemetry}
              </div>
            </div>
          </div>

          <div class="briefing-body">
            ${
              hazardBadges.length > 0
                ? `<div style="display:flex; flex-wrap:wrap; gap:5px;">${hazardBadges.join('')}</div>`
                : ''
            }

            <div class="briefing-advisory">
              <strong style="color:var(--amber-bright);">LEAN RATIONS:</strong> Scavenge homes, trunks &amp; cabinets. Field-craft supplies in Pack<span class="kb-hint"> [B]</span>.
            </div>

            <div style="background:rgba(16,22,30,0.85); border:1px solid var(--border-dim); padding:6px 9px; display:flex; flex-direction:column; gap:3px;">
              <div class="mono" style="font-size:9.5px; color:var(--cyan); letter-spacing:0.1em;">PRIMARY OBJECTIVES</div>
              ${objHtml}
            </div>

            ${optHtml}

            <div>${linesHtml}</div>

            <div>
              <div class="mono" style="font-size:9.5px; color:var(--text-muted); letter-spacing:0.1em; margin-bottom:4px;">
                RECON DISTRICTS (${scaleTelemetry})
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:4px;">${poiHtml}</div>
            </div>

            <div class="mono" style="font-size:9.8px; color:#9eb2c4; padding-top:4px; border-top:1px solid rgba(255,255,255,0.06);">
              THREAT TELEMETRY: ${chapter.harvesters} HARVESTER · ${chapter.stalkers} STALKER · ${chapter.ashRunners} ASH-RUNNERS · ${chapter.ironChoir} IRON CHOIR · EXFIL ${chapter.extractDelaySec}s
            </div>
          </div>
        </div>

        <div class="briefing-actions">
          <div class="mono" style="font-size:10.5px; color:var(--amber-bright);">
            BOUNTY: +${effectiveReward} SC${optTotalBonus > 0 ? ` <span style="color:var(--emerald);">(+${optTotalBonus} SC CONTRACTS)</span>` : ''}
          </div>
          <div style="display:flex; gap:8px;">
            <button class="btn-tactical sm" id="btn-brief-cancel" type="button">BACK</button>
            <button class="btn-tactical primary sm" id="btn-brief-deploy" type="button">INSERT INTO SECTOR</button>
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
