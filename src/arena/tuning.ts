import { EXPLOSION_PRESETS, type DestructionTuning } from './destruction/types';

/**
 * 競技場與移動調參預設值（?debug 面板即時修改並可匯出 JSON）。
 */
export interface MoveTuning {
  /** 基礎跑步速度（m/s） */
  runSpeed: number;
  /** 地面加速度（m/s²） */
  accel: number;
  /** 地面減速度（m/s²） */
  decel: number;
  /** 反向急停減速度（m/s²） */
  reverseDecel: number;
  /** 空中加速度（m/s²） */
  airAccel: number;
  /** 空中減速度（m/s²） */
  airDecel: number;
  /** 角色轉向速率 */
  turnRate: number;
  /** 重力加速度（m/s²） */
  gravity: number;
  /** 最大下落速度（m/s） */
  maxFallSpeed: number;
  /** 一段跳初速（m/s） */
  jumpSpeed: number;
  /** 二段跳初速（m/s） */
  doubleJumpSpeed: number;
  /** 衝刺速度（m/s） */
  dashSpeed: number;
  /** 衝刺持續時間（秒） */
  dashDuration: number;
  /** 衝刺冷卻時間（秒） */
  dashCooldown: number;
  /** 懸浮滑翔時的最大下降速度（m/s） */
  hoverFallSpeed: number;
  /** 懸浮每秒消耗體力 */
  hoverStaminaDrain: number;
  /** 最大體力 */
  staminaMax: number;
  /** 落地後每秒回復體力 */
  staminaRegen: number;
  /** 停止消耗後開始回復的延遲（秒） */
  staminaRegenDelay: number;
}

export interface LightTuning {
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunIntensity: number;
  sunColor: string;
  hemiSkyColor: string;
  hemiGroundColor: string;
  hemiIntensity: number;
  envIntensity: number;
  exposure: number;
}

export interface FogTuning {
  density: number;
  color: string;
}

export interface BloomTuning {
  intensity: number;
  threshold: number;
  radius: number;
}

export interface CloudTuning {
  colorHigh: string;
  colorLow: string;
  opacity: number;
  speed: number;
  height: number;
}

export interface ArenaTuning {
  move: MoveTuning;
  light: LightTuning;
  fog: FogTuning;
  bloom: BloomTuning;
  clouds: CloudTuning;
  destruction: DestructionTuning;
}

/** T1 預設調參值 */
export const DEFAULT_TUNING: Readonly<ArenaTuning> = {
  move: {
    runSpeed: 7.0,
    accel: 46,
    decel: 54,
    reverseDecel: 82,
    airAccel: 30,
    airDecel: 12,
    turnRate: 16,
    gravity: 26,
    maxFallSpeed: 32,
    jumpSpeed: 10.6,
    doubleJumpSpeed: 9.6,
    dashSpeed: 22,
    dashDuration: 0.25,
    dashCooldown: 0.8,
    hoverFallSpeed: 1.5,
    hoverStaminaDrain: 28,
    staminaMax: 100,
    staminaRegen: 38,
    staminaRegenDelay: 0.35,
  },
  light: {
    sunElevationDeg: 30,
    sunAzimuthDeg: 38,
    sunIntensity: 3.2,
    sunColor: '#ffd29d',
    hemiSkyColor: '#e8a8d4',
    hemiGroundColor: '#3d5634',
    hemiIntensity: 1.0,
    envIntensity: 0.65,
    exposure: 1.05,
  },
  fog: {
    density: 0.0014,
    color: '#d9a4bc',
  },
  bloom: {
    intensity: 0.55,
    threshold: 0.92,
    radius: 0.62,
  },
  clouds: {
    colorHigh: '#ffc4ae',
    colorLow: '#725992',
    opacity: 0.78,
    speed: 0.45,
    height: -18,
  },
  destruction: {
    maxDebris: 800,
    fadeDelay: 8,
    explosionForce: EXPLOSION_PRESETS.medium.force,
    supportCheck: true,
  },
};

/** 複製一份可修改的調參物件 */
export function createTuning(): ArenaTuning {
  return {
    move: { ...DEFAULT_TUNING.move },
    light: { ...DEFAULT_TUNING.light },
    fog: { ...DEFAULT_TUNING.fog },
    bloom: { ...DEFAULT_TUNING.bloom },
    clouds: { ...DEFAULT_TUNING.clouds },
    destruction: { ...DEFAULT_TUNING.destruction },
  };
}

/** 將目前調參匯出為 JSON 檔案下載 */
export function downloadTuningJson(tuning: ArenaTuning): void {
  const json = JSON.stringify(tuning, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'magic-duel-tuning.json';
  a.click();
  URL.revokeObjectURL(url);
}
