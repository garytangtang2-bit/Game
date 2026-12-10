/** 施法種類（每招獨立 ID，唔再共用） */
export type CastKind =
  | 'basic1'
  | 'basic2'
  | 'basic3'
  | 'fire'
  | 'ice'
  | 'lightning'
  | 'wind'
  | 'earth'
  | 'ultimate';

/** 施法發射點來源（杖頭／左掌／右掌／雙掌中點） */
export type CastEmitterKind = 'staffTip' | 'leftHand' | 'rightHand' | 'bothHands';

/** 單一施法動作時間與發射點規格 */
export interface CastClipSpec {
  readonly clipName: string;
  readonly upperClipName: string;
  readonly durationSec: number;
  readonly releaseRatio: number;
  readonly emitter: CastEmitterKind;
  readonly hasLowerBodyMotion: boolean;
}

/** 各施法種類對應的完整規格表（出手幀時間與 skillCharge.json 對齊） */
export const CAST_CLIP_SPECS: Readonly<Record<CastKind, CastClipSpec>> = {
  basic1: {
    clipName: 'Cast_Basic1', upperClipName: 'Cast_Basic1_Upper',
    durationSec: 0.42, releaseRatio: 0.24, emitter: 'staffTip', hasLowerBodyMotion: false,
  },
  basic2: {
    clipName: 'Cast_Basic2', upperClipName: 'Cast_Basic2_Upper',
    durationSec: 0.40, releaseRatio: 0.325, emitter: 'leftHand', hasLowerBodyMotion: false,
  },
  basic3: {
    clipName: 'Cast_Basic3', upperClipName: 'Cast_Basic3_Upper',
    durationSec: 0.54, releaseRatio: 0.352, emitter: 'bothHands', hasLowerBodyMotion: true,
  },
  fire: {
    clipName: 'Cast_Fire', upperClipName: 'Cast_Fire_Upper',
    durationSec: 0.78, releaseRatio: 0.513, emitter: 'staffTip', hasLowerBodyMotion: true,
  },
  ice: {
    clipName: 'Cast_Ice', upperClipName: 'Cast_Ice_Upper',
    durationSec: 0.82, releaseRatio: 0.463, emitter: 'leftHand', hasLowerBodyMotion: true,
  },
  lightning: {
    clipName: 'Cast_Lightning', upperClipName: 'Cast_Lightning_Upper',
    durationSec: 0.90, releaseRatio: 0.533, emitter: 'leftHand', hasLowerBodyMotion: true,
  },
  wind: {
    clipName: 'Cast_Wind', upperClipName: 'Cast_Wind_Upper',
    durationSec: 0.76, releaseRatio: 0.474, emitter: 'bothHands', hasLowerBodyMotion: true,
  },
  earth: {
    clipName: 'Cast_Earth', upperClipName: 'Cast_Earth_Upper',
    durationSec: 1.50, releaseRatio: 0.667, emitter: 'bothHands', hasLowerBodyMotion: true,
  },
  ultimate: {
    clipName: 'Cast_Ultimate', upperClipName: 'Cast_Ultimate_Upper',
    // Gary 12-10：出手後加「指揮劍劈落 → 命中反衝」，總長 2.05 → 3.4 s，出手時刻仍然 1.40 s
    durationSec: 3.4, releaseRatio: 0.4118, emitter: 'bothHands', hasLowerBodyMotion: true,
  },
};

/** 施法種類對應的程序化動畫名稱 */
export const CAST_CLIP_NAME: Readonly<Record<CastKind, string>> = {
  basic1: CAST_CLIP_SPECS.basic1.clipName,
  basic2: CAST_CLIP_SPECS.basic2.clipName,
  basic3: CAST_CLIP_SPECS.basic3.clipName,
  fire: CAST_CLIP_SPECS.fire.clipName,
  ice: CAST_CLIP_SPECS.ice.clipName,
  lightning: CAST_CLIP_SPECS.lightning.clipName,
  wind: CAST_CLIP_SPECS.wind.clipName,
  earth: CAST_CLIP_SPECS.earth.clipName,
  ultimate: CAST_CLIP_SPECS.ultimate.clipName,
};

/** 各施法動畫的「出招幀」比例常數（0..1，與各招蓄力／發射時機精準對齊） */
export const CAST_RELEASE_RATIO: Readonly<Record<CastKind, number>> = {
  basic1: CAST_CLIP_SPECS.basic1.releaseRatio,
  basic2: CAST_CLIP_SPECS.basic2.releaseRatio,
  basic3: CAST_CLIP_SPECS.basic3.releaseRatio,
  fire: CAST_CLIP_SPECS.fire.releaseRatio,
  ice: CAST_CLIP_SPECS.ice.releaseRatio,
  lightning: CAST_CLIP_SPECS.lightning.releaseRatio,
  wind: CAST_CLIP_SPECS.wind.releaseRatio,
  earth: CAST_CLIP_SPECS.earth.releaseRatio,
  ultimate: CAST_CLIP_SPECS.ultimate.releaseRatio,
};

/** 狀態切換交叉淡入時間（秒，維持在 0.15–0.25 區間） */
export const CROSSFADE = {
  fast: 0.12,
  normal: 0.18,
  smooth: 0.22,
} as const;

/** 舊 Q 版角色目標高度（保留供未改動之對手模型相容） */
export const TARGET_CHAR_HEIGHT = 1.22;

/** 主角寫實比例目標站高（米，約 6.5 頭身） */
export const PLAYER_TARGET_HEIGHT = 1.75;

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
