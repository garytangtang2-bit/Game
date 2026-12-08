import { h } from './dom';

/**
 * 遊戲中 HUD：體力條（懸浮滑翔消耗／落地回復）、衝刺冷卻提示、操作說明。
 */
export class Hud {
  readonly el: HTMLDivElement;
  private readonly staminaFill: HTMLDivElement;
  private readonly dashLabel: HTMLSpanElement;

  constructor(parent: HTMLElement) {
    this.staminaFill = h('div', { class: 'hud-bar-fill' });
    this.dashLabel = h('span', { class: 'hud-dash-status' }, '衝刺 就緒');
    this.el = h(
      'div',
      { class: 'hud hidden' },
      h(
        'div',
        { class: 'hud-meters' },
        h('div', { class: 'hud-label' }, h('span', {}, '懸浮體力'), this.dashLabel),
        h('div', { class: 'hud-bar' }, this.staminaFill),
      ),
      h(
        'div',
        { class: 'hud-controls' },
        'WASD 移動 ｜ Space 跳躍／二段跳／按住懸浮 ｜ Shift 衝刺 ｜ 左／右鍵・Q・E・F 技能（預留） ｜ Esc 暫停',
      ),
    );
    parent.append(this.el);
  }

  setVisible(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
  }

  update(stamina: number, staminaMax: number, dashCooldown: number, hovering: boolean): void {
    const pct = Math.max(0, Math.min(100, (stamina / Math.max(1, staminaMax)) * 100));
    this.staminaFill.style.transform = `scaleX(${pct / 100})`;
    this.staminaFill.classList.toggle('active', hovering);
    if (dashCooldown > 0.02) {
      this.dashLabel.textContent = `衝刺 ${dashCooldown.toFixed(1)}s`;
      this.dashLabel.classList.add('cooling');
    } else {
      this.dashLabel.textContent = '衝刺 就緒';
      this.dashLabel.classList.remove('cooling');
    }
  }
}
