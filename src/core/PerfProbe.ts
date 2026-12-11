import type { Object3D, WebGLRenderer } from 'three';

/**
 * 效能探測（網址加 ?perfprobe；Gary 12-11：MacBook Air 甩機，閒置特效剔除之後都冇乜分別，
 * 喺 Windows 桌面量唔到 Mac 嘅瓶頸 → 喺 Gary 部 Mac 度直接量）。
 *
 * 撳「開始遊戲」後 3 秒自動開始，逐項改一樣嘢（收起某層場景、凍結陰影、像素減到四分一……），
 * 每項先等 0.6 秒穩定，再用瀏覽器真實 rAF 時間量 2.4 秒：平均 FPS、最慢一格、每格 JS 時間；
 * 量完即刻還原。最後喺畫面列一張表，Gary 影相傳返嚟。
 * 「收起後 FPS 升好多」嗰項就係 Mac 嘅瓶頸。期間 Boss AI 停咗，唔好郁滑鼠鍵盤。
 */

export interface PerfProbeHost {
  readonly renderer: WebGLRenderer;
  readonly scene: Object3D;
  getState(): string;
  getQuality(): string;
  setBossAi(on: boolean): void;
  aimAtBoss(): void;
  setPixelRatioOverride(v: number | null): void;
  setAoEnabled(on: boolean): void;
  setAaEnabled(on: boolean): void;
  /** 遊戲原本每格回呼（用嚟量 JS 時間） */
  frame(now: number): void;
}

interface ProbeTest {
  readonly label: string;
  apply(): void;
  revert(): void;
}

interface ProbeResult {
  readonly label: string;
  readonly fps: number;
  readonly worstMs: number;
  readonly jsMs: number;
  readonly calls: number;
}

/** 場景頂層物件中文名（冇列出嘅用原名） */
const GROUP_LABELS: Readonly<Record<string, string>> = {
  arenaStandardGround: '地面草地',
  arenaTerrain: '地形同道具',
  destructionSystem: '建築／可破壞物',
  cloudSea: '雲海',
  arenaSetpieces: '橋／瀑布／霧',
  vfxManager: '特效層',
  skillManager: '技能層',
  stoneGolemBoss: 'Boss',
  mageAvatar: '主角',
  heroAfterimages: '主角殘影',
  distantIslands: '遠景浮島',
};

const SETTLE_MS = 600;
const MEASURE_MS = 2400;

export class PerfProbe {
  private jsAcc = 0;
  private jsFrames = 0;
  private readonly panel: HTMLDivElement;

  constructor(private readonly host: PerfProbeHost, parent: HTMLElement) {
    this.panel = document.createElement('div');
    this.panel.style.cssText = [
      'position:fixed', 'left:12px', 'top:12px', 'z-index:99999', 'max-width:min(560px,92vw)',
      'background:rgba(0,0,0,0.82)', 'color:#fff', 'font:14px/1.45 ui-monospace,Menlo,Consolas,monospace',
      'padding:12px 14px', 'border-radius:8px', 'white-space:pre-wrap', 'pointer-events:none',
    ].join(';');
    this.panel.textContent = '效能測試：撳「開始遊戲」後 3 秒自動開始，期間唔好郁滑鼠同鍵盤（約 40 秒）';
    parent.append(this.panel);
  }

  /** 等對戰開始，跑完全部測試，顯示結果表 */
  async run(): Promise<void> {
    while (this.host.getState() !== 'playing') await wait(300);
    await wait(3000);
    const h = this.host;
    const r = h.renderer;
    // 量 JS 時間：換走動畫迴圈，包住遊戲原本每格回呼
    r.setAnimationLoop((now: number) => {
      const a = performance.now();
      h.frame(now);
      this.jsAcc += performance.now() - a;
      this.jsFrames++;
    });
    h.setBossAi(false);

    const tests = this.buildTests();
    const results: ProbeResult[] = [];
    for (let i = 0; i < tests.length; i++) {
      const t = tests[i]!;
      // 暫停（Esc／切走視窗失去滑鼠鎖定）期間唔量，等返對戰先繼續
      if (h.getState() !== 'playing') {
        this.panel.textContent = '效能測試暫停中：撳「繼續」返回遊戲就會接住量';
        while (h.getState() !== 'playing') await wait(300);
        await wait(1000);
      }
      this.panel.textContent = `效能測試進行中 ${i + 1}/${tests.length}：${t.label}\n唔好郁滑鼠同鍵盤`;
      h.aimAtBoss();
      t.apply();
      try {
        await wait(SETTLE_MS);
        results.push({ label: t.label, ...(await this.measure()) });
      } finally {
        t.revert();
      }
    }

    r.setAnimationLoop((now: number) => h.frame(now));
    h.setBossAi(true);
    this.show(results);
  }

