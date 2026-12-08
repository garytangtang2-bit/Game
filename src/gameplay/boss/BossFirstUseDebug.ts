import {
  AmbientLight, DirectionalLight, HemisphereLight, Light, Line, Mesh, PointLight, Points,
  RectAreaLight, SpotLight,
  type Camera, type Material, type Object3D, type Scene, type WebGLProgram, type WebGLRenderer,
} from 'three';
import type { BossAttackKind } from './types';

export interface LightCountByType {
  readonly directional: number;
  readonly point: number;
  readonly spot: number;
  readonly hemisphere: number;
  readonly ambient: number;
  readonly rectArea: number;
  readonly other: number;
  readonly total: number;
}

export interface LightCountChange {
  readonly timeSec: number;
  readonly frame: number;
  readonly from: LightCountByType;
  readonly to: LightCountByType;
}

export interface LightCountReport {
  readonly current: LightCountByType;
  readonly baseline: LightCountByType;
  readonly changed: boolean;
  readonly framesChecked: number;
  readonly changes: readonly LightCountChange[];
  readonly poolSize: number;
  readonly activeProxyLights: number;
}

export interface FirstUseProgramEntry {
  readonly name: string;
  readonly cacheKey: string;
  readonly objects: readonly string[];
}

export interface FirstUseProgramsReport {
  readonly newProgramCount: number;
  readonly totalBefore: number;
  readonly totalAfter: number;
  readonly passed: boolean;
  readonly programs: readonly FirstUseProgramEntry[];
}

export interface BossFirstUseEntry {
  readonly attack: BossAttackKind;
  readonly worstFrameMs: number;
  readonly avgFrameMs: number;
  readonly frames: number;
  readonly passed: boolean;
}

export interface BossFirstUseReport {
  readonly thresholdMs: number;
  readonly worstOverallMs: number;
  readonly passed: boolean;
  readonly attacks: readonly BossFirstUseEntry[];
  readonly newPrograms: FirstUseProgramsReport;
}

const ATTACK_WATCH_MS: readonly [BossAttackKind, number][] = [
  ['smash', 2400],
  ['sweep', 2200],
  ['throw', 3100],
  ['beam', 3800],
];

function waitFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    let left = count;
    const step = (): void => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/** 連續量測 durationMs 期間每一動畫幀的實際耗時（ms），回傳最慢單幀與平均幀時 */
function measureWindowFrames(durationMs: number): Promise<{ worstMs: number; avgMs: number; frames: number }> {
  return new Promise((resolve) => {
    const start = performance.now();
    let prev = start;
    let worstMs = 0;
    let totalMs = 0;
    let frames = 0;

    const tick = (now: number): void => {
      const dt = now - prev;
      prev = now;
      if (frames > 0 || dt > 0) {
        if (dt > worstMs) worstMs = dt;
        totalMs += dt;
        frames++;
      }
      if (now - start >= durationMs) {
        resolve({
          worstMs: Number(worstMs.toFixed(2)),
          avgMs: Number((frames > 0 ? totalMs / frames : 0).toFixed(2)),
          frames,
        });
      } else {
        requestAnimationFrame(tick);
      }
    };
    requestAnimationFrame(tick);
  });
}

/** 組合場景物件由頂層群組起的閱讀路徑（例：destructionSystem > archParts > arch_roofCone） */
function formatObjectPath(obj: Object3D): string {
  const parts: string[] = [];
  let cur: Object3D | null = obj;
  while (cur && cur.parent) {
    parts.push(cur.name || cur.type);
    cur = cur.parent;
  }
  return parts.reverse().join(' > ');
}

interface MaterialPropsLike {
  readonly currentProgram?: unknown;
}

/** 對比前後 renderer.info.programs，找出新編譯的 program 並反查對應場景物件路徑 */
function collectNewPrograms(
  renderer: WebGLRenderer,
  scene: Scene,
  before: ReadonlySet<WebGLProgram>,
): FirstUseProgramsReport {
  const afterList = renderer.info.programs ?? [];
  const added = afterList.filter((p) => !before.has(p));

  const progToPaths = new Map<WebGLProgram, Set<string>>();
  for (const p of added) progToPaths.set(p, new Set());

  if (added.length > 0) {
    const checkMat = (mat: Material | null | undefined, path: string, suffix = ''): void => {
      if (!mat) return;
      const props = renderer.properties.get(mat) as MaterialPropsLike | undefined;
      const prog = props?.currentProgram as WebGLProgram | undefined;
      if (prog && progToPaths.has(prog)) {
        progToPaths.get(prog)!.add(suffix ? `${path} (${suffix})` : path);
      }
    };
    scene.traverse((obj) => {
      if (!(obj instanceof Mesh || obj instanceof Points || obj instanceof Line)) return;
      const path = formatObjectPath(obj);
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) checkMat(m, path);
      checkMat(obj.customDepthMaterial, path, 'customDepth');
      checkMat(obj.customDistanceMaterial, path, 'customDistance');
    });
  }

  const programs: FirstUseProgramEntry[] = added.map((p) => {
    const paths = [...(progToPaths.get(p) ?? [])];
    return {
      name: p.name || 'WebGLProgram',
      cacheKey: p.cacheKey ?? '',
      objects: paths.length > 0 ? paths : ['(depth/shadow or internal program)'],
    };
  });

  return {
    newProgramCount: added.length,
    totalBefore: before.size,
    totalAfter: afterList.length,
    passed: added.length === 0,
    programs,
  };
}

/**
 * 除錯實測工具（供 window.__game.debugBossFirstUse() 呼叫）：
 * 依序觸發 Boss 四大招式（smash / sweep / throw / beam）各一次並量測最慢單幀耗時與新編譯 program 數。
 */
