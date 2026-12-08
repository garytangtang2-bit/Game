import { h } from './dom';

/**
 * 飛行 Shift 加速時嘅螢幕邊緣速度線（screen-space，純 SVG + CSS opacity／transform，唔擋中間準星）。
 */
export class SpeedLines {
  readonly el: HTMLDivElement;
  private weight = 0;

  constructor(parent: HTMLElement) {
    const rays: string[] = [];
    const count = 36;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const rIn = 40 + ((i * 7) % 9) * 1.4;
      const rOut = 74;
      const x1 = (50 + Math.cos(a) * rIn).toFixed(2);
      const y1 = (50 + Math.sin(a) * rIn).toFixed(2);
      const x2 = (50 + Math.cos(a) * rOut).toFixed(2);
      const y2 = (50 + Math.sin(a) * rOut).toFixed(2);
      const w = i % 3 === 0 ? 0.34 : 0.2;
      rays.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="url(#sl-grad)" stroke-width="${w}" stroke-linecap="round"/>`);
    }
    this.el = h('div', { class: 'hud-speed-lines', 'aria-hidden': 'true' });
    this.el.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none" class="hud-speed-svg">
      <defs>
        <radialGradient id="sl-grad" cx="50%" cy="50%" r="55%">
          <stop offset="56%" stop-color="#fff4d6" stop-opacity="0"/>
          <stop offset="86%" stop-color="#ffecc4" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#ffffff" stop-opacity="0.82"/>
        </radialGradient>
      </defs>
      ${rays.join('')}
    </svg>`;
    parent.append(this.el);
  }

  /** 依飛行加速狀態平滑更新邊緣速度線透明度 */
  update(dt: number, active: boolean): void {
    const target = active ? 1 : 0;
    const rate = active ? 9 : 7;
    this.weight += (target - this.weight) * Math.min(1, dt * rate);
    if (this.weight < 0.005) {
      if (this.el.style.opacity !== '0') this.el.style.opacity = '0';
      return;
    }
    this.el.style.opacity = (this.weight * 0.58).toFixed(3);
  }

  hide(): void {
    this.weight = 0;
    this.el.style.opacity = '0';
  }
}
