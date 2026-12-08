import { Line, Mesh, Points, type Material, type Object3D, type Scene, type WebGLProgram, type WebGLRenderer } from 'three';
import type { BossAttackKind } from './types';

export interface FirstUseProgramEntry {
  readonly name: string;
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