export async function runBossFirstUseTest(
  triggerAttack: (kind: BossAttackKind) => boolean,
  resetToIdle: () => void,
  renderer: WebGLRenderer,
  scene: Scene,
  thresholdMs = 33,
): Promise<BossFirstUseReport> {
  const beforePrograms = new Set<WebGLProgram>(renderer.info.programs ?? []);
  const results: BossFirstUseEntry[] = [];
  let worstOverall = 0;

  for (const [attack, watchMs] of ATTACK_WATCH_MS) {
    await waitFrames(3);
    const tCall0 = performance.now();
    triggerAttack(attack);
    const callMs = performance.now() - tCall0;
    const stats = await measureWindowFrames(watchMs);
    const worstFrameMs = Number(Math.max(callMs, stats.worstMs).toFixed(2));
    if (worstFrameMs > worstOverall) worstOverall = worstFrameMs;
    results.push({
      attack,
      worstFrameMs,
      avgFrameMs: stats.avgMs,
      frames: stats.frames,
      passed: worstFrameMs <= thresholdMs,
    });
    resetToIdle();
    await waitFrames(10);
  }

  const newPrograms = collectNewPrograms(renderer, scene, beforePrograms);
  const report: BossFirstUseReport = {
    thresholdMs,
    worstOverallMs: Number(worstOverall.toFixed(2)),
    passed: worstOverall <= thresholdMs,
    attacks: results,
    newPrograms,
  };
  console.group(
    `[debugBossFirstUse] worst=${report.worstOverallMs}ms (門檻 ≤ ${thresholdMs}ms) | 新編譯 program=${newPrograms.newProgramCount} | 達標: ${report.passed && newPrograms.passed ? '是' : '否'}`,
  );
  console.table(report.attacks);
  if (newPrograms.newProgramCount > 0) console.table(newPrograms.programs);
  console.groupEnd();
  return report;
}

const MAX_LIGHT_CHANGE_LOGS = 64;

/**
 * 場景可見燈光監控器（供 window.__game.debugLightCount() 使用）：
 * 依照 three.js WebGLRenderer.projectObject 相同規則（跳過 visible=false 子樹並檢查 layers.test）
 * 每幀零配置統計各類型可見燈數；一旦較載入基準發生變動即記錄時間與前後數字。
 */
export class LightCountMonitor {
  private baseline: LightCountByType | null = null;
  private prev: LightCountByType | null = null;
  private framesChecked = 0;
  private readonly changes: LightCountChange[] = [];

  private curDir = 0;
  private curPoint = 0;
  private curSpot = 0;
  private curHemi = 0;
  private curAmbient = 0;
  private curRect = 0;
  private curOther = 0;

  /** 每幀記錄一次場景對主鏡頭的可見燈數，無變化時零記憶體配置 */
  record(scene: Scene, camera: Camera, timeSec: number): void {
    this.countIntoFields(scene, camera);
    this.framesChecked++;
    const p = this.prev;
    if (!p) {
      const snap = this.snapshot();
      this.baseline = snap;
      this.prev = snap;
      return;
    }
    if (
      p.directional !== this.curDir
      || p.point !== this.curPoint
      || p.spot !== this.curSpot
      || p.hemisphere !== this.curHemi
      || p.ambient !== this.curAmbient
      || p.rectArea !== this.curRect
      || p.other !== this.curOther
    ) {
      const next = this.snapshot();
      if (this.changes.length < MAX_LIGHT_CHANGE_LOGS) {
        this.changes.push({
          timeSec: Number(timeSec.toFixed(3)),
          frame: this.framesChecked,
          from: p,
          to: next,
        });
      }
      this.prev = next;
    }
  }

  /** 立即取樣當前可見燈數並回報自載入以來是否曾變動 */
  report(scene: Scene, camera: Camera, poolSize: number, activeProxyLights: number): LightCountReport {
    this.countIntoFields(scene, camera);
    const current = this.snapshot();
    const baseline = this.baseline ?? current;
    return {
      current,
      baseline,
      changed: this.changes.length > 0,
      framesChecked: this.framesChecked,
      changes: [...this.changes],
      poolSize,
      activeProxyLights,
    };
  }

  private countIntoFields(scene: Scene, camera: Camera): void {
    this.curDir = 0;
    this.curPoint = 0;
    this.curSpot = 0;
    this.curHemi = 0;
    this.curAmbient = 0;
    this.curRect = 0;
    this.curOther = 0;
    this.walk(scene, camera);
  }

  private walk(obj: Object3D, camera: Camera): void {
    if (!obj.visible) return;
    if (obj instanceof Light && obj.layers.test(camera.layers)) {
      if (obj instanceof DirectionalLight) this.curDir++;
      else if (obj instanceof PointLight) this.curPoint++;
      else if (obj instanceof SpotLight) this.curSpot++;
      else if (obj instanceof HemisphereLight) this.curHemi++;
      else if (obj instanceof AmbientLight) this.curAmbient++;
      else if (obj instanceof RectAreaLight) this.curRect++;
      else this.curOther++;
    }
    const children = obj.children;
    for (let i = 0; i < children.length; i++) {
      this.walk(children[i]!, camera);
    }
  }

  private snapshot(): LightCountByType {
    const total = this.curDir + this.curPoint + this.curSpot + this.curHemi
      + this.curAmbient + this.curRect + this.curOther;
    return {
      directional: this.curDir,
      point: this.curPoint,
      spot: this.curSpot,
      hemisphere: this.curHemi,
      ambient: this.curAmbient,
      rectArea: this.curRect,
      other: this.curOther,
      total,
    };
  }
}
