/** 施法種類 */
export type CastKind = 'raise' | 'long' | 'shoot' | 'channel';

/** 施法種類對應的 KayKit 動畫名稱 */
export const CAST_CLIP_NAME: Record<CastKind, string> = {
  raise: 'Spellcast_Raise',
  long: 'Spellcast_Long',
  shoot: 'Spellcast_Shoot',
  channel: 'Spellcasting',
};

/**
 * 各施法動畫的「出招幀」比例常數（0..1，方便後續依視覺節奏微調）。
 * avatar.cast(kind) 的 Promise 會在動畫播放到此比例時 resolve。
 */
export const CAST_RELEASE_RATIO: Record<CastKind, number> = {
  raise: 0.48,
  long: 0.58,
  shoot: 0.42,
  channel: 0.35,
};

/** 狀態切換交叉淡入時間（秒，維持在 0.15–0.25 區間） */
export const CROSSFADE = {
  fast: 0.15,
  normal: 0.18,
  smooth: 0.22,
} as const;

/** KayKit Rogue_Hooded 目標角色高度（米，對齊 T1 碰撞膠囊 1.20 m） */
export const TARGET_CHAR_HEIGHT = 1.22;

/** 循環播放的動畫清單（其餘為單次播放） */
export const LOOP_CLIPS = new Set<string>([
  'Idle',
  'Running_A',
  'Running_Strafe_Left',
  'Running_Strafe_Right',
  'Walking_Backwards',
  'Jump_Idle',
  'Spellcasting',
  'Blocking',
]);
