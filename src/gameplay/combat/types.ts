import type { Vector3 } from 'three';

/** 戰鬥參與者識別（用以區分施法者，避免技能命中自身） */
export type FighterId = 'player' | 'opponent';

/** 技能元素傷害類型（含風刃旋風與天降光柱大招） */
export type CombatSkillKind = 'fire' | 'ice' | 'lightning' | 'wind' | 'earth' | 'ultimate';

/** 技能命中事件參數 */
export interface DamageEvent {
  readonly targetId: FighterId;
  readonly attackerId: FighterId;
  readonly amount: number;
  readonly kind: CombatSkillKind;
  /** 是否為左鍵普通攻擊（用以區分 UiState.onHit 的 'basic' 與 'skill'） */
  readonly isBasic?: boolean;
  readonly hitPos: Vector3;
  readonly knockback: Vector3;
  readonly slowSec: number;
}

/** 場上活躍技能威脅資訊（供 AI 偵測來襲技能並觸發衝刺閃避） */
export interface SkillHazard {
  readonly casterId: FighterId;
  readonly kind: CombatSkillKind;
  readonly pos: Vector3;
  readonly dir: Vector3;
  readonly radius: number;
  readonly remainingRange: number;
}

/** 場上可受擊角色快照（供技能做碰撞與傷害判定） */
export interface CombatTarget {
  readonly id: FighterId;
  readonly position: Vector3;
  /** 角色當前移動速度（供瞄準輔助做 0.3 秒落點預判） */
  readonly velocity: Vector3;
  readonly alive: boolean;
  readonly radius: number;
  readonly height: number;
}

/** 傷害數值常數 */
export const COMBAT_CONST = {
  maxHp: 4200,
  fireTickDamage: 60,
  fireTickInterval: 0.2,
  // G10：技能整體放大 ×1.35（2.35 → 3.2），同特效尺寸一齊
  fireHitRadius: 3.2,
  fireKnockbackXZ: 7.5,
  fireKnockbackY: 8.2,
  iceSpikeDamage: 350,
  // G10：技能整體放大 ×1.35（2.1 → 2.85），同特效尺寸一齊
  iceHitRadius: 2.85,
  /** 同一目標受冰川突刺傷害間隔（秒），一招最多約 700 傷害 */
  iceHitCooldown: 0.3,
  iceKnockbackXZ: 5.5,
  iceKnockbackY: 4.0,
  iceSlowSec: 1.0,
  iceSlowMultiplier: 0.45,
  lightningImpactDamage: 900,
  lightningChainDamage: 250,
  // 雷龍俯衝範圍 4 → 6 m（Gary：範圍大多 50% 以內）
  // G10：技能整體放大 ×1.35（6.0 → 8.1），同特效尺寸一齊
  lightningImpactRadius: 8.1,
  // G10：技能整體放大 ×1.35（6.0 → 8.1），同特效尺寸一齊
  lightningChainRadius: 8.1,
  lightningMaxChains: 3,
  lightningKnockbackXZ: 9.2,
  lightningKnockbackY: 6.5,
  meteorCenterDamage: 1200,
  meteorEdgeDamage: 300,
  // G10：技能整體放大 ×1.35（7.0 → 9.45），同特效尺寸一齊
  meteorBlastRadius: 9.45,
  meteorKnockbackXZ: 12.0,
  meteorKnockbackY: 9.2,
  /** 風刃旋風：3 段連擊每段 150、擊飛約 4 m */
  windHitDamage: 150,
  windHitCount: 3,
  // 12-10 最後調整（F6「一下就完」）：三連斬 0.12 s 一下，總共 0.24 s 睇唔切 → 0.2 s（總共 0.4 s）
  windHitInterval: 0.2,
  // 旋風加大 40%，命中半徑跟住 2.3 → 3.3 m
  // G10：技能整體放大 ×1.35（3.3 → 4.45），同特效尺寸一齊
  windHitRadius: 4.45,
  windKnockbackXZ: 11.5,
  windKnockbackY: 5.8,
  /** 大招「天降光柱」：持續 2 秒每 0.25 秒一次傷害（8 段 × 225 = 1800） */
  ultTickDamage: 225,
  ultTickInterval: 0.25,
  ultPillarRadius: 3.4,
  ultFinisherRadius: 7.5,
  ultKnockbackXZ: 10.5,
  ultKnockbackY: 8.0,
  hitFlashSec: 0.1,
  /** 造成滿 2400 傷害或受傷折算即可儲滿大招條（100%） */
  ultChargeDamageScale: 100 / 2400,
  ultChargeTakenScale: 100 / 3200,
} as const;
