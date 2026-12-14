import { audioManager } from '../audio/AudioManager';
import { CHAPTERS } from '../data/chapters';
import { LOOT_ITEMS } from '../data/items';
import { RaidResult } from '../types/game';

export class RaidSummaryModal {
  readonly el: HTMLDivElement;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop hidden';
  }

  show(result: RaidResult, onReturn: () => void): void {
    this.el.classList.remove('hidden');
    const ch = CHAPTERS[result.chapterId];
    const renderItems = (items: { itemId: string; qty: number }[], emptyMsg: string) =>
      items.length === 0
        ? `<div class="mono" style="font-size:11px; color:var(--text-muted);">${emptyMsg}</div>`
        : items
            .map((s) => {
              const def = LOOT_ITEMS[s.itemId];
              return `<div class="item-row"><span>${def?.name ?? s.itemId} ×${s.qty}</span><span class="mono">${(def?.value ?? 0) * s.qty} SC</span></div>`;
            })
            .join('');

    this.el.innerHTML = `
      <div class="panel-box" style="width:min(600px, 95vw); max-height:88vh; overflow-y:auto; border-color:${result.extracted ? 'var(--emerald)' : 'var(--crimson)'};">
        <div class="panel-head">
          <div>
            <div class="mono" style="font-size:10px; color:${result.extracted ? 'var(--emerald)' : 'var(--crimson)'};">
              ${ch.numberLabel} // ${Math.floor(result.durationSec / 60)}m ${result.durationSec % 60}s ON SURFACE
            </div>
            <h2 style="margin:2px 0; font-family:var(--font-display); font-size:24px; letter-spacing:0.1em; color:${result.extracted ? 'var(--emerald)' : '#ff6859'};">
              ${result.extracted ? 'EXTRACTION CONFIRMED' : 'SIGNAL LOST // RUNNER KIA'}
            </h2>
          </div>
          <div class="mono" style="font-size:15px; color:#f0a44b;">+${result.scripEarned} SCRIP</div>
        </div>

        ${!result.extracted ? `<div class="mono" style="font-size:11px; color:#ff968c;">CAUSE: ${result.deathReason ?? 'Killed on surface'}. Station 14 solidarity ration (+120 SC & Emergency M9-S Kit) issued.</div>` : ''}

        <div class="mono" style="font-size:11px; color:#c8d0d8;">
          ELIMINATIONS — HARVESTERS: ${result.kills.harvesters} · STALKERS: ${result.kills.stalkers} · IRON CHOIR: ${result.kills.ironChoir} · ASH-RUNNERS: ${result.kills.ashRunners}
        </div>

        <div class="hub-split">
          <div>
            <div class="panel-title" style="margin-bottom:5px;">
              ${result.extracted ? 'EXTRACTED BACKPACK HAUL' : 'LOST ON SURFACE'}
            </div>
            ${renderItems(result.extracted ? result.extractedItems : result.lostItems, 'No items in backpack')}
          </div>
          <div>
            <div class="panel-title" style="margin-bottom:5px; color:var(--cyan);">
              TITANIUM LOCKBOX (ALWAYS SAVED)
            </div>
            ${renderItems(result.lockboxSaved, 'Lockbox was empty')}
          </div>
        </div>

        <div style="display:flex; justify-content:flex-end; margin-top:6px;">
          <button class="btn-tactical primary" id="btn-summary-return">RETURN TO STATION 14</button>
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
