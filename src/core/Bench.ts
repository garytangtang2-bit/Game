import { Vector2, Vector3 } from 'three';
import type { Game } from '../Game';
import { angleDelta, damp } from './MathUtil';
import { h } from '../ui/dom';

export interface BenchOptions {
  /** 量測秒數（不含暖機） */
  duration: number;
  warmup: number;
  dynamicResolution: boolean;
}

interface Sample {
  ms: number;
  calls: number;
  tris: number;
  bodies: number;
  scale: number;
}

/**
 * 效能基準測試（網址加上 ?bench）。
 * 角色沿固定路線繞廣場（經過鐘樓、大殿、涼亭等最重的視角），含衝刺段，
 * 結束後輸出 JSON：平均 fps、1% / 5% low、幀時間百分位、draw calls、三角形、剛體數。
 *
 * 量測說明：
 *  - 預設關閉動態解析度，量的是「原始」負載；加 &dr=1 則量測開啟後的實際體驗
 *  - 瀏覽器以螢幕刷新率（Air 為 60Hz）限制 rAF，平均 fps 上限即 60；看 1% low 與 p95/p99 幀時間判斷餘裕
 *  - 「1% low」= 最慢 1% 幀的平均幀時間換算的 fps
 */
export class Bench {
  private readonly samples: Sample[] = [];
  private t = 0;
  private wp = 0;
  /** 路線 (x, z)：繞廣場一圈、走上石拱橋到對岸再折返（涵蓋水面反射、柳樹、三面店鋪的視角） */
  private readonly route: Vector2[] = [
    new Vector2(10, 10), new Vector2(12, -10), new Vector2(8, -28), new Vector2(-4, -29),
    new Vector2(-8, -24), new Vector2(-20, -24), new Vector2(-31, -24), new Vector2(-20, -24),
    new Vector2(-9, -24), new Vector2(-11, -10), new Vector2(-10, 12), new Vector2(6, 14),
    new Vector2(3, 9),
  ];
  private readonly progress: HTMLDivElement;
  private done = false;

  constructor(private readonly game: Game, private readonly opts: BenchOptions) {
    this.progress = h('div', { class: 'bench-progress' }, '基準測試準備中…');
    game.uiRoot.append(this.progress);
  }

  start(): void {
    const g = this.game;
    g.settingsOverrideDynamicRes(this.opts.dynamicResolution);
    g.enterBench();
    g.player.scriptedInput = { move: new Vector2(0, 1), sprint: false };
    g.camera.reset(0, 0.28);
    g.frameHook = (dt) => this.tick(dt);
  }

  private tick(dt: number): void {
    if (this.done) return;
    const g = this.game;
    this.t += dt;
    // 路線導航：鏡頭轉向下一個路點，角色一律「向前走」
    const pos = g.player.position;
    const target = this.route[this.wp % this.route.length] ?? new Vector2();
    const to = new Vector3(target.x - pos.x, 0, target.y - pos.z);
    if (to.length() < 2.5) this.wp++;
    const desiredYaw = Math.atan2(-to.x, -to.z);
    g.camera.yaw += angleDelta(g.camera.yaw, desiredYaw) * damp(2.5, dt);
    const input = g.player.scriptedInput;
    if (input) input.sprint = Math.floor(this.t / 6) % 3 === 2; // 每 18 秒中有 6 秒衝刺

    const total = this.opts.warmup + this.opts.duration;
    if (this.t > this.opts.warmup) {
      const s = g.pipeline.stats;
      this.samples.push({
        ms: dt * 1000,
        calls: s.drawCalls,
        tris: s.triangles,
        bodies: g.physics.countActiveBodies(),
        scale: s.renderScale,
      });
    }
    this.progress.textContent = this.t < this.opts.warmup
      ? `暖機 ${(this.opts.warmup - this.t).toFixed(0)} 秒`
      : `量測中 ${Math.min(100, ((this.t - this.opts.warmup) / this.opts.duration) * 100).toFixed(0)}%`;
    if (this.t >= total) this.finish();
  }

  private finish(): void {
    this.done = true;
    const g = this.game;
    g.player.scriptedInput = null;
    g.frameHook = null;
    this.progress.remove();
    const result = this.summarize();
    console.info('[bench]', JSON.stringify(result));
    const text = JSON.stringify(result, null, 2);
    const copy = h('button', { class: 'ink-btn', type: 'button' }, '複製結果');
    copy.addEventListener('click', () => {
      void navigator.clipboard.writeText(text).then(() => {
        copy.textContent = '已複製';
      });
    });
    g.uiRoot.append(h('div', { class: 'bench-result' }, h('h3', {}, '基準測試結果'), h('pre', {}, text), copy));
  }

  private summarize(): Record<string, unknown> {
    const g = this.game;
    const ms = this.samples.map((s) => s.ms).sort((a, b) => a - b);
    const n = ms.length;
    const pct = (p: number): number => ms[Math.min(n - 1, Math.floor(p * n))] ?? 0;
    const avg = (arr: number[]): number => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
    const worst = (frac: number): number => avg(ms.slice(Math.floor(n * (1 - frac))));
    const calls = this.samples.map((s) => s.calls);
    const tris = this.samples.map((s) => s.tris);
    const r1 = (v: number): number => Math.round(v * 10) / 10;
    const ps = g.pipeline.stats;
    return {
      version: 'M1',
      date: new Date().toISOString(),
      userAgent: navigator.userAgent,
      gpu: gpuName(g.pipeline.renderer.getContext()),
      quality: g.pipeline.level,
      devicePixelRatio: window.devicePixelRatio,
      viewport: `${window.innerWidth}×${window.innerHeight}`,
      renderSize: `${ps.width}×${ps.height}`,
      dynamicResolution: this.opts.dynamicResolution,
      durationSec: this.opts.duration,
      frames: n,
      fps: { avg: r1(1000 / avg(ms)), low1: r1(1000 / worst(0.01)), low5: r1(1000 / worst(0.05)) },
      frameMs: { avg: r1(avg(ms)), p50: r1(pct(0.5)), p95: r1(pct(0.95)), p99: r1(pct(0.99)), max: r1(ms[n - 1] ?? 0) },
      framesOver20ms: ms.filter((v) => v > 20).length,
      drawCalls: { avg: Math.round(avg(calls)), max: Math.max(...calls) },
      triangles: { avg: Math.round(avg(tris)), max: Math.max(...tris) },
      activeBodiesMax: Math.max(...this.samples.map((s) => s.bodies)),
      minRenderScale: Math.min(...this.samples.map((s) => s.scale)),
    };
  }
}

function gpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const v: unknown = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  return typeof v === 'string' ? v : 'unknown';
}
