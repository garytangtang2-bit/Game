import type { BossAttackKind } from './types';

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

/**
 * 除錯實測工具（供 window.__game.debugBossFirstUse() 呼叫）：
 * 依序觸發 Boss 四大招式（smash / sweep / throw / beam）各一次並量測完整蓄力至撞擊期間的最慢單幀耗時。
 */
export async function runBossFirstUseTest(
  triggerAttack: (kind: BossAttackKind) => boolean,
  resetToIdle: () => void,
  thresholdMs = 50,
): Promise<BossFirstUseReport> {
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

  const report: BossFirstUseReport = {
    thresholdMs,
    worstOverallMs: Number(worstOverall.toFixed(2)),
    passed: worstOverall <= thresholdMs,
    attacks: results,
  };
  console.group(`[debugBossFirstUse] worst=${report.worstOverallMs}ms (門檻 ≤ ${thresholdMs}ms) | 達標: ${report.passed ? '是' : '否'}`);
  console.table(report.attacks);
  console.groupEnd();
  return report;
}
