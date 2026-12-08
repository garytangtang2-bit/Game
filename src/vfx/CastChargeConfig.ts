import { Color } from 'three';

/** 玩家施法蓄力種類（普攻與五大元素＋星劍大招；Boss 絕不可共用） */
export type CastChargeKind = 'basic' | 'fire' | 'ice' | 'lightning' | 'wind' | 'earth' | 'ultimate';

/** 施法階段（供 SkillManager.onCastPhase 驅動角色動作） */
export type CastPhase = 'charge' | 'release' | 'recover';

/** 蓄力特效生命週期（對齊 VISUAL_STANDARD §1） */
export type CastChargeLifecycle = 'starting' | 'active' | 'ending' | 'finished';

/** 蓄力期間回報給世界／鏡頭的環境反應數值 */
export interface CastChargeWorldResponse {
  /** 環境壓暗權重（0..1，比照 meteor-strike envDarkness） */
  readonly envDarkness: number;
  /** 鏡頭推進距離（m，於蓄力尾段平滑推近） */
  readonly cameraPushIn: number;
  /** 鏡頭 FOV 收緊度數（deg，蓄力尾段微縮，釋放瞬間彈回） */
  readonly fovSqueezeDeg: number;
  /** 蓄力脈衝微震動（0..0.06） */
  readonly pulseTrauma: number;
  /** 釋放閃光強度（0..1） */
  readonly releaseFlash: number;
}

/** 單一元素蓄力的視覺規格與配色 */
export interface CastChargeElementSpec {
  readonly kind: CastChargeKind;
  readonly index: number; // 0=basic,1=fire,2=ice,3=lightning,4=wind,5=earth,6=ultimate
  readonly primary: string;
  readonly inlay: string;
  readonly hotCore: string;
  readonly darkInk: string;
  /** 腳下法陣半徑（m） */
  readonly sigilRadius: number;
  /** 遠方粒子與光帶內吸起始半徑（m） */
  readonly suctionRadius: number;
  /** 是否有遠端地面目標鎖定法陣 */
  readonly hasTargetTelegraph: boolean;
  /** 目標鎖定法陣半徑（m） */
  readonly targetRadius: number;
  /** 環境壓暗倍率（0..1） */
  readonly darkenScale: number;
  /** 鏡頭推進／FOV 收緊倍率（0..1） */
  readonly cameraScale: number;
  /** 節拍數（心跳脈衝次數） */
  readonly beatCount: number;
  /** 固定隨機種子 */
  readonly seed: number;
}

export const CAST_CHARGE_SPECS: Readonly<Record<CastChargeKind, CastChargeElementSpec>> = {
  basic: {
    kind: 'basic', index: 0,
    primary: '#ffaa44', inlay: '#fff2cc', hotCore: '#ffffff', darkInk: '#2a0d04',
    sigilRadius: 0.0, suctionRadius: 0.0, hasTargetTelegraph: false, targetRadius: 0,
    darkenScale: 0.0, cameraScale: 0.0, beatCount: 0, seed: 10111,
  },
  fire: {
    kind: 'fire', index: 1,
    primary: '#ff5e18', inlay: '#ffd466', hotCore: '#fff6d8', darkInk: '#240602',
    sigilRadius: 1.85, suctionRadius: 4.8, hasTargetTelegraph: false, targetRadius: 0,
    darkenScale: 0.36, cameraScale: 0.34, beatCount: 3, seed: 20413,
  },
  ice: {
    kind: 'ice', index: 2,
    primary: '#32c8ff', inlay: '#d6f8ff', hotCore: '#f4feff', darkInk: '#061a2e',
    sigilRadius: 1.85, suctionRadius: 4.8, hasTargetTelegraph: false, targetRadius: 0,
    darkenScale: 0.34, cameraScale: 0.34, beatCount: 3, seed: 30851,
  },
  lightning: {
    kind: 'lightning', index: 3,
    primary: '#9e44ff', inlay: '#7ce8ff', hotCore: '#f8f0ff', darkInk: '#16042a',
    sigilRadius: 2.05, suctionRadius: 5.5, hasTargetTelegraph: false, targetRadius: 0,
    darkenScale: 0.56, cameraScale: 0.44, beatCount: 4, seed: 41207,
  },
  wind: {
    kind: 'wind', index: 4,
    primary: '#56e8c8', inlay: '#d8fff4', hotCore: '#f4fffa', darkInk: '#06241d',
    sigilRadius: 1.80, suctionRadius: 5.2, hasTargetTelegraph: false, targetRadius: 0,
    darkenScale: 0.28, cameraScale: 0.32, beatCount: 3, seed: 51923,
  },
  earth: {
    kind: 'earth', index: 5,
    primary: '#f08c24', inlay: '#ffe078', hotCore: '#fff8e0', darkInk: '#261103',
    sigilRadius: 2.75, suctionRadius: 6.8, hasTargetTelegraph: true, targetRadius: 5.4,
    darkenScale: 0.78, cameraScale: 0.78, beatCount: 5, seed: 62731,
  },
  ultimate: {
    kind: 'ultimate', index: 6,
    primary: '#ffba2e', inlay: '#fff1a6', hotCore: '#fffef2', darkInk: '#2b1204',
    sigilRadius: 3.65, suctionRadius: 8.0, hasTargetTelegraph: true, targetRadius: 7.4,
    darkenScale: 1.0, cameraScale: 1.0, beatCount: 6, seed: 82961,
  },
};

