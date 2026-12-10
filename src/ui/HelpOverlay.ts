import { h } from './dom';
import type { ReadonlyUiState } from './UiState';

const KEYBIND_ROWS: readonly (readonly [string, string])[] = [
  ['滑鼠移動', '轉動鏡頭與瞄準'],
  ['左鍵（撳住）', '身邊展開法陣，放手齊射（最多 12 發）'],
  ['右鍵', '揮能量刃：切開 Boss 能量球／擲石，近身斬 Boss'],
  ['撳住右鍵', '符文盾：擋住正面攻擊'],
  ['1–5', '直接施放對應技能（火／冰／雷／風／土）'],
  ['滾輪 ／ Q E', '切換普攻元素'],
  ['WASD', '移動／飛行方向'],
  ['Space', '跳躍／空中起飛／上升'],
  ['C', '飛行下降'],
  ['Shift', '地面衝刺／飛行瞬移（撳住連閃）'],
  ['F', '施放大招（儲能 100%）'],
  ['P', '進入／退出展示模式（凍結畫面自由鏡頭）'],
  ['H', '顯示／隱藏按鍵表（展示模式切換介面）'],
  ['Esc', '暫停選單'],
];

/**
 * 按鍵表 Overlay（H 鍵切換）與開局前 6 秒自動顯示嘅細版操作提示。
 * 純 CSS opacity／transform 切換，不觸發 layout 重算。
 */
export class HelpOverlay {
  readonly el: HTMLDivElement;
  private readonly modal: HTMLDivElement;
  private readonly introCard: HTMLDivElement;
  private introTimer = 0;
  private visible = false;

  constructor(parent: HTMLElement) {
    const rows = KEYBIND_ROWS.map(([key, desc]) =>
      h('div', { class: 'help-row' }, h('kbd', { class: 'help-key' }, key), h('span', { class: 'help-desc' }, desc)),
    );
    this.modal = h(
      'div',
      { class: 'help-overlay', 'aria-hidden': 'true' },
      h(
        'div',
        { class: 'help-card' },
        h('div', { class: 'help-header' }, h('h3', { class: 'help-title' }, '操作按鍵表'), h('span', { class: 'help-close-hint' }, '按 H 關閉')),
        h('div', { class: 'help-grid' }, ...rows),
      ),
    );
    this.introCard = h(
      'div',
      { class: 'help-intro-toast', 'aria-hidden': 'true' },
      h('div', { class: 'help-intro-title' }, '快速操作'),
      h('div', { class: 'help-intro-line' }, '左鍵 普攻 · 右鍵 劍（撳住擋） · 1–5 放技能 · F 大招'),
      h('div', { class: 'help-intro-line' }, 'Space 跳／空中起飛 · Shift 衝刺／瞬移 · F 大招 · H 按鍵表'),
    );
    this.el = h('div', { class: 'help-root' }, this.modal, this.introCard);
    parent.append(this.el);
  }

  /** 開局進入遊玩時呼叫：自動顯示 6 秒細版提示 */
  triggerIntroHint(): void {
    this.introTimer = 6.0;
    this.introCard.classList.add('show');
    this.introCard.setAttribute('aria-hidden', 'false');
  }

  hideAll(): void {
    this.introTimer = 0;
    this.introCard.classList.remove('show');
    this.introCard.setAttribute('aria-hidden', 'true');
    this.setModalVisible(false);
  }

  update(dt: number, uiState: ReadonlyUiState, playing: boolean): void {
    if (!playing) {
      if (this.visible) this.setModalVisible(false);
      if (this.introTimer > 0) {
        this.introTimer = 0;
        this.introCard.classList.remove('show');
        this.introCard.setAttribute('aria-hidden', 'true');
      }
      return;
    }
    if (this.visible !== uiState.helpVisible) {
      this.setModalVisible(uiState.helpVisible);
    }
    if (this.introTimer > 0) {
      this.introTimer = Math.max(0, this.introTimer - dt);
      if (this.introTimer === 0 || uiState.helpVisible) {
        this.introCard.classList.remove('show');
        this.introCard.setAttribute('aria-hidden', 'true');
      }
    }
  }

  private setModalVisible(show: boolean): void {
    this.visible = show;
    this.modal.classList.toggle('open', show);
    this.modal.setAttribute('aria-hidden', show ? 'false' : 'true');
  }
}
