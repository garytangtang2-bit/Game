import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 普攻 3 段連招（0.8 秒內接續下一段）：
 * - ① basic1：右手法杖右上蓄勢斜揮，出手幀（t=0.24）杖頭對準前方發射點；
 * - ② basic2：重心左移蓄腰，出手幀（t=0.325）左手猛推掌；
 * - ③ basic3：半轉身蓄力，出手幀（t=0.352）雙手同時前推。
 */
export const BASIC_CAST_DEFS: readonly CastClipDefinition[] = [
  {
    kind: 'basic1',
    fullName: CAST_CLIP_SPECS.basic1.clipName,
    upperName: CAST_CLIP_SPECS.basic1.upperClipName,
    duration: CAST_CLIP_SPECS.basic1.durationSec,
    frames: [
      { t: 0.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0] } },
      // 預備＋蓄力：右肩後拉高舉法杖，胸向右轉蓄力
      {
        t: 0.12,
        bones: {
          spine: [-4, -14, 0], chest: [-6, -20, -4], head: [0, 18, 0],
          'upperarm.r': [-115, -18, -32], 'lowerarm.r': [-38, 0, -10], 'hand.r': [-18, 0, -12],
          'upperarm.l': [-22, 10, 18], 'lowerarm.l': [-35, 0, 0],
        },
      },
      // 出手幀（0.24）：法杖斜揮前指，手腕甩動令杖頭對正前方目標
      {
        t: 0.24,
        bones: {
          spine: [10, 14, 0], chest: [12, 22, 4], head: [-6, -18, 0],
          'upperarm.r': [-84, 14, 10], 'lowerarm.r': [-16, 0, 6], 'hand.r': [22, -8, 12],
          'upperarm.l': [18, -8, 22], 'lowerarm.l': [-28, 0, 0],
        },
      },
      // 跟隨收招：法杖隨慣性斜落左下再回位
      {
        t: 0.56,
        bones: {
          spine: [6, 18, 0], chest: [6, 20, 4], head: [-4, -14, 0],
          'upperarm.r': [-42, 24, 28], 'lowerarm.r': [-24, 0, 10], 'hand.r': [30, -10, 16],
          'upperarm.l': [22, -10, 18], 'lowerarm.l': [-20, 0, 0],
        },
      },
      { t: 1.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0] } },
    ],
  },
  {
    kind: 'basic2',
    fullName: CAST_CLIP_SPECS.basic2.clipName,
    upperName: CAST_CLIP_SPECS.basic2.upperClipName,
    duration: CAST_CLIP_SPECS.basic2.durationSec,
    frames: [
      { t: 0.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0] } },
      // 預備＋蓄力：左臂收至左腰蓄勢，身微左轉
      {
        t: 0.16,
        bones: {
          spine: [-4, 18, 0], chest: [-4, 24, 4], head: [0, -20, 0],
          'upperarm.l': [22, 16, 24], 'lowerarm.l': [-95, 0, 0], 'hand.l': [-25, 0, 0],
          'upperarm.r': [16, -12, -20], 'lowerarm.r': [-34, 0, 0],
        },
      },
      // 出手幀（0.325）：左手掌直推向前，腕背立掌對準目標
      {
        t: 0.325,
        bones: {
          spine: [10, -16, 0], chest: [12, -22, -4], head: [-6, 18, 0],
          'upperarm.l': [-88, -12, -6], 'lowerarm.l': [-10, 0, 0], 'hand.l': [-42, 0, 0],
          'upperarm.r': [30, -16, -26], 'lowerarm.r': [-42, 0, 0],
        },
      },
      {
        t: 0.62,
        bones: {
          spine: [6, -10, 0], chest: [6, -12, -2], head: [-3, 10, 0],
          'upperarm.l': [-66, -8, 6], 'lowerarm.l': [-22, 0, 0], 'hand.l': [-20, 0, 0],
          'upperarm.r': [14, -8, -14], 'lowerarm.r': [-26, 0, 0],
        },
      },
      { t: 1.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0] } },
    ],
  },
  {
    kind: 'basic3',
    fullName: CAST_CLIP_SPECS.basic3.clipName,
    upperName: CAST_CLIP_SPECS.basic3.upperClipName,
    duration: CAST_CLIP_SPECS.basic3.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'upperarm.r': [0, 0, 0] } },
      // 預備＋轉身蓄力：半轉身蓄勁，雙手收胸側微蹲
      {
        t: 0.16,
        hipOffset: [0, -0.09, -0.04],
        bones: {
          hips: [4, -42, 0], spine: [6, -34, 0], chest: [4, -28, 0], head: [-4, 64, 0],
          'upperarm.l': [-34, -10, 26], 'lowerarm.l': [-92, 0, -14], 'hand.l': [-20, 0, 0],
          'upperarm.r': [-30, 12, -28], 'lowerarm.r': [-88, 0, 14], 'hand.r': [-18, 0, 0],
          'upperleg.l': [-18, 12, 6], 'lowerleg.l': [24, 0, 0],
          'upperleg.r': [10, -14, -6], 'lowerleg.r': [22, 0, 0],
        },
      },
      // 出手幀（0.352）：身體猛轉回正向，雙手同時向前推掌爆發
      {
        t: 0.352,
        hipOffset: [0, -0.06, 0.07],
        bones: {
          hips: [8, 8, 0], spine: [12, 8, 0], chest: [14, 6, 0], head: [-14, -12, 0],
          'upperarm.l': [-88, -14, -10], 'lowerarm.l': [-12, 0, 0], 'hand.l': [-46, 0, 0],
          'upperarm.r': [-88, 14, 10], 'lowerarm.r': [-12, 0, 0], 'hand.r': [-42, 0, 0],
          'upperleg.l': [-24, 0, 4], 'lowerleg.l': [28, 0, 0],
          'upperleg.r': [20, 0, -4], 'lowerleg.r': [16, 0, 0],
        },
      },
      {
        t: 0.68,
        hipOffset: [0, -0.03, 0.03],
        bones: {
          hips: [4, 4, 0], spine: [6, 4, 0], chest: [6, 2, 0], head: [-6, -4, 0],
          'upperarm.l': [-52, -8, 6], 'lowerarm.l': [-22, 0, 0], 'hand.l': [-16, 0, 0],
          'upperarm.r': [-52, 8, -6], 'lowerarm.r': [-22, 0, 0], 'hand.r': [-14, 0, 0],
          'upperleg.l': [-10, 0, 0], 'lowerleg.l': [12, 0, 0],
          'upperleg.r': [8, 0, 0], 'lowerleg.r': [8, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
];
