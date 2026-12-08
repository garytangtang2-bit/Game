import GUI from 'lil-gui';
import type { QualityLevel } from '../render/Quality';
import { h } from './dom';

export interface DebugStatsSource {
  fps: number;
  frameMsAvg: number;
  frameMsMax: number;
  drawCalls: number;
  triangles: number;
  activeBodies: number;
  totalBodies: number;
  geometries: number;
  textures: number;
  width: number;
  height: number;
  pixelRatio: number;
  renderScale: number;
  quality: string;
  qualityLevel: QualityLevel;
}

interface MemoryInfo {
  usedJSHeapSize: number;
}

/** 各畫質效能預算（超過即標紅：低 <150/30萬、中 <400/150萬、高 <800/300萬） */
const BUDGET_BY_QUALITY: Readonly<Record<QualityLevel, {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly activeBodies: number;
}>> = {
  low: { drawCalls: 150, triangles: 300_000, activeBodies: 800 },
  medium: { drawCalls: 400, triangles: 1_500_000, activeBodies: 800 },
  high: { drawCalls: 800, triangles: 3_000_000, activeBodies: 800 },
};

function formatTris(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}k`;
}

/**
 * 除錯面板：按 ` 開關，正式版預設隱藏。
 *  - 左上角統計：FPS、幀時間、draw calls、三角形、活躍剛體、解析度
 *  - 右上角 lil-gui：畫質、動態解析度、物理線框、時間倍率等
 */
export class DebugPanel {
  readonly gui: GUI;
  private readonly stats: HTMLDivElement;
  private visible = false;
  private acc = 0;

  constructor(parent: HTMLElement) {
    this.gui = new GUI({ title: '除錯（` 開關）', width: 280 });
    this.gui.hide();
    this.stats = h('div', { class: 'debug-stats' });
    this.stats.style.display = 'none';
    parent.append(this.stats);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.stats.style.display = v ? '' : 'none';
    if (v) this.gui.show();
    else this.gui.hide();
  }

  toggle(): boolean {
    this.setVisible(!this.visible);
    return this.visible;
  }

  /** 每幀呼叫；內部每 0.25 秒更新一次文字，避免 DOM 更新本身拖慢效能 */
  update(realDt: number, s: DebugStatsSource): void {
    if (!this.visible) return;
    this.acc += realDt;
    if (this.acc < 0.25) return;
    this.acc = 0;
    const budget = BUDGET_BY_QUALITY[s.qualityLevel];
    const cls = (v: number, lim: number): string => (v > lim ? 'bad' : v > lim * 0.85 ? 'warn' : '');
    const fpsCls = s.fps < 55 ? 'bad' : s.fps < 58 ? 'warn' : '';
    const mem = (performance as Performance & { memory?: MemoryInfo }).memory;
    const lines: [string, string, string][] = [
      ['FPS', s.fps.toFixed(1), fpsCls],
      ['幀時間', `${s.frameMsAvg.toFixed(2)} ms（最大 ${s.frameMsMax.toFixed(1)}）`, ''],
      ['Draw calls', `${s.drawCalls} / ${budget.drawCalls}`, cls(s.drawCalls, budget.drawCalls)],
      ['三角形', `${(s.triangles / 1000).toFixed(1)}k / ${formatTris(budget.triangles)}`, cls(s.triangles, budget.triangles)],
      ['活躍剛體', `${s.activeBodies} / ${budget.activeBodies}（總 ${s.totalBodies}）`, cls(s.activeBodies, budget.activeBodies)],
      ['幾何 / 貼圖', `${s.geometries} / ${s.textures}`, ''],
      ['渲染尺寸', `${s.width}×${s.height}`, ''],
      ['像素比', `${s.pixelRatio.toFixed(2)}（動態 ${Math.round(s.renderScale * 100)}%）`, s.renderScale < 1 ? 'warn' : ''],
      ['畫質', s.quality, ''],
    ];
    if (mem) lines.push(['JS 記憶體', `${(mem.usedJSHeapSize / 1048576).toFixed(0)} MB`, '']);
    this.stats.replaceChildren(
      ...lines.map(([k, v, c]) => {
        const row = h('div', c ? { class: c } : {}, `${k.padEnd(6, '　')} ${v}`);
        return row;
      }),
    );
  }
}
