import type { Camera, Euler, Group, Quaternion, Scene, Vector3, WebGLRenderer } from 'three';

/** 特效生命週期四階段（依 VISUAL_STANDARD §1） */
export type VfxPhase = 'starting' | 'active' | 'ending' | 'finished';

/** 玩家專用特效（元素魔法＋星劍大招）；Boss 絕不可使用 */
export type PlayerVfxId =
  | 'standalone/flame-magic-bolt'
  | 'presets/ice-shard'
  | 'presets/plasma-bolt'
  | 'presets/spiral-gale'
  | 'presets/azure-sweep'
  | 'presets/fire-vortex'
  | 'presets/fire-explosion'
  | 'presets/billowing-airburst'
  | 'standalone/ice-pillar-skill'
  | 'presets/ice-shatter'
  | 'presets/electric-magic-arrow-strike'
  | 'presets/thunder-strike'
  | 'presets/energy-burst'
  | 'presets/wind-vortex'
  | 'presets/dust-devil'
  | 'standalone/meteor-strike'
  | 'standalone/doomsday-meteor'
  | 'standalone/fire-god-sword'
  | 'standalone/starblade-cataclysm'
  | 'standalone/starblade-explosion'
  | 'presets/prism-parry';

/** 場景通用特效（建築倒塌塵煙、落地／衝刺揚塵、風刃破牆氣浪）；不屬任何一方的攻擊 */
export type WorldVfxId =
  | 'presets/smoke-puff'
  | 'presets/shockwave';

/** Boss 專用特效（岩石、熔岩、暗紫重力、暗紅光束一系）；玩家絕不可使用 */
export type BossVfxId =
  | 'standalone/spell-indicator-circle'
  | 'standalone/spell-indicator-sector'
  | 'standalone/spell-indicator-rectangle'
  | 'presets/magma-fissure'
  | 'standalone/hellfire-pillar'
  | 'standalone/thousand-slashes'
  | 'standalone/dark-gravity-sphere'
  | 'standalone/dark-annihilation-beam'
  | 'standalone/dark-lightning'
  | 'standalone/dark-pillar-burst'
  | 'standalone/colorful-big-explosion';

/** 全部已接入的 00GameDevs 場景特效 ID */
export type VfxId = PlayerVfxId | WorldVfxId | BossVfxId;

/** 特效屬於哪一方（玩家／Boss／場景），用於檢查兩邊不共用同一特效 */
export type VfxOwner = 'player' | 'boss' | 'world';

/** 00GameDevs 特效共用參數選項（各特效只讀取自己認得的鍵） */
export interface VfxOptions {
  color?: string;
  size?: number;
  speed?: number;
  detail?: number;
  density?: number;
  quantity?: number;
  spread?: number;
  angleDeg?: number;
  length?: number;
  width?: number;
  fillMode?: 'forward' | 'center-out';
  warningDuration?: number;
  progressMode?: 'auto' | 'manual';
  /** hellfire-pillar 主題 */
  theme?: string;
  /** thousand-slashes 持續秒數（1–8） */
  duration?: number;
  /** dark-annihilation-beam 光束持續秒數 */
  beamDuration?: number;
  /** dark-annihilation-beam 外圈光暈色 */
  outerAuraColor?: string;
}

/** 單一特效實例介面（依 VISUAL_STANDARD §1，擴充彈體、光束與預警控制） */
export interface VfxHandle {
  readonly group: Group;
  update(dt: number): void;
  seek?(t: number): void;
  reset(replay?: { variationSeed?: number }): void;
  /** 票據保證可安全呼叫；若底層 standalone 特效未實作 stop()，VfxManager 會立即安全回收 */
  stop(): void;
  dispose(): void;
  hit?(point?: Vector3, normal?: Vector3): void;
  setDirection?(dir: Vector3, speed?: number): void;
  /** 光束兩端（注意：座標為特效 group 的本地空間；VfxManager 會由世界座標換算） */
  setEndpoints?(start: Vector3, end: Vector3): void;
  /** dark-annihilation-beam：以世界座標移動落點，發射端不動 */
  setAim?(worldPoint: Vector3): void;
  setProgress?(progress: number): void;
  setCameraPosition?(worldPos: Vector3): void;
  /** dark-gravity-sphere：每次施放需餵入鏡頭物件（取代其自帶 render()） */
  setCamera?(camera: Camera): void;
  setSweepPath?(start: Vector3, end: Vector3): void;
  shatterNow?(): void;
  setOptions(o: Partial<VfxOptions>): void;
  prewarm?(
    renderer: WebGLRenderer,
    camera: Camera,
    scene?: Scene,
  ): boolean | void | Promise<boolean | void>;
  readonly phase: VfxPhase;
  readonly finished: boolean;
  readonly elapsed?: number;
  readonly duration?: number;
}

/** VfxManager.spawn 的生成參數 */
export interface VfxSpawnParams {
  position: Vector3;
  direction?: Vector3;
  normal?: Vector3;
  rotation?: Euler;
  quaternion?: Quaternion;
  color?: string;
  size?: number;
  speed?: number;
  detail?: number;
  density?: number;
  quantity?: number;
  /** 光束兩端（世界座標） */
  endpoints?: readonly [Vector3, Vector3];
  /** starblade-cataclysm 掃射路徑（本地 y=0；會重啟時間線，故在 startTime 之前套用） */
  sweepPath?: readonly [Vector3, Vector3];
  angleDeg?: number;
  length?: number;
  width?: number;
  fillMode?: 'forward' | 'center-out';
  warningDuration?: number;
  progressMode?: 'auto' | 'manual';
  theme?: string;
  duration?: number;
  beamDuration?: number;
  /** 彈體初始移動速度（搭配 direction 呼叫 setDirection） */
  travelSpeed?: number;
  /** 初始跳轉的視覺時間（秒），用來對齊遊戲節奏（例如大招直接切入蓄力段） */
  startTime?: number;
  /** 地面高度（供 flame-magic-bolt 焦痕貼地用） */
  groundY?: number;
  /** true＝以真實時間推進（不受慢動作影響，例如大招演出） */
  realTime?: boolean;
  /** true＝對手／Boss 施放之特效（中／低畫質自動套用較低粒子密度以穩住激戰幀率） */
  isOpponent?: boolean;
}
