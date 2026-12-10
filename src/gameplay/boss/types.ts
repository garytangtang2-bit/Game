import type { Vector3 } from 'three';
import type { BossRig } from './BossRig';

/** Boss AI 與姿勢系統共用的 11 種狀態 */
export type BossState =
  | 'idle'
  | 'walk'
  | 'turn'
  | 'smash'
  | 'sweep'
  | 'throw'
  | 'beam'
  | 'hitReact'
  | 'enraged'
  | 'death'
  | 'rise';

/** Boss 四大攻擊招式 */
export type BossAttackKind = 'smash' | 'sweep' | 'throw' | 'beam';

/** debugBoss() 支援的手動觸發指令 */
export type BossDebugAction = BossAttackKind | 'idle';

/** 供動畫／鏡頭／音效系統訂閱的撞擊事件類型 */
export type BossImpactKind =
  /** R7-4：熔岩球迎面飛近玩家（8 m 內，每粒一次）輕微震屏 */
  | 'orbNear'
  | 'smash'
  | 'sweep'
  | 'throw'
  | 'beam'
  | 'stomp'
  | 'armBreak'
  | 'enrage'
  | 'death';

/** 多碰撞體對應的身體部位識別 */
export type BossPartId =
  | 'core'
  | 'head'
  | 'chest'
  | 'pelvis'
  | 'leftArm'
  | 'rightArm'
  | 'leftLeg'
  | 'rightLeg';

export type BossArmSide = 'left' | 'right';

/** 單次受擊結算結果（區分弱點 ×2 與手臂破壞） */
export interface BossHitResult {
  readonly part: BossPartId;
  readonly finalDamage: number;
  readonly isWeakPoint: boolean;
  readonly armBroken: BossArmSide | null;
  readonly enragedNow: boolean;
  /** 今下命中令 Boss 進入新階段（2 或 3；0＝冇轉階段） */
  readonly phaseNow: 0 | 2 | 3;
  readonly killed: boolean;
}

/** Boss 姿勢驅動輸入快照（由 AI 狀態與正規化進度 0..1 驅動，供動畫 agent 打磨） */
export interface BossPoseInput {
  readonly state: BossState;
  /** 當前狀態正規化進度（0..1） */
  readonly progress: number;
  readonly dt: number;
  readonly elapsed: number;
  /** 步行週期相位（弧度，每 2π 完成左右各一步） */
  readonly walkPhase: number;
  readonly enraged: boolean;
  /** 剩餘轉向角差（弧度，正＝左轉、負＝右轉） */
  readonly turnDelta: number;
  /** 受擊抖動強度（0..1） */
  readonly hitIntensity: number;
  /** 細傷害局部岩石抖動權重（0..1，不打斷動作） */
  readonly minorHitWeight?: number;
  /** 弱點受擊後退半步權重（0..1） */
  readonly weakPointRecoil?: number;
  /** 命中方向後仰（弧度，正＝向後仰；由命中衝量彈簧驅動，任何傷害都有） */
  readonly flinchPitch?: number;
  /** 命中方向側擺（弧度，正＝向左側傾） */
  readonly flinchRoll?: number;
  /** 被打中嗰塊岩石嘅索引（-1＝冇） */
  readonly punchPiece?: number;
  /** 該岩石喺父節點本地空間嘅凹入位移（已乘強度與時間曲線） */
  readonly punchOffset?: Vector3;
  readonly leftArmBroken: boolean;
  readonly rightArmBroken: boolean;
  /** 慣用手（重拳與掃擊用，若斷臂則自動切換至完好一側） */
  readonly activeArm: BossArmSide;
  /** 玩家相對 Boss 本地空間位置（供頭部望向與光束對準） */
  readonly playerLocalPos: Vector3;
}

/**
 * Boss 姿勢驅動介面（T9c2 動畫 agent 可直接替換或強化此實作，無需改 AI 與物理）：
 * 接收骨架與當前狀態進度，輸出各關節旋轉、位移與觸地腳步事件。
 */
