import { audioManager } from '../audio/AudioManager';
import { CHAPTERS } from '../data/chapters';
import { LOOT_ITEMS } from '../data/items';
import { ItemStack, RaidResult } from '../types/game';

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

    const statusNotice = isFullClear
      ? `<div class="mono" style="font-size:11px; color:#8ef0b8; background:rgba(16,68,42,0.45); border:1px solid rgba(56,201,122,0.4); padding:6px 9px;">
           SECTOR OBJECTIVES VERIFIED. Extracted haul transferred to Station 14 Stash${result.blackoutMode ? ' (Blackout +80% value bonus applied)' : ''}.
         </div>`
      : isEarlyExfil
      ? `<div class="mono" style="font-size:11px; color:var(--amber-bright); background:rgba(116,66,16,0.38); border:1px solid rgba(244,173,84,0.45); padding:6px 9px;">
           EARLY EXFIL — Objective Incomplete. Your backpack haul, gear, and Titanium Lockbox items were safely extracted, but chapter progression remains unlocked only on full objective clear.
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
                  <span class="rarity-${def?.rarity ?? 'common'}">${def?.name ?? s.itemId} ×${s.qty}</span>
                  <span class="mono" style="color:var(--amber-bright);">${val} SC</span>
                </div>`;
            })
            .join('');

    this.el.innerHTML = `
      <div class="summary-card" style="border-color:${borderColor};">
        <div class="panel-head">
          <div>
            <div class="mono" style="font-size:10px; color:${accentColor}; letter-spacing:0.1em;">
              ${ch.numberLabel} // ${ch.title.toUpperCase()} // ${mins}m ${secs}s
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

          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(110px, 1fr)); gap:6px;">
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
              <span class="meta">SIGNAL LOGS</span>
              <strong class="mono" style="color:var(--cyan); font-size:14px;">+${result.logsFound.length}</strong>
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
