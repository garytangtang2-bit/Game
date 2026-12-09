import { h } from './dom';

/**
 * 大招運鏡上下黑邊（T14c）：約 2.35:1 電影畫幅。
 * - 只用 transform: scaleY 做展開／收起（合成層動畫，唔觸發排版）；
 * - 權重只喺變動超過 0.002 時寫入 DOM，每幀零配置以外亦唔會重複觸發樣式計算；
 * - 插喺暫停選單之前，暫停時選單仍然蓋喺黑邊上面。
 */
export class CinematicBars {
  readonly el: HTMLDivElement;
  private readonly top: HTMLDivElement;
  private readonly bottom: HTMLDivElement;
  private weight = 0;

  constructor(parent: HTMLElement) {
    this.top = h('div', { class: 'cine-bar top' });
    this.bottom = h('div', { class: 'cine-bar bottom' });
    this.el = h('div', { class: 'cine-bars', 'aria-hidden': 'true' }, this.top, this.bottom);
    parent.append(this.el);
    this.apply(0);
  }

  /** 黑邊展開程度（0 = 完全收起並隱藏，1 = 全畫幅） */
  setWeight(w: number): void {
    const c = w <= 0 ? 0 : w >= 1 ? 1 : w;
    if (Math.abs(c - this.weight) < 0.002 && !(c === 0 && this.weight !== 0)) return;
    this.apply(c);
  }

  get currentWeight(): number {
    return this.weight;
  }

  private apply(w: number): void {
    this.weight = w;
    const visible = w > 0.001;
    this.el.style.visibility = visible ? 'visible' : 'hidden';
    const tf = `scaleY(${w.toFixed(3)})`;
    this.top.style.transform = tf;
    this.bottom.style.transform = tf;
  }
}
