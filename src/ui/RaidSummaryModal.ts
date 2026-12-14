import { audioManager } from '../audio/AudioManager';
import { CHAPTERS } from '../data/chapters';
import { LOOT_ITEMS } from '../data/items';
import { ChapterId, ItemStack, RaidResult } from '../types/game';

const CHAPTER_ARC_LABELS: Record<ChapterId, string> = {
  prologue: 'PROLOGUE: OUTSKIRTS',
  ch1: 'CH. I: PERIMETER',
  ch2: 'CH. II: INDUSTRIAL RING',
  ch3: 'CH. III: DOWNTOWN',
  ch4: 'CH. IV: GROUND ZERO',
};

export class RaidSummaryModal {
  readonly el: HTMLDivElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.id = 'summary-modal';
    this.el.className = 'modal-backdrop hidden';
  }

  show(result: RaidResult, onReturn: () => void): void {
    this.el.classList.remove('hidden');
    const ch = CHAPTERS[result.chapterId];
    const arcLabel = CHAPTER_ARC_LABELS[result.chapterId] ?? ch.numberLabel;
    const isEarlyExfil = Boolean(result.extracted && result.earlyExfil);
    const isFullClear = Boolean(result.extracted && !result.earlyExfil);

    const accentColor = isFullClear
      ? 'var(--emerald)'
      : isEarlyExfil
      ? 'var(--amber-bright)'
      : '#ff6256';
    const borderColor = isFullClear
      ? 'var(--emerald)'
      : isEarlyExfil
      ? 'var(--amber)'
      : 'var(--crimson)';

    const headline = isFullClear
      ? 'EXTRACTION CONFIRMED'
      : isEarlyExfil
      ? 'EARLY EXFIL // LOOT SECURED'
      : 'SIGNAL LOST // RUNNER KIA';

    const mins = Math.floor(result.durationSec / 60);
    const secs = String(Math.floor(result.durationSec % 60)).padStart(2, '0');

    const scripBadge = result.extracted
      ? `+${result.scripEarned} SCRIP`
      : `+${result.solidarityRation ?? result.scripEarned ?? 120} SC RATION`;

    const optTotal = ch.optionalObjectives?.length ?? 3;
    const optDone = Math.max(0, Math.min(optTotal, result.optionalObjectivesCompleted ?? 0));
    const optBonusScrip = Math.max(0, result.optionalBonusScrip ?? 0);

    const mult = result.blackoutMode ? 1.8 : 1.0;
    const extractedHaulVal = result.extracted
      ? Math.round(
          result.extractedItems.reduce((acc, s) => acc + (LOOT_ITEMS[s.itemId]?.value ?? 0) * s.qty, 0) *
            mult
        )
      : 0;
    const primaryBounty = isFullClear ? Math.round(ch.rewardScrip * mult) : 0;
    const intelBonusEst = result.extracted
      ? Math.max(0, result.scripEarned - primaryBounty - optBonusScrip - extractedHaulVal)
      : 0;

    const statusNotice = isFullClear
      ? `<div class="mono" style="font-size:11px; color:#8ef0b8; background:rgba(16,68,42,0.45); border:1px solid rgba(56,201,122,0.4); padding:6px 9px;">
           SECTOR OBJECTIVES VERIFIED. Extracted haul transferred to Station 14 Stash${result.blackoutMode ? ' (Blackout +80% value bonus applied)' : ''}.
         </div>`
      : isEarlyExfil
      ? `<div class="mono" style="font-size:11px; color:var(--amber-bright); background:rgba(116,66,16,0.38); border:1px solid rgba(244,173,84,0.45); padding:6px 9px;">
           EARLY EXFIL — Primary Objective Incomplete. Your backpack haul, gear, Optional Contract payouts, and Titanium Lockbox items were extracted, while next-chapter unlock requires full primary objective clear.
         </div>`
      : `<div class="mono" style="font-size:11px; color:#ff9e96; background:rgba(118,22,18,0.45); border:1px solid rgba(214,60,49,0.5); padding:6px 9px;">
           CAUSE: ${result.deathReason ?? 'Killed on surface'}. ${
             result.kitLost === false
               ? `Prologue Protection Active: primary weapon & armor preserved. Solidarity Ration (+${result.solidarityRation ?? 120} SC) issued.`
               : `Unsecured primary kit & backpack lost on surface. Station 14 Solidarity Ration (+${result.solidarityRation ?? 120} SC + M9-S Sidearm & Emergency Wrap/Flare) issued.`
           }
         </div>`;

    const renderItems = (items: ItemStack[], emptyMsg: string) =>
      items.length === 0
        ? `<div class="mono" style="font-size:10.5px; color:var(--text-muted); padding:6px 4px;">${emptyMsg}</div>`
        : items
            .map((s) => {
              const def = LOOT_ITEMS[s.itemId];
              const val = (def?.value ?? 0) * s.qty;
              return `
                <div class="item-row">
                  <span>
                    <span class="rarity-${def?.rarity ?? 'common'}">${def?.name ?? s.itemId} ×${s.qty}</span>
                    ${def?.craftMaterial ? '<span class="craft-mat-tag">CRAFT MAT</span>' : ''}
                  </span>
                  <span class="mono" style="color:var(--amber-bright);">${val} SC</span>
                </div>`;
            })
            .join('');

    this.el.innerHTML = `
      <div class="summary-card" style="border-color:${borderColor};">
        <div class="panel-head">
          <div>
            <div class="mono" style="font-size:10px; color:${accentColor}; letter-spacing:0.1em;">
              ${arcLabel} // ${ch.title.toUpperCase()} // ${mins}m ${secs}s
            </div>
            <h2 style="margin:2px 0 0; font-family:var(--font-display); font-size:22px; letter-spacing:0.1em; color:${accentColor};">
              ${headline}
            </h2>
          </div>
          <div class="mono" style="font-size:14px; font-weight:700; color:var(--amber-bright); text-align:right;">
            ${scripBadge}
          </div>
        </div>

        <div class="summary-body">
          ${statusNotice}

          <div class="panel-box" style="padding:7px 10px; gap:5px;">
            <div class="panel-title" style="font-size:11.5px;">CONTRACTS &amp; EXPLORATION INTEL BREAKDOWN</div>
            <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:5px;">
              <div class="item-row" style="padding:5px 8px;">
                <span class="meta" style="margin:0;">PRIMARY MISSION</span>
                <strong class="mono" style="font-size:10.5px; color:${isFullClear ? 'var(--emerald)' : 'var(--text-muted)'};">
                  ${isFullClear ? `✓ +${primaryBounty} SC` : result.objectiveComplete ? '✓ (KIA)' : 'INCOMPLETE'}
                </strong>
              </div>
              <div class="item-row" style="padding:5px 8px;">
                <span class="meta" style="margin:0;">OPTIONAL CONTRACTS</span>
                <strong class="mono" style="font-size:10.5px; color:${optDone > 0 ? 'var(--emerald)' : 'var(--amber-bright)'};">
                  ${optDone}/${optTotal} · +${result.extracted ? optBonusScrip : 0} SC
                </strong>
              </div>
              <div class="item-row" style="padding:5px 8px;">
                <span class="meta" style="margin:0;">RECON &amp; LOG INTEL</span>
                <strong class="mono" style="font-size:10.5px; color:var(--cyan);">
                  +${result.logsFound.length} LOGS${intelBonusEst > 0 ? ` · +${intelBonusEst} SC` : ''}
                </strong>
              </div>
            </div>
          </div>

          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(105px, 1fr)); gap:6px;">
            <div class="item-row" style="flex-direction:column; align-items:flex-start; gap:2px;">
              <span class="meta">HARVESTERS</span>
              <strong class="mono" style="color:var(--amber-bright); font-size:14px;">${result.kills.harvesters}</strong>
            </div>
            <div class="item-row" style="flex-direction:column; align-items:flex-start; gap:2px;">
              <span class="meta">STALKERS</span>
              <strong class="mono" style="color:#ff8459; font-size:14px;">${result.kills.stalkers}</strong>
            </div>
            <div class="item-row" style="flex-direction:column; align-items:flex-start; gap:2px;">
              <span class="meta">IRON CHOIR</span>
              <strong class="mono" style="color:#ff6a5e; font-size:14px;">${result.kills.ironChoir}</strong>
            </div>
            <div class="item-row" style="flex-direction:column; align-items:flex-start; gap:2px;">
              <span class="meta">ASH-RUNNERS</span>
              <strong class="mono" style="color:#d6be92; font-size:14px;">${result.kills.ashRunners}</strong>
            </div>
            <div class="item-row" style="flex-direction:column; align-items:flex-start; gap:2px;">
              <span class="meta">CONTRACTS</span>
              <strong class="mono" style="color:var(--emerald); font-size:14px;">${optDone}/${optTotal}</strong>
            </div>
          </div>

          <div class="hub-split">
            <div class="panel-box" style="padding:8px 10px;">
              <div class="panel-title">
                ${result.extracted ? 'EXTRACTED BACKPACK HAUL' : 'LOST ON SURFACE'}
              </div>
              ${renderItems(
                result.extracted ? result.extractedItems : result.lostItems,
                result.extracted ? 'No backpack items extracted.' : 'No unsecured items in backpack.'
              )}
            </div>
            <div class="panel-box" style="padding:8px 10px;">
              <div class="panel-title" style="color:var(--cyan);">
                TITANIUM LOCKBOX (ALWAYS SAVED)
              </div>
              ${renderItems(result.lockboxSaved, 'Lockbox was empty.')}
            </div>
          </div>
        </div>

        <div class="modal-footer" style="justify-content:flex-end;">
          <button class="btn-tactical primary" id="btn-summary-return" type="button">RETURN TO STATION 14</button>
        </div>
      </div>
    `;

    this.el.querySelector('#btn-summary-return')?.addEventListener('click', () => {
      audioManager.playSfx('ui_click');
      this.hide();
      onReturn();
    });
  }

  hide(): void {
    this.el.classList.add('hidden');
  }
}