export interface BossPoseDriver {
  applyPose(
    rig: BossRig,
    input: BossPoseInput,
    onFootStomp?: (footSide: BossArmSide) => void,
  ): void;
  reset(): void;
}

/** Boss 事件回呼集合（供動畫、塵土、鏡頭震動與音效接駁） */
export interface BossEvents {
  onStomp: ((footPos: Vector3) => void) | null;
  onImpact: ((kind: BossImpactKind, pos: Vector3, radius: number) => void) | null;
  onStateChange: ((from: BossState, to: BossState) => void) | null;
}

/** 巨型石魔像數值規格 */
export const BOSS_CONST = {
  name: '古岩守衛',
  // 見工 demo（Gary 2026-12-09）：3000 一放大招就死，show 唔到嘢；加到 15000，要幾次大招加連招先打得低
  maxHp: 15000,
  /** 三階段：100–66% 第一階段；66% 覺醒（加速 12%、出招間隔 ×0.8）；33% 狂怒（加速 25%、間隔 ×0.55、同招冷卻縮短） */
  phase2Ratio: 0.66,
  enrageRatio: 0.33,
  phase2SpeedMul: 1.12,
  enrageSpeedMul: 1.25,
  armMaxHp: 2000,
  weakPointMultiplier: 2.0,
  /** 企直高度約 15.0 m（主角 1.8 m 的 8.3 倍） */
  height: 15.0,
  bodyRadius: 3.1,
  /** 沉重步行速度 2.2 m/s（狂暴 +25% = 2.75 m/s） */
  walkSpeed: 2.2,
  /** 帶慣性轉身角速度（rad/s） */
  turnSpeed: 1.15,
  turnAccel: 3.2,
  /** 同一招式最短冷卻間隔 6 秒 */
  // demo 要睇清楚技能：同招冷卻 6 → 10 秒
  sameSkillCooldown: 10.0,
  /** 招式間最短停頓（秒） */
  // 招式間停頓 1.35 → 2.6 秒（Gary：對方攻擊太密，令人睇唔到 demo）
  globalAttackGap: 2.6,
  /** 開局破土升起時長（秒） */
  riseDuration: 2.6,
  /** 招式時長、預警與判定常數 */
  smashWindup: 1.0,
  smashDuration: 1.75,
  smashRadius: 6.0,
  smashDamage: 420,
  sweepWindup: 0.8,
  sweepDuration: 1.55,
  sweepAngleDeg: 120,
  sweepReach: 10.8,
  sweepDamage: 340,
  throwWindup: 1.15,
  throwFlight: 1.05,
  throwDuration: 2.65,
  throwRadius: 4.8,
  throwDamage: 360,
  beamWindup: 1.5,
  beamSustain: 2.0,
  // G14：光束改能量球，蓄力 1.5 s 射出後 Boss 收招（球自己飛），招式總長 3.95 → 2.3 s
  beamDuration: 2.3,
  /** G14 熔岩能量球打中玩家傷害 */
  orbDamage: 140,
  beamTickInterval: 0.25,
  beamTickDamage: 110,
  beamWidth: 2.4,
  beamMaxRange: 44.0,
  beamTrackSpeed: 7.5,
  enrageDuration: 1.35,
  deathDuration: 3.2,
} as const;

/** Boss 階段（1、2、3） */
export type BossPhase = 1 | 2 | 3;

/** 階段速度倍率（步行、轉身、招式時長） */
export function bossPhaseSpeedMul(phase: BossPhase): number {
  return phase === 3 ? BOSS_CONST.enrageSpeedMul : phase === 2 ? BOSS_CONST.phase2SpeedMul : 1.0;
}

/** 階段出招間隔倍率（越後越密，第三階段招式幾乎連住出） */
export function bossPhaseGapMul(phase: BossPhase): number {
  return phase === 3 ? 0.55 : phase === 2 ? 0.8 : 1.0;
}
