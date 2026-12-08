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

/** 方向角（仰角與方位角，單位：度；方位 0° = +Z、90° = +X、180° = -Z、270° = -X） */
export interface LightDirectionAngles {
  elevationDeg: number;
  azimuthDeg: number;
}

/**
 * 藝術化分離打光設定（對照目標概念圖）：
 * - `sunDiscDir` 控制天空太陽圓盤、夕陽光暈、體積光束（god rays）與雲海散射，留在開局鏡頭左前方地平線營造夕陽氛圍。
 * - `keyLightDir` 控制實際 DirectionalLight 主平行光與陰影投射，改由開局鏡頭左後上方（側約 55°、仰角 33°）照入，
 *   避免開局逆光把塔身正面、石板路與主角紅袍背面壓成剪影黑塊，同時令陰影向右前方自然投射。
 */
export interface LightTuning {
  /** 天空太陽圓盤、光暈與 god rays 方向（背景左前地平線，與主光源刻意分離） */
  sunDiscDir: LightDirectionAngles;
  /** 場景主平行光與陰影投射方向（開局鏡頭左後上方照入，確保面向鏡頭的塔身、石路與角色均為暖金受光面） */
  keyLightDir: LightDirectionAngles;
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

export interface PostTuning {
  /** 屏幕空間太陽光暈與體積光束開關 */
  sunGlowEnabled: boolean;
  /** 太陽光暈強度 */
  sunGlowIntensity: number;
  /** 遠景輕微景深柔化開關 */
  dofEnabled: boolean;
  /** 遠景景深柔化強度 */
  dofStrength: number;
}

export interface CloudTuning {
  colorHigh: string;
  colorLow: string;
  opacity: number;
  speed: number;
  height: number;
}

export interface SkillTuning {
  /** 最大魔力能量 */
  energyMax: number;
  /** 每秒自動回復魔力 */
  energyRegen: number;
  /** 火龍捲冷卻（秒） */
  fireCooldown: number;
  /** 火龍捲能量消耗 */
  fireCost: number;
  /** 火龍捲推進距離（m） */
  fireRange: number;
  /** 火龍捲持續時間（秒） */
  fireDuration: number;
  /** 冰川突刺冷卻（秒） */
  iceCooldown: number;
  /** 冰川突刺能量消耗 */
  iceCost: number;
  /** 冰川突刺推進距離（m） */
  iceRange: number;
  /** 冰川突刺冰柱數量 */
  iceCount: number;
  /** 雷龍冷卻（秒） */
  lightningCooldown: number;
  /** 雷龍能量消耗 */
  lightningCost: number;
  /** 雷龍射程（m） */
  lightningRange: number;
  /** 風刃旋風冷卻（秒） */
  windCooldown: number;
  /** 風刃旋風能量消耗 */
  windCost: number;
  /** 風刃旋風射程（m） */
  windRange: number;
  /** 風刃旋風飛行速度（m/s） */
  windSpeed: number;
  /** 隕石墜落冷卻（秒） */
  earthCooldown: number;
  /** 隕石墜落能量消耗 */
  earthCost: number;
  /** 隕石墜落射程（m） */
  earthRange: number;
  /** 出招停頓時間（秒，預設 0.07s = 70ms） */
  hitstopSec: number;
  /** 大型命中慢動作開關 */
  slowMoEnabled: boolean;
  /** 大型命中慢動作門檻（單次破磚數） */
  slowMoBrickThreshold: number;
  /** 強光閃 Bloom 疊加峰值 */
  bloomFlashPeak: number;
  /** 玩家技能瞄準輔助開關（準星錐形內自動吸附對手腳下並預判） */
  aimAssistEnabled: boolean;
  /** 瞄準輔助錐形半角（度，預設 ±12°） */
  aimAssistAngleDeg: number;
}

export interface CameraTuning {
  /** 過肩鏡頭向右偏移量（m） */
  shoulderOffset: number;
  /** 鏡頭樞軸高度（m，略高於角色肩線） */
  pivotHeight: number;
  /** 鏡頭跟隨距離（m） */
  distance: number;
}

export type AiDifficulty = 'easy' | 'medium' | 'hard';

export interface AiTuning {
  /** 難度預設檔 */
  difficulty: AiDifficulty;
  /** 偵測威脅與出手前反應時間（秒） */
  reactionTime: number;
  /** 面對來襲技能時的衝刺閃避機率（0..1） */
  dodgeChance: number;
  /** 施法頻率倍率（越高越頻繁） */
  castFrequency: number;
}

export const AI_PRESETS: Readonly<Record<AiDifficulty, Omit<AiTuning, 'difficulty'>>> = {
  easy: { reactionTime: 0.55, dodgeChance: 0.22, castFrequency: 0.7 },
  medium: { reactionTime: 0.35, dodgeChance: 0.45, castFrequency: 1.0 },
  hard: { reactionTime: 0.18, dodgeChance: 0.72, castFrequency: 1.38 },
};

export interface ArenaTuning {
  move: MoveTuning;
  light: LightTuning;
  fog: FogTuning;
  bloom: BloomTuning;
  post: PostTuning;
  clouds: CloudTuning;
  destruction: DestructionTuning;
  skills: SkillTuning;
  camera: CameraTuning;
  ai: AiTuning;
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
    // 天空太陽維持左前地平線（開局鏡頭可見太陽圓盤、霞光與 god rays）
    sunDiscDir: { elevationDeg: 14.5, azimuthDeg: 214 },
    // 主光源改由鏡頭左後上方照入（相對開局視角側偏約 56°、仰角 33°），陰影向右前方投射
    keyLightDir: { elevationDeg: 33, azimuthDeg: 306 },
    sunIntensity: 3.5,
    sunColor: '#ffb454',
    hemiSkyColor: '#8478f0',
    hemiGroundColor: '#283076',
    hemiIntensity: 0.78,
    envIntensity: 0.30,
    exposure: 1.04,
  },
  fog: {
    density: 0.0017,
    color: '#b892d4',
  },
  bloom: {
    intensity: 0.44,
    threshold: 0.96,
    radius: 0.60,
  },
  post: {
    sunGlowEnabled: true,
    sunGlowIntensity: 0.18,
    dofEnabled: true,
    dofStrength: 0.42,
  },
  clouds: {
    colorHigh: '#f09db4',
    colorLow: '#66549a',
    opacity: 0.88,
    speed: 0.45,
    height: -11,
  },
  destruction: {
    maxDebris: 800,
    fadeDelay: 8,
    explosionForce: EXPLOSION_PRESETS.medium.force,
    supportCheck: true,
  },
  skills: {
    energyMax: 100,
    energyRegen: 22,
    fireCooldown: 2.2,
    fireCost: 30,
    fireRange: 25,
    fireDuration: 2.5,
    iceCooldown: 2.0,
    iceCost: 26,
    iceRange: 20,
    iceCount: 14,
    lightningCooldown: 6.0,
    lightningCost: 35,
    lightningRange: 30,
    windCooldown: 4.0,
    windCost: 25,
    windRange: 25,
    windSpeed: 18,
    earthCooldown: 8.0,
    earthCost: 45,
    earthRange: 38,
    hitstopSec: 0.07,
    slowMoEnabled: true,
    slowMoBrickThreshold: 12,
    bloomFlashPeak: 0.42,
    aimAssistEnabled: true,
    aimAssistAngleDeg: 12,
  },
  camera: {
    shoulderOffset: 1.18,
    pivotHeight: 1.68,
    distance: 4.4,
  },
  ai: {
    difficulty: 'medium',
    ...AI_PRESETS.medium,
  },
};

/** 複製一份可修改的調參物件 */
export function createTuning(): ArenaTuning {
  return {
    move: { ...DEFAULT_TUNING.move },
    light: {
      ...DEFAULT_TUNING.light,
      sunDiscDir: { ...DEFAULT_TUNING.light.sunDiscDir },
      keyLightDir: { ...DEFAULT_TUNING.light.keyLightDir },
    },
    fog: { ...DEFAULT_TUNING.fog },
    bloom: { ...DEFAULT_TUNING.bloom },
    post: { ...DEFAULT_TUNING.post },
    clouds: { ...DEFAULT_TUNING.clouds },
    destruction: { ...DEFAULT_TUNING.destruction },
    skills: { ...DEFAULT_TUNING.skills },
    camera: { ...DEFAULT_TUNING.camera },
    ai: { ...DEFAULT_TUNING.ai },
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
