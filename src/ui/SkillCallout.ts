import type { ElementId } from '../skills/types';

/**
 * 施法技能名彈字（I2，Gary 2026-12-10：「放咗技能都唔知自己放咗乜」）。
 * 撳技能嗰下，準星下面彈出元素色技能名，0.9 s 淡出；只顯示玩家自己嘅招。
 * 獨立 DOM 元素，唔改 Hud（Hud 有其他未提交工作）。
 */
const LABELS: Readonly<Record<ElementId, { name: string; color: string }>> = {
  fire: { name: '火龍捲', color: '#ff8a3a' },
  ice: { name: '冰川突刺', color: '#5fd6ff' },
  lightning: { name: '天雷', color: '#e2c8ff' },
  wind: { name: '風刃旋風', color: '#46e8c4' },
  earth: { name: '隕石墜落', color: '#ffb24a' },
};

const STYLE_ID = 'skill-callout-style';
const CSS = `
.skill-callout {
  position: fixed; left: 50%; top: 58%; transform: translate(-50%, 0) scale(1);
  font: 800 38px/1 "Noto Serif TC", "PMingLiU", serif; letter-spacing: 0.18em;
  -webkit-text-stroke: 1.5px rgba(18, 8, 24, 0.95); paint-order: stroke fill;
  pointer-events: none; z-index: 40; opacity: 0;
  text-shadow: 0 0 10px rgba(0,0,0,0.85), 0 2px 0 rgba(0,0,0,0.9);
}
.skill-callout.show { animation: skill-callout-pop 0.9s ease-out forwards; }
@keyframes skill-callout-pop {
  0% { opacity: 0; transform: translate(-50%, 8px) scale(1.35); }
  12% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  70% { opacity: 1; }
  100% { opacity: 0; transform: translate(-50%, -10px) scale(0.96); }
}`;

class SkillCallout {
  private el: HTMLDivElement | null = null;

  private ensure(): HTMLDivElement {
    if (this.el) return this.el;
    if (!document.getElementById(STYLE_ID)) {
      const st = document.createElement('style');
      st.id = STYLE_ID;
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    const el = document.createElement('div');
    el.className = 'skill-callout';
    document.body.appendChild(el);
    this.el = el;
    return el;
  }

  /** 顯示技能名（重複撳會由頭再播動畫） */
  show(element: ElementId): void {
    const label = LABELS[element];
    this.showText(label.name, label.color);
  }

  /** 顯示任意提示字（例如閃避斬擊『斬落！』） */
  showText(text: string, color: string): void {
    const el = this.ensure();
    el.textContent = text;
    el.style.color = color;
    el.classList.remove('show');
    // 強制 reflow 令動畫可以重播
    void el.offsetWidth;
    el.classList.add('show');
  }
}

export const skillCallout = new SkillCallout();
