import type { ElementId } from '../skills/types';
import { ELEMENT_META, ELEMENT_ORDER } from '../skills/types';

/** 準星指向目標類型 */
export type AimTargetKind = 'none' | 'enemy' | 'building' | 'terrain';

/** Pointer Lock 狀態（debug-fallback 為 ?debug 無 Pointer Lock 時之免暫停模式） */
export type PointerLockState = 'locked' | 'unlocked' | 'debug-fallback';

/** 命中事件類型：普通攻擊或技能 */
export type UiHitKind = 'basic' | 'skill';

/** 螢幕座標（CSS 像素，原點為視窗左上角） */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

/** 命中事件監聽函式簽名（供 hit marker 與傷害數字訂閱；isCrit 標記暴擊或弱點命中） */
export type UiHitListener = (
  kind: UiHitKind,
  damage: number,
  isEnemy: boolean,
  screenPos: ScreenPoint,
  isCrit?: boolean,
) => void;

/** 單一技能格唯讀狀態 */
export interface UiSkillSlotState {
  readonly index: number;
  readonly keyLabel: string;
  readonly element: ElementId;
  readonly name: string;
  readonly elementName: string;
  readonly color: string;
  readonly glowColor: string;
  readonly cooldownRemaining: number;
  readonly cooldownTotal: number;
  readonly energyCost: number;
  readonly available: boolean;
}

/** Boss 狀態摘要（與 src/gameplay/boss/types.ts 對應，避免 UI 層反向依賴 gameplay） */
export type UiBossState =
  | 'idle' | 'walk' | 'turn' | 'smash' | 'sweep' | 'throw' | 'beam'
  | 'hitReact' | 'enraged' | 'death' | 'rise';

/** Boss 當前攻擊招式識別 */
export type UiBossAttackKind = 'none' | 'smash' | 'sweep' | 'throw' | 'beam';

/** 供 UI 層唯讀讀取的完整 HUD／操控狀態快照 */
export interface ReadonlyUiState {
  readonly aimTarget: AimTargetKind;
  readonly aimDistance: number;
  readonly selectedSkillIndex: number;
  readonly selectedElement: ElementId;
  readonly elementColor: string;
  readonly basicAttackElement: ElementId;
  readonly basicAttackFiring: boolean;
  /** 普攻準星擴散權重（0..1，每次出手升至 1 並於 0.2 秒內衰減歸零） */
  readonly basicAttackSpread: number;
  /** 普攻長按蓄力段數連續值（0..3；未蓄力 -1） */
  readonly basicChargeLevel: number;
  readonly skills: readonly UiSkillSlotState[];
  readonly energy: number;
  readonly energyMax: number;
  readonly ultCharge: number;
  readonly ultReady: boolean;
  readonly isFlying: boolean;
  readonly isBoosting: boolean;
  readonly isDashing: boolean;
  readonly altitude: number;
  readonly pointerLockState: PointerLockState;
  readonly helpVisible: boolean;
  readonly playerHp: number;
  readonly playerMaxHp: number;
  readonly opponentHp: number;
  readonly opponentMaxHp: number;
  /** Boss 專屬狀態欄位（供 Boss 血條、雙臂耐久與預警箭頭 UI 讀取） */
  readonly bossName: string;
  readonly bossHp: number;
  readonly bossMaxHp: number;
  readonly bossAlive: boolean;
  readonly bossEnraged: boolean;
  readonly bossLeftArmHp: number;
  readonly bossLeftArmMaxHp: number;
  readonly bossLeftArmBroken: boolean;
  readonly bossRightArmHp: number;
  readonly bossRightArmMaxHp: number;
  readonly bossRightArmBroken: boolean;
  readonly bossState: UiBossState;
  readonly bossAttackKind: UiBossAttackKind;
  /** 當前招式預警進度（0..1，0 表示無預警中） */
  readonly bossTelegraphProgress: number;
  onHit(listener: UiHitListener): () => void;
}

interface MutableSkillSlot {
  index: number;
  keyLabel: string;
  element: ElementId;
  name: string;
  elementName: string;
  color: string;
  glowColor: string;
  cooldownRemaining: number;
  cooldownTotal: number;
  energyCost: number;
  available: boolean;
}

