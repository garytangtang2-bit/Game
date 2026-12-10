/**
 * 衝擊幀嘅金色符文魔法陣（Gary 12-10 參考片第 1 張）：只喺紫金風格嗰 1–2 幀出現，中心跟命中點。
 * 純 SVG 線條：外粗環、刻度環、符文帶、虛線內環；符文由固定種子砌出嘅原創筆劃（唔靠字型、唔抄現有文字）。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const GOLD = '#f4e3a4';
/** 魔法陣直徑（佔畫面短邊比例） */
const RING_SCREEN_FRAC = 0.92;
const RUNE_COUNT = 20;

/** 固定種子亂數（每次載入魔法陣樣子一樣） */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** 砌一個符文：一條直主幹＋1–3 條斜枝／短橫，座標喺 (-1..1, -1.4..1.4) */
function runePath(rand: () => number): string {
  const segs: string[] = [];
  const stemX = rand() < 0.3 ? -0.45 : 0;
  segs.push(`M${stemX} -1.4 L${stemX} 1.4`);
  const branches = 1 + Math.floor(rand() * 3);
  for (let i = 0; i < branches; i++) {
    const y0 = -1.4 + rand() * 1.8;
    const dir = rand() < 0.5 ? -1 : 1;
    const kind = rand();
    if (kind < 0.55) {
      // 斜枝：由主幹斜出
      segs.push(`M${stemX} ${y0.toFixed(2)} L${(stemX + dir * 0.85).toFixed(2)} ${(y0 + 0.75).toFixed(2)}`);
    } else if (kind < 0.8) {
      // 尖角：斜出再斜返
      segs.push(`M${stemX} ${y0.toFixed(2)} L${(stemX + 0.8).toFixed(2)} ${(y0 + 0.45).toFixed(2)} L${stemX} ${(y0 + 0.9).toFixed(2)}`);
    } else {
      // 短橫
      segs.push(`M${(stemX - 0.5).toFixed(2)} ${y0.toFixed(2)} L${(stemX + 0.6).toFixed(2)} ${(y0 - 0.25).toFixed(2)}`);
    }
  }
  return segs.join(' ');
}

export class ImpactRuneRing {
  private readonly root: SVGSVGElement;
  private readonly spin: SVGGElement;
  private shown = false;

  constructor(parent: HTMLElement) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '-100 -100 200 200');
    svg.setAttribute('class', 'impact-rune-ring');
    svg.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:40;display:none;'
      + `filter:drop-shadow(0 0 3px ${GOLD}) drop-shadow(0 0 1px #fff6d0);overflow:visible;`;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('fill', 'none');
    g.setAttribute('stroke', GOLD);
    g.setAttribute('stroke-linecap', 'round');
    g.setAttribute('stroke-linejoin', 'round');

    const circle = (r: number, w: number, dash?: string): void => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('r', String(r));
      c.setAttribute('stroke-width', String(w));
      if (dash) c.setAttribute('stroke-dasharray', dash);
      g.append(c);
    };
    circle(97, 3.2);
    circle(92.5, 0.9);
    circle(73, 1.1);
    circle(66, 1.6, '9 3.2');
    circle(60, 0.7);

    // 刻度環（92.5 → 88，每 5 格一條長刻度）
    const ticks: string[] = [];
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      const r1 = 92.5;
      const r2 = i % 5 === 0 ? 86.5 : 89.5;
      ticks.push(`M${(Math.cos(a) * r1).toFixed(2)} ${(Math.sin(a) * r1).toFixed(2)} L${(Math.cos(a) * r2).toFixed(2)} ${(Math.sin(a) * r2).toFixed(2)}`);
    }
    const tickPath = document.createElementNS(SVG_NS, 'path');
    tickPath.setAttribute('d', ticks.join(' '));
    tickPath.setAttribute('stroke-width', '0.6');
    g.append(tickPath);

    // 符文帶（半徑 80，字頭向外）
    const rand = seeded(20261210);
    for (let i = 0; i < RUNE_COUNT; i++) {
      const deg = (i / RUNE_COUNT) * 360;
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', runePath(rand));
      p.setAttribute('stroke-width', '0.55');
      p.setAttribute('transform', `rotate(${deg}) translate(0 -80) scale(3.4)`);
      g.append(p);
    }
    this.spin = g;
    svg.append(g);
    this.root = svg;
    parent.append(svg);
  }

  /**
   * 每格更新：visible 時放喺命中點（UV 左下原點），每一幀轉少少角度，似動畫逐格嘅抖動感
   */
  update(state: { readonly visible: boolean; readonly x: number; readonly y: number; readonly beat: number }): void {
    if (!state.visible) {
      if (this.shown) {
        this.root.style.display = 'none';
        this.shown = false;
      }
      return;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const size = Math.min(w, h) * RING_SCREEN_FRAC;
    const cx = state.x * w;
    const cy = (1 - state.y) * h;
    this.root.style.width = `${size}px`;
    this.root.style.height = `${size}px`;
    this.root.style.transform = `translate(${(cx - size / 2).toFixed(1)}px, ${(cy - size / 2).toFixed(1)}px)`;
    this.spin.setAttribute('transform', `rotate(${(state.beat * 11 - 8).toFixed(1)}) scale(${(1 + state.beat * 0.05).toFixed(3)})`);
    if (!this.shown) {
      this.root.style.display = 'block';
      this.shown = true;
    }
  }
}

/**
 * 衝擊幀收尾洗白（參考片：每次衝擊幀之後 2–13 格暖黃／米白洗白淡出，唔係硬切返正常畫面）。
 * 全畫面 screen 混合，命中點最光、四邊略暗。
 */
export class ImpactWashOverlay {
  private readonly root: HTMLDivElement;
  private shown = false;

  constructor(parent: HTMLElement) {
    const div = document.createElement('div');
    div.className = 'impact-wash';
    div.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:39;display:none;mix-blend-mode:screen;';
    this.root = div;
    parent.append(div);
  }

  update(state: { readonly alpha: number; readonly color: string; readonly x: number; readonly y: number }): void {
    if (state.alpha <= 0.004) {
      if (this.shown) {
        this.root.style.display = 'none';
        this.shown = false;
      }
      return;
    }
    const cx = (state.x * 100).toFixed(1);
    const cy = ((1 - state.y) * 100).toFixed(1);
    this.root.style.background = `radial-gradient(circle at ${cx}% ${cy}%, ${state.color} 0%, ${state.color} 35%, rgba(0,0,0,0) 120%)`;
    this.root.style.opacity = state.alpha.toFixed(3);
    if (!this.shown) {
      this.root.style.display = 'block';
      this.shown = true;
    }
  }
}