  private buildTests(): ProbeTest[] {
    const h = this.host;
    const r = h.renderer;
    const tests: ProbeTest[] = [{ label: '基準（照常）', apply: noop, revert: noop }];
    // 三角形多嘅頂層物件逐個收起
    const big = h.scene.children
      .filter((o) => o.visible)
      .map((o) => ({ o, tri: countTriangles(o) }))
      .filter((x) => x.tri > 20000 || x.o.name in GROUP_LABELS)
      .sort((a, b) => b.tri - a.tri)
      .slice(0, 9);
    for (const { o, tri } of big) {
      const name = GROUP_LABELS[o.name] ?? (o.name || o.type);
      tests.push({
        label: `收起${name}（${Math.round(tri / 1000)}k 三角形）`,
        apply: () => { o.visible = false; },
        revert: () => { o.visible = true; },
      });
    }
    tests.push({
      label: '凍結陰影（唔再每格重畫陰影圖）',
      apply: () => { r.shadowMap.autoUpdate = false; },
      revert: () => { r.shadowMap.autoUpdate = true; r.shadowMap.needsUpdate = true; },
    });
    tests.push({
      label: '像素減到四分一（像素比 0.5）',
      apply: () => h.setPixelRatioOverride(0.5),
      revert: () => h.setPixelRatioOverride(null),
    });
    tests.push({
      label: '關閉環境光遮蔽（AO）',
      apply: () => h.setAoEnabled(false),
      revert: () => h.setAoEnabled(true),
    });
    tests.push({
      label: '關閉抗鋸齒（AA）',
      apply: () => h.setAaEnabled(false),
      revert: () => h.setAaEnabled(true),
    });
    const all = big.map((x) => x.o);
    tests.push({
      label: '上面全部場景層一齊收起',
      apply: () => { for (const o of all) o.visible = false; },
      revert: () => { for (const o of all) o.visible = true; },
    });
    tests.push({ label: '基準（再量一次，睇有冇過熱降速）', apply: noop, revert: noop });
    return tests;
  }

  /** 用真實 rAF 時間量 MEASURE_MS 毫秒 */
  private measure(): Promise<Omit<ProbeResult, 'label'>> {
    return new Promise((resolve) => {
      this.jsAcc = 0;
      this.jsFrames = 0;
      let first = -1;
      let last = -1;
      let frames = 0;
      let worst = 0;
      const tick = (t: number): void => {
        if (first < 0) {
          first = t;
          last = t;
        } else {
          worst = Math.max(worst, t - last);
          last = t;
          frames++;
        }
        if (t - first < MEASURE_MS) {
          requestAnimationFrame(tick);
          return;
        }
        const sec = (last - first) / 1000;
        resolve({
          fps: sec > 0 ? frames / sec : 0,
          worstMs: worst,
          jsMs: this.jsFrames > 0 ? this.jsAcc / this.jsFrames : 0,
          calls: this.host.renderer.info.render.calls,
        });
      };
      requestAnimationFrame(tick);
    });
  }

  private show(results: readonly ProbeResult[]): void {
    const base = results[0]?.fps ?? 0;
    const gl = this.host.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '（瀏覽器唔提供）';
    const canvas = this.host.renderer.domElement;
    const lines = [
      '效能測試結果（影相傳畀 Claude）',
      `顯示卡：${gpu}`,
      `畫質 ${this.host.getQuality()}・畫布 ${canvas.width}×${canvas.height}・裝置像素比 ${window.devicePixelRatio}・${navigator.userAgent.includes('Chrome') ? 'Chrome' : 'Safari／其他'}`,
      '',
      'FPS 越高越好；比基準 = 收起嗰樣嘢之後 FPS 升咗幾多（升得多 = 嗰樣嘢最食效能）',
      '  FPS  比基準   最慢   JS/格   DC   項目',
      ...results.map((x) => {
        const diff = base > 0 ? Math.round(((x.fps - base) / base) * 100) : 0;
        return `${x.fps.toFixed(1).padStart(5)}  ${((diff > 0 ? '+' : '') + diff + '%').padStart(5)}  `
          + `${x.worstMs.toFixed(0).padStart(4)}ms  ${x.jsMs.toFixed(1).padStart(4)}ms  ${String(x.calls).padStart(4)}  ${x.label}`;
      }),
    ];
    this.panel.textContent = lines.join('\n');
    this.panel.style.pointerEvents = 'auto';
    console.info('[PerfProbe]', JSON.stringify({ gpu, results }));
  }
}

function countTriangles(root: Object3D): number {
  let t = 0;
  root.traverse((o) => {
    const m = o as Object3D & {
      isMesh?: boolean; isInstancedMesh?: boolean; count?: number;
      geometry?: { index: { count: number } | null; attributes: { position?: { count: number } } };
    };
    if (!m.visible || !m.isMesh || !m.geometry) return;
    const g = m.geometry;
    const n = (g.index ? g.index.count : (g.attributes.position?.count ?? 0)) / 3;
    t += n * (m.isInstancedMesh ? (m.count ?? 1) : 1);
  });
  return t;
}

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function noop(): void {
  // 基準測試唔改任何嘢
}
