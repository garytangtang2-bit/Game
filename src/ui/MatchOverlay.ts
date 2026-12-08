import { h } from './dom';

/**
 * 開局倒數橫幅（「3、2、1、開戰！」）與勝負結算畫面（「勝利」／「敗北」＋「再來一局」）。
 */
export class MatchOverlay {
  private readonly banner: HTMLDivElement;
  private readonly resultEl: HTMLDivElement;
  private readonly resultTitle: HTMLHeadingElement;
  onRematch: (() => void) | null = null;
  onToTitle: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.banner = h('div', { class: 'countdown-banner' }, '');
    this.resultTitle = h('h2', { class: 'match-result-title' }, '勝利');

    const rematchBtn = h('button', { class: 'ink-btn', type: 'button' }, '再來一局');
    rematchBtn.addEventListener('click', () => this.onRematch?.());
    const titleBtn = h('button', { class: 'ink-btn', type: 'button' }, '返回標題');
    titleBtn.addEventListener('click', () => this.onToTitle?.());

    this.resultEl = h(
      'div',
      { class: 'match-result' },
      h('div', { class: 'match-result-card' }, this.resultTitle, rematchBtn, titleBtn),
    );
    parent.append(this.banner, this.resultEl);
  }

  /** 顯示或隱藏開局倒數文字 */
  setCountdownText(text: string | null): void {
    if (!text) {
      this.banner.classList.remove('show');
      return;
    }
    this.banner.textContent = text;
    this.banner.classList.add('show');
  }

  /** 顯示勝負結算畫面 */
  showResult(victory: boolean): void {
    this.banner.classList.remove('show');
    this.resultTitle.textContent = victory ? '勝利' : '敗北';
    this.resultTitle.classList.toggle('win', victory);
    this.resultTitle.classList.toggle('lose', !victory);
    this.resultEl.classList.add('open');
  }

  hideAll(): void {
    this.banner.classList.remove('show');
    this.resultEl.classList.remove('open');
  }
}
