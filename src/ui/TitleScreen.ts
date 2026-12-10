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
        h('div', { class: 'seal', 'aria-hidden': 'true' }, '魔'),
        h('h1', {}, '魔法格鬥'),
        h('p', { class: 'sub' }, '元素・破壞・自由'),
        this.btn,
        h(
          'div',
          { class: 'title-controls' },
          h('span', {}, '滑鼠瞄準 · 左鍵普攻 · 右鍵技能 · 1–5／滾輪／Q E 揀元素'),
          h('span', {}, 'WASD 移動 · Space 跳／空中起飛 · C 下降 · Shift 衝刺／瞬移 · F 大招 · H 按鍵表'),
        ),
        this.status,
      ),
    );
    this.btn.addEventListener('click', () => this.onStart?.());
    parent.append(this.el);
  }

  setProgress(p: number, label: string): void {
    this.status.textContent = `${label}　${Math.round(p * 100)}%`;
  }

  /** 標題畫面已顯示、特效仍喺背景預熱：掣暫時唔俾撳，顯示準備進度 */
  setPreparing(p: number): void {
    this.btn.disabled = true;
    this.btn.textContent = `準備法術中 ${Math.round(p * 100)}%`;
    this.status.textContent = '建議外接滑鼠，觸控板亦可遊玩';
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