/**
 * UI 唯讀狀態容器與命中事件匯流排：
 * - 由遊戲邏輯層（Game / SkillManager / PlayerController）每幀同步欄位；
 * - UI 層（Hud、準星、技能列、暫停與說明層）只透過 ReadonlyUiState 介面讀取或訂閱 onHit。
 */
export class UiState implements ReadonlyUiState {
  aimTarget: AimTargetKind = 'none';
  aimDistance = 400;
  selectedSkillIndex = 0;
  selectedElement: ElementId = 'fire';
  elementColor: string = ELEMENT_META.fire.color;
  basicAttackElement: ElementId = 'fire';
  basicAttackFiring = false;
  basicAttackSpread = 0;
  basicChargeLevel = -1;
  energy = 100;
  energyMax = 100;
  ultCharge = 0;
  ultReady = false;
  isFlying = false;
  isBoosting = false;
  isDashing = false;
  altitude = 0;
  pointerLockState: PointerLockState = 'unlocked';
  helpVisible = false;
  playerHp = 4200;
  playerMaxHp = 4200;
  opponentHp = 3000;
  opponentMaxHp = 3000;
  bossName = '古岩守衛';
  bossHp = 3000;
  bossMaxHp = 3000;
  bossAlive = true;
  bossEnraged = false;
  bossLeftArmHp = 650;
  bossLeftArmMaxHp = 650;
  bossLeftArmBroken = false;
  bossRightArmHp = 650;
  bossRightArmMaxHp = 650;
  bossRightArmBroken = false;
  bossState: UiBossState = 'rise';
  bossAttackKind: UiBossAttackKind = 'none';
  bossTelegraphProgress = 0;

  private readonly _skills: MutableSkillSlot[];
  private readonly hitListeners = new Set<UiHitListener>();

  constructor() {
    this._skills = ELEMENT_ORDER.map((element, index) => {
      const m = ELEMENT_META[element];
      return {
        index,
        keyLabel: String(index + 1),
        element,
        name: m.skillName,
        elementName: m.name,
        color: m.color,
        glowColor: m.glowColor,
        cooldownRemaining: 0,
        cooldownTotal: 1,
        energyCost: 30,
        available: true,
      };
    });
  }

  get skills(): readonly UiSkillSlotState[] {
    return this._skills;
  }

  /** 訂閱命中事件，回傳取消訂閱函式 */
  onHit(listener: UiHitListener): () => void {
    this.hitListeners.add(listener);
    return () => {
      this.hitListeners.delete(listener);
    };
  }

  /** 由遊戲層在普攻或技能命中敵人／建築時派發命中事件 */
  emitHit(kind: UiHitKind, damage: number, isEnemy: boolean, screenPos: ScreenPoint, isCrit = false): void {
    for (const listener of this.hitListeners) {
      listener(kind, damage, isEnemy, screenPos, isCrit);
    }
  }

  /** 切換 H 鍵說明層顯示狀態 */
  toggleHelp(): boolean {
    this.helpVisible = !this.helpVisible;
    return this.helpVisible;
  }

  /** 內部批次更新 5 個技能格的冷卻、能耗與可用狀態（避免每幀配置新陣列） */
  updateSkillSlot(
    index: number,
    cooldownRemaining: number,
    cooldownTotal: number,
    energyCost: number,
    currentEnergy: number,
  ): void {
    const slot = this._skills[index];
    if (!slot) return;
    slot.cooldownRemaining = Math.max(0, cooldownRemaining);
    slot.cooldownTotal = Math.max(0.01, cooldownTotal);
    slot.energyCost = energyCost;
    slot.available = slot.cooldownRemaining <= 0.001 && currentEnergy >= energyCost;
  }

  /** 更新所選技能索引，同步所選元素、元素顏色與普攻元素 */
  setSelectedSkill(index: number): void {
    const clamped = ((index % ELEMENT_ORDER.length) + ELEMENT_ORDER.length) % ELEMENT_ORDER.length;
    const elem = ELEMENT_ORDER[clamped]!;
    this.selectedSkillIndex = clamped;
    this.selectedElement = elem;
    this.elementColor = ELEMENT_META[elem].color;
    this.basicAttackElement = elem;
  }
}
