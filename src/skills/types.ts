import type { Group, Vector3 } from 'three';
import type { DestructionSystem } from '../arena/destruction/DestructionSystem';
import type { SkillTuning } from '../arena/tuning';
import type { CastKind } from '../gameplay/character/AnimConfig';
import type { CombatTarget, DamageEvent, FighterId, SkillHazard } from '../gameplay/combat/types';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AimTargetKind } from '../ui/UiState';

/** 五大元素（T3 先開放火與冰，其餘保留作 T5 擴充） */
export type ElementId = 'fire' | 'ice' | 'lightning' | 'wind' | 'earth';
export type HandSide = 'left' | 'right';

export interface ElementMeta {
  readonly id: ElementId;
  readonly name: string;
  readonly skillName: string;
  readonly color: string;
  readonly glowColor: string;
  readonly unlocked: boolean;
  readonly castKind: CastKind;
}

/** 元素輪換順序與視覺設定 */
export const ELEMENT_ORDER: readonly ElementId[] = ['fire', 'ice', 'lightning', 'wind', 'earth'];

export const ELEMENT_META: Readonly<Record<ElementId, ElementMeta>> = {
  fire: {
    id: 'fire', name: '火', skillName: '火龍捲',
    color: '#ff6a1a', glowColor: '#ffaa33', unlocked: true, castKind: 'fire',
  },
  ice: {
    id: 'ice', name: '冰', skillName: '冰川突刺',
    color: '#4fd8ff', glowColor: '#a6f4ff', unlocked: true, castKind: 'ice',
  },
  lightning: {
    id: 'lightning', name: '雷', skillName: '雷龍',
    color: '#a855ff', glowColor: '#d9b2ff', unlocked: true, castKind: 'lightning',
  },
  wind: {
    id: 'wind', name: '風', skillName: '風刃旋風',
    color: '#8ff5ff', glowColor: '#e8ffff', unlocked: true, castKind: 'wind',
  },
  earth: {
    id: 'earth', name: '土', skillName: '隕石墜落',
    color: '#e88b2e', glowColor: '#ffcc66', unlocked: true, castKind: 'earth',
  },
};

export interface AimResult {
  readonly point: Vector3;
  /** 命中表面法線（未命中時為 (0, 1, 0)） */
  readonly normal: Vector3;
  readonly direction: Vector3;
  readonly flatDirection: Vector3;
  readonly hit: boolean;
  readonly distance: number;
  /** 準星命中目標分類（無吸附，純回饋） */
  readonly targetKind: AimTargetKind;
  /** 準星是否指住敵人（僅供準星變紅，不再吸附落點） */
  readonly locked?: boolean;
}

/** 施法生效時交給各技能實例的共用上下文 */
export interface SkillCastContext {
  readonly casterId: FighterId;
  readonly hand: HandSide;
  readonly casterPos: Vector3;
  readonly handPos: Vector3;
  readonly aim: AimResult;
  readonly physics?: PhysicsWorld;
  readonly destruction: DestructionSystem;
  readonly tuning: SkillTuning;
  readonly targets: readonly CombatTarget[];
  readonly onImpact: (bricksBroken: number, trauma: number, bloomBoost: number) => void;
  readonly onDamage: (ev: DamageEvent) => void;
  /** 技能命中建築／世界表面時回報（供 hit marker 顯示建築受擊回饋） */
  readonly onWorldHit?: (hitPos: Vector3, isBuilding: boolean) => void;
  readonly onSkyDarken?: (durationSec: number) => void;
  readonly onScreenFlash?: (intensity: number, kind: 'lightning' | 'earth' | 'ultimate') => void;
  readonly onSlowMo?: (durationSec: number, scale?: number) => void;
  /** R5-6：喺地面噴實體碎石（借 Boss 碎石池），count 粒、水平速度 speed m/s */
  readonly onGroundRubble?: (pos: Vector3, count: number, speed: number) => void;
  /** 觸發 00GameDevs 全畫面衝擊幀（大招終結命中瞬間） */
  readonly onImpactFrame?: (hitPos: Vector3) => void;
}

/** 單一技能實作介面 */
export interface SkillEffect {
  readonly element: ElementId;
  readonly group: Group;
  cast(ctx: SkillCastContext): void;
  update(dt: number, elapsed: number, cameraPos?: Vector3): void;
  /** 預熱：不觸發傷害與建築破壞，僅啟用所有物件池與材質供 GPU 編譯與上傳緩衝 */
  warmup?(anchor: Vector3, cameraPos: Vector3): void;
  collectHazards?(out: SkillHazard[]): void;
  reset(): void;
  dispose(): void;
}

/** 供 HUD 顯示的技能狀態快照 */
export interface HandHudState {
  readonly element: ElementId;
  readonly cooldown: number;
  readonly cooldownMax: number;
}

export interface SkillsHudSnapshot {
  readonly energy: number;
  readonly energyMax: number;
  readonly left: HandHudState;
  readonly right: HandHudState;
  readonly selectedIndex: number;
  readonly selectedElement: ElementId;
  readonly aimTarget: AimTargetKind;
  readonly aimHit: boolean;
  /** 準星是否指住敵人（純變紅回饋，無瞄準吸附） */
  readonly aimLocked: boolean;
}
