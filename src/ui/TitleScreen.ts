import { h } from './dom';

/**
 * 開始畫面（里程碑 1 暫用）。
 * 里程碑 8 會換成完整簡介頁（立繪、三張資訊卡、毛筆載入條、水墨轉場），
 * 但「點擊開始 → 解鎖音訊 → 請求 Pointer Lock」的流程沿用這裡的介面。
 */
export class TitleScreen {
  readonly el: HTMLDivElement;
  private readonly btn: HTMLButtonElement;
  private readonly status: HTMLDivElement;
  onStart: (() => void) | null = null;

  constructor(parent: HTMLElement) {
    this.btn = h('button', { class: 'ink-btn', type: 'button', disabled: true }, '載入中');
    this.status = h('div', { class: 'status' });
    this.el = h('div', { class: 'title-screen' },
      h('div', { class: 'inner' },
        h('div', { class: 'seal', 'aria-hidden': 'true' }, '劍'),
        h('h1', {}, '暮鐘劍影'),
        h('p', { class: 'sub' }, '暮色水鄉　一劍問妖'),
        this.btn,
        this.status,
      ),
    );
    this.btn.addEventListener('click', () => this.onStart?.());
    parent.append(this.el);
  }

  setProgress(p: number, label: string): void {
    this.status.textContent = `${label}　${Math.round(p * 100)}%`;
  }

  setReady(): void {
    this.btn.disabled = false;
    this.btn.textContent = '開始遊戲';
    this.status.textContent = '建議外接滑鼠，觸控板亦可遊玩';
  }

  setMessage(msg: string): void {
    this.status.textContent = msg;
  }

  show(): void {
    this.el.classList.remove('hidden');
  }

  hide(): void {
    this.el.classList.add('hidden');
  }
}
