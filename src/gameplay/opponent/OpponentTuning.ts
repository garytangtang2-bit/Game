import type GUI from 'lil-gui';
import type { AiTuning } from '../../arena/tuning';
import rawOpponentAi from '../../data/opponentAi.json';

/** 對手節奏、速度與閃避限制參數（來源：src/data/opponentAi.json） */
export interface OpponentPaceTuning {
  /** 一般移動／側移速度上限（m/s，目標平均側移 ≤ 3.5） */
  runSpeed: number;
  /** 閃避衝刺速度（m/s，目標 ≤ 7） */
  dashSpeed: number;
  /** 衝刺持續時間（秒） */
  dashDuration: number;
  /** 懸浮下落速度（m/s） */
  hoverFallSpeed: number;
  /** 懸浮時水平移動上限（m/s） */
  hoverHorizontalSpeed: number;
  /** 側移節拍最短時間（秒，1–2 s） */
  strafeDurationMin: number;
  /** 側移節拍最長時間（秒，1–2 s） */
  strafeDurationMax: number;
  /** 站定施法前搖停頓時間（秒，0.4–0.6 s） */
  castPauseDuration: number;
  /** 閃避機率硬上限（≤ 0.35） */
  dodgeChanceMax: number;
  /** 兩次閃避最短冷卻（秒，≥ 3.0 s） */
  dodgeCooldownSec: number;
  /** 閃避前蹲低／閃光預告時長（秒） */
  dodgeTellDuration: number;
  /** 僅對低於此飛行速度（m/s）的可見慢速技能閃避 */
  dodgeMaxProjectileSpeed: number;
  /** 威脅偵測距離（m） */
  dodgeDetectRange: number;
  /** 預設反應時間（秒） */
  reactionTime: number;
  /** 預設施法頻率倍率 */
  castFrequency: number;
}

/** 複製一份可於 lil-gui 即時調整的對手節奏參數 */
export function createOpponentPaceTuning(): OpponentPaceTuning {
  return {
    runSpeed: rawOpponentAi.runSpeed,
    dashSpeed: rawOpponentAi.dashSpeed,
    dashDuration: rawOpponentAi.dashDuration,
    hoverFallSpeed: rawOpponentAi.hoverFallSpeed,
    hoverHorizontalSpeed: rawOpponentAi.hoverHorizontalSpeed,
    strafeDurationMin: rawOpponentAi.strafeDurationMin,
    strafeDurationMax: rawOpponentAi.strafeDurationMax,
    castPauseDuration: rawOpponentAi.castPauseDuration,
    dodgeChanceMax: rawOpponentAi.dodgeChanceMax,
    dodgeCooldownSec: rawOpponentAi.dodgeCooldownSec,
    dodgeTellDuration: rawOpponentAi.dodgeTellDuration,
    dodgeMaxProjectileSpeed: rawOpponentAi.dodgeMaxProjectileSpeed,
    dodgeDetectRange: rawOpponentAi.dodgeDetectRange,
    reactionTime: rawOpponentAi.reactionTime,
    castFrequency: rawOpponentAi.castFrequency,
  };
}

/** 將 JSON 中的預設反應時間與閃避上限套用至既有 AiTuning */
export function applyOpponentDefaultsToAiTuning(ai: AiTuning, pace: OpponentPaceTuning): void {
  ai.reactionTime = pace.reactionTime;
  ai.dodgeChance = Math.min(pace.dodgeChanceMax, ai.dodgeChance);
  ai.castFrequency = pace.castFrequency;
}

/** 在既有 lil-gui「對手 AI」資料夾中補充 T9g 速度、節拍與閃避參數 */
export function bindOpponentDebugGui(gui: GUI, pace: OpponentPaceTuning, ai: AiTuning): void {
  const existing = gui.folders.find((f) => f._title === '對手 AI');
  const folder = existing ?? gui.addFolder('對手 AI');
  folder.add(pace, 'runSpeed', 1.5, 5.0, 0.1).name('跑速上限 (m/s)');
  folder.add(pace, 'dashSpeed', 3.0, 8.0, 0.2).name('衝刺速度 (m/s)');
  folder.add(pace, 'hoverHorizontalSpeed', 1.0, 4.0, 0.1).name('懸浮平速 (m/s)');
  folder.add(pace, 'strafeDurationMin', 0.6, 2.5, 0.1).name('側移最短 (s)');
  folder.add(pace, 'strafeDurationMax', 1.0, 3.5, 0.1).name('側移最長 (s)');
  folder.add(pace, 'castPauseDuration', 0.3, 0.8, 0.02).name('施法前搖 (s)');
  folder.add(pace, 'dodgeChanceMax', 0, 0.35, 0.02).name('閃避上限');
  folder.add(pace, 'dodgeCooldownSec', 3.0, 8.0, 0.2).name('閃避冷卻 (s)');
  folder.add(pace, 'dodgeTellDuration', 0.1, 0.4, 0.02).name('閃避預告 (s)');
  folder.add(pace, 'dodgeMaxProjectileSpeed', 10, 45, 1).name('閃避彈速閾值');
  ai.dodgeChance = Math.min(pace.dodgeChanceMax, ai.dodgeChance);
}
