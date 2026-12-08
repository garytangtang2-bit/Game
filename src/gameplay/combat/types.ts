import type { Vector3 } from 'three';

/** 戰鬥參與者識別（用以區分施法者，避免技能命中自身） */
export type FighterId = 'player' | 'opponent';

/** 技能元素傷害類型 */
export type CombatSkillKind = 'fire' | 'ice' | 'lightning' | 'earth';

/** 技能命中事件參數 */
export interface DamageEvent {
  readonly targetId: FighterId;
  readonly attackerId: FighterId;
  readonly amount: number;
  readonly kind: CombatSkillKind;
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
  fireHitRadius: 2.35,
  fireKnockbackXZ: 7.5,
  fireKnockbackY: 8.2,
  iceSpikeDamage: 350,
  iceHitRadius: 2.1,
  /** 同一目標受冰川突刺傷害間隔（秒），一招最多約 700 傷害 */
  iceHitCooldown: 0.3,
  iceKnockbackXZ: 5.5,
  iceKnockbackY: 4.0,
  iceSlowSec: 1.0,
  iceSlowMultiplier: 0.45,
  lightningImpactDamage: 900,
  lightningChainDamage: 250,
  lightningImpactRadius: 4.0,
  lightningChainRadius: 6.0,
  lightningMaxChains: 3,
  lightningKnockbackXZ: 9.2,
  lightningKnockbackY: 6.5,
  meteorCenterDamage: 1200,
  meteorEdgeDamage: 300,
  meteorBlastRadius: 7.0,
  meteorKnockbackXZ: 12.0,
  meteorKnockbackY: 9.2,
  hitFlashSec: 0.1,
  /** 造成滿 2400 傷害即可儲滿大招條（100%） */
  ultChargeDamageScale: 100 / 2400,
} as const;
