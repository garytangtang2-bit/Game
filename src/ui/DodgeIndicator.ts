import { h } from './dom';

/**
 * 地面閃避冷卻指示（T13b，獨立於 Hud.ts）：
 * - 準星下方細圓環：冷卻中金色弧由 0 填到滿（conic-gradient），準備好一刻亮一下；
 * - 冷卻完而且一段時間冇閃避就淡出，唔阻畫面；
 * - flashPerfect()：完美閃避時喺準星上方彈出「完美閃避」字樣（約 0.7 秒）。
 */
const STYLE_ID = 'dodge-indicator-style';
const CSS = `
.dodge-ind {
  position: absolute;
  left: 50%;
  top: calc(50% + 46px);
  width: 30px;
  height: 30px;
  margin-left: -15px;
  pointer-events: none !important;
  opacity: 0;
  transition: opacity 0.25s ease-out;
  --p: 1;
}
.dodge-ind-ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: conic-gradient(from 0deg, rgba(255, 214, 140, 0.95) calc(var(--p) * 360deg), rgba(40, 26, 18, 0.45) 0);
  -webkit-mask: radial-gradient(circle, transparent 58%, #000 61%, #000 100%);
  mask: radial-gradient(circle, transparent 58%, #000 61%, #000 100%);
  filter: drop-shadow(0 0 3px rgba(255, 170, 80, 0.55));
}
.dodge-ind-label {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  font-size: 9px;
  letter-spacing: 0.08em;
  color: rgba(255, 238, 205, 0.9);
  text-shadow: 0 0 4px rgba(0, 0, 0, 0.8);
  white-space: nowrap;
}
.dodge-ind.ready .dodge-ind-ring {
  animation: dodge-ready-pop 0.32s ease-out;
}
@keyframes dodge-ready-pop {
  0% { transform: scale(1.35); filter: drop-shadow(0 0 9px rgba(255, 220, 150, 1)); }
  100% { transform: scale(1); }
}
.dodge-perfect {
  position: absolute;
  left: 50%;
  top: calc(50% - 74px);
  transform: translate(-50%, 0) scale(0.9);
  font-size: clamp(16px, 1.4vw, 24px);
  font-weight: 800;
  letter-spacing: 0.3em;
  color: #fff3d0;
  text-shadow: 0 0 10px rgba(255, 190, 90, 0.95), 0 0 22px rgba(255, 120, 40, 0.7);
  pointer-events: none !important;
  opacity: 0;
  white-space: nowrap;
}
.dodge-perfect.show {
  animation: dodge-perfect-pop 0.75s ease-out forwards;
}
@keyframes dodge-perfect-pop {
  0% { opacity: 0; transform: translate(-50%, 6px) scale(1.4); }
  18% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  70% { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, -10px) scale(1); }
}
`;

function ensureStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const st = document.createElement('style');
  st.id = STYLE_ID;
  st.textContent = CSS;
  document.head.append(st);
}

export class DodgeIndicator {
  readonly el: HTMLDivElement;
  private readonly perfectEl: HTMLDivElement;
  private lastQ = -1;
  private visible = false;
  private idleTimer = 1;
  private wasCooling = false;

  constructor(parent: HTMLElement) {
    ensureStyle();
    this.el = h('div', { class: 'dodge-ind', 'aria-hidden': 'true' },
      h('div', { class: 'dodge-ind-ring' }),
      h('div', { class: 'dodge-ind-label' }, '閃'),
    );
    this.perfectEl = h('div', { class: 'dodge-perfect', 'aria-hidden': 'true' }, '完美閃避');
    parent.append(this.el, this.perfectEl);
  }

  /**
   * 每幀更新：cooldown01＝剩餘冷卻比例（1＝啱啱閃完、0＝可以再閃）；hidden 時整個收起（大招運鏡、暫停）。
   */
  update(dt: number, cooldown01: number, hidden: boolean): void {
    const cooling = cooldown01 > 0.001;
    if (cooling) this.idleTimer = 0;
    else this.idleTimer += dt;
    // 冷卻完一刻：圓環彈一下提示「可以再閃」
    if (this.wasCooling && !cooling) {
      this.el.classList.remove('ready');
      void this.el.offsetWidth;
      this.el.classList.add('ready');
    }
    this.wasCooling = cooling;

    const show = !hidden && (cooling || this.idleTimer < 0.6);
    if (show !== this.visible) {
      this.visible = show;
      this.el.style.opacity = show ? '1' : '0';
    }
    // 2% 一格先寫 DOM，避免每幀改 style
    const q = Math.round((1 - Math.max(0, Math.min(1, cooldown01))) * 50);
    if (q !== this.lastQ) {
      this.lastQ = q;
      this.el.style.setProperty('--p', (q / 50).toFixed(2));
    }
  }

  /** 完美閃避字樣（重複觸發會重新播） */
  flashPerfect(): void {
    this.perfectEl.classList.remove('show');
    void this.perfectEl.offsetWidth;
    this.perfectEl.classList.add('show');
  }

  reset(): void {
    this.visible = false;
    this.idleTimer = 1;
    this.wasCooling = false;
    this.el.style.opacity = '0';
    this.el.classList.remove('ready');
    this.perfectEl.classList.remove('show');
  }
}
