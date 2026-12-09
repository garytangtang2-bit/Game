import { h } from './dom';

/**
 * 主角受擊畫面邊緣紅色暈光（T13b）：
 * - hit(strength)：即時彈出，強度跟傷害（-110 約 0.45、重擊 -340 以上接近 1），約 0.65 秒 ease 走；
 * - 血量低於 30%：持續心跳式淡紅脈動（雙拍，每 0.9 秒一次），血越少越明顯；
 * - 純 CSS radial-gradient + opacity，唔擋中間準星、唔攔滑鼠；只喺數值有變先寫 DOM。
 */
const STYLE_ID = 'hurt-vignette-style';
const CSS = `
.hurt-vignette {
  position: absolute;
  inset: 0;
  pointer-events: none !important;
  opacity: 0;
  will-change: opacity;
  background:
    radial-gradient(ellipse 72% 66% at 50% 50%, rgba(120, 0, 0, 0) 40%, rgba(170, 10, 12, 0.55) 70%, rgba(100, 0, 4, 0.95) 100%);
  box-shadow: inset 0 0 120px 30px rgba(220, 14, 20, 0.65);
  mix-blend-mode: normal;
}
.hurt-vignette .hurt-vignette-hot {
  position: absolute;
  inset: 0;
  opacity: 0;
  background: radial-gradient(ellipse 80% 74% at 50% 50%, rgba(255, 40, 30, 0) 60%, rgba(255, 52, 36, 0.5) 100%);
  mix-blend-mode: screen;
}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = CSS;
  document.head.append(st);
}

export class HurtVignette {
  readonly el: HTMLDivElement;
  private readonly hot: HTMLDivElement;
  private flash = 0;
  private flashPeak = 0;
  private flashAge = 0;
  private flashDur = 0.65;
  private clock = 0;
  private lastOpacity = -1;
  private lastHot = -1;

  constructor(parent: HTMLElement) {
    ensureStyle();
    this.hot = h('div', { class: 'hurt-vignette-hot' });
    this.el = h('div', { class: 'hurt-vignette', 'aria-hidden': 'true' }, this.hot);
    parent.append(this.el);
  }

  /** 受擊：strength 0..1（由傷害換算）；取較強者，重擊會持續耐啲 */
  hit(strength: number): void {
    const s = Math.max(0, Math.min(1, strength));
    if (s >= this.flash) {
      this.flashPeak = s;
      this.flash = s;
      this.flashAge = 0;
      this.flashDur = 0.5 + s * 0.35;
    }
  }

  /** 每幀更新（真實時間）；hpRatio 0..1 */
  update(dt: number, hpRatio: number): void {
    this.clock += dt;
    if (this.flash > 0) {
      this.flashAge += dt;
      const t = Math.min(1, this.flashAge / this.flashDur);
      this.flash = t >= 1 ? 0 : this.flashPeak * Math.pow(1 - t, 1.7);
    }
    // 低血心跳：雙拍包絡（主拍＋細拍），血越少基準越高
    let pulse = 0;
    if (hpRatio > 0 && hpRatio < 0.3) {
      const danger = 1 - hpRatio / 0.3;
      const ph = (this.clock / 0.9) % 1;
      const beat = Math.exp(-Math.pow((ph - 0.08) / 0.06, 2)) + 0.6 * Math.exp(-Math.pow((ph - 0.3) / 0.06, 2));
      pulse = 0.16 + danger * 0.16 + beat * (0.12 + danger * 0.14);
    }
    const opacity = Math.min(1, Math.max(this.flash, pulse));
    const hot = this.flash * 0.9;
    this.write(opacity, hot);
  }

  reset(): void {
    this.flash = 0;
    this.flashPeak = 0;
    this.flashAge = 0;
    this.write(0, 0);
  }

  get currentOpacity(): number {
    return Math.max(0, this.lastOpacity);
  }

  private write(opacity: number, hot: number): void {
    if (Math.abs(opacity - this.lastOpacity) > 0.004) {
      this.lastOpacity = opacity < 0.004 ? 0 : opacity;
      this.el.style.opacity = this.lastOpacity.toFixed(3);
    }
    if (Math.abs(hot - this.lastHot) > 0.004) {
      this.lastHot = hot < 0.004 ? 0 : hot;
      this.hot.style.opacity = this.lastHot.toFixed(3);
    }
  }
}