/** 決定性偽隨機數產生器（Mulberry32，確保 seek 與重播完全一致） */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 節拍脈衝評估結果（參照 darkchain-detonation DARKCHAIN_BEATS） */
export interface BeatSample {
  /** 脈衝瞬時強度（0..1，快攻 0.015 + 緩和 0.055） */
  beat: number;
  /** 核心能量球半徑倍率（0..1，隨節拍階梯增長並於尾段壓縮） */
  orbScale: number;
  /** 尾段壓縮權重（0..1，p ∈ [0.84, 1.0]） */
  compress: number;
}

/** 依歸一化進度 p（0..1）計算心跳脈衝與尾段壓縮，完全決定性（支援 seek） */
export function evaluateChargeBeats(p: number, beatCount: number, out: BeatSample): BeatSample {
  const clamped = Math.max(0, Math.min(1, p));
  if (beatCount <= 0) {
    out.beat = 0;
    out.orbScale = clamped;
    out.compress = 0;
    return out;
  }
  // 壓縮窗：最後 14% 進度向內驟縮積蓄爆發張力（darkchain compressionStart 技法）
  const compStart = 0.86;
  const compress = clamped > compStart ? (clamped - compStart) / (1 - compStart) : 0;
  const stepBase = 0.16;
  const span = (compStart - stepBase) / beatCount;
  let beat = 0;
  let scale = 0.22;
  for (let i = 0; i < beatCount; i++) {
    const start = stepBase + i * span;
    const target = 0.22 + ((i + 1) / beatCount) * 0.78;
    if (clamped < start) break;
    const age = clamped - start;
    const attack = span * 0.22;
    const settle = span * 0.56;
    const peak = target * 1.12;
    if (age < attack) {
      const q = age / attack;
      scale += (peak - scale) * (1 - (1 - q) * (1 - q) * (1 - q));
      beat = Math.sin(q * Math.PI * 0.5);
      break;
    }
    if (age < attack + settle) {
      const q = (age - attack) / settle;
      const sm = q * q * (3 - 2 * q);
      scale = peak + (target - peak) * (1 - (1 - q) * (1 - q));
      beat = 1 - sm;
      break;
    }
    scale = target;
  }
  const appear = Math.min(1, clamped / 0.12);
  const compMul = compress > 0 ? 1 - 0.34 * compress * (0.35 + 0.65 * compress) : 1;
  out.beat = beat;
  out.orbScale = scale * appear * compMul;
  out.compress = compress;
  return out;
}

/** 輔助：解析十六進位色碼寫入既有 Color（零 GC） */
export function setHexColor(target: Color, hex: string): Color {
  return target.set(hex);
}
