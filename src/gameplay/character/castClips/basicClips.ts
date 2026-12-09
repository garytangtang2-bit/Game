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
      { t: 0.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0] } },
      // 預備＋蓄力：右肩後拉高舉法杖，胸向右轉蓄力
      {
        t: 0.12,
        bones: {
          spine: [-4, -14, 0], chest: [-6, -20, -4], head: [0, 18, 0],
          'upperarmr': [-115, -18, -32], 'lowerarmr': [-38, 0, -10], 'handr': [-18, 0, -12],
          'upperarml': [-22, 10, 18], 'lowerarml': [-35, 0, 0],
        },
      },
      // 出手幀（0.24）：法杖斜揮前指，手腕甩動令杖頭對正前方目標
      {
        t: 0.24,
        bones: {
          spine: [10, 14, 0], chest: [12, 22, 4], head: [-6, -18, 0],
          'upperarmr': [-84, 14, 10], 'lowerarmr': [-16, 0, 6], 'handr': [22, -8, 12],
          'upperarml': [18, -8, 22], 'lowerarml': [-28, 0, 0],
        },
      },
      // 跟隨收招：法杖隨慣性斜落左下再回位
      {
        t: 0.56,
        bones: {
          spine: [6, 18, 0], chest: [6, 20, 4], head: [-4, -14, 0],
          'upperarmr': [-42, 24, 28], 'lowerarmr': [-24, 0, 10], 'handr': [30, -10, 16],
          'upperarml': [22, -10, 18], 'lowerarml': [-20, 0, 0],
        },
      },
      { t: 1.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0] } },
    ],
  },
  {
    kind: 'basic2',
    fullName: CAST_CLIP_SPECS.basic2.clipName,
    upperName: CAST_CLIP_SPECS.basic2.upperClipName,
    duration: CAST_CLIP_SPECS.basic2.durationSec,
    frames: [
      { t: 0.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0] } },
      // 預備＋蓄力：左臂收至左腰蓄勢，身微左轉
      {
        t: 0.16,
        bones: {
          spine: [-4, 18, 0], chest: [-4, 24, 4], head: [0, -20, 0],
          'upperarml': [22, 16, 24], 'lowerarml': [-95, 0, 0], 'handl': [-25, 0, 0],
          'upperarmr': [16, -12, -20], 'lowerarmr': [-34, 0, 0],
        },
      },
      // 出手幀（0.325）：左手掌直推向前，腕背立掌對準目標
      {
        t: 0.325,
        bones: {
          spine: [10, -16, 0], chest: [12, -22, -4], head: [-6, 18, 0],
          'upperarml': [-88, -12, -6], 'lowerarml': [-10, 0, 0], 'handl': [-42, 0, 0],
          'upperarmr': [30, -16, -26], 'lowerarmr': [-42, 0, 0],
        },
      },
      {
        t: 0.62,
        bones: {
          spine: [6, -10, 0], chest: [6, -12, -2], head: [-3, 10, 0],
          'upperarml': [-66, -8, 6], 'lowerarml': [-22, 0, 0], 'handl': [-20, 0, 0],
          'upperarmr': [14, -8, -14], 'lowerarmr': [-26, 0, 0],
        },
      },
      { t: 1.0, bones: { spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0] } },
    ],
  },
  {
    kind: 'basic3',
    fullName: CAST_CLIP_SPECS.basic3.clipName,
    upperName: CAST_CLIP_SPECS.basic3.upperClipName,
    duration: CAST_CLIP_SPECS.basic3.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], 'upperarml': [0, 0, 0], 'upperarmr': [0, 0, 0] } },
      // 預備＋轉身蓄力：半轉身蓄勁，雙手收胸側微蹲
      {
        t: 0.16,
        hipOffset: [0, -0.09, -0.04],
        bones: {
          hips: [4, -42, 0], spine: [6, -34, 0], chest: [4, -28, 0], head: [-4, 64, 0],
          'upperarml': [-34, -10, 26], 'lowerarml': [-92, 0, -14], 'handl': [-20, 0, 0],
          'upperarmr': [-30, 12, -28], 'lowerarmr': [-88, 0, 14], 'handr': [-18, 0, 0],
          'upperlegl': [-18, 12, 6], 'lowerlegl': [24, 0, 0],
          'upperlegr': [10, -14, -6], 'lowerlegr': [22, 0, 0],
        },
      },
      // 出手幀（0.352）：身體猛轉回正向，雙手同時向前推掌爆發
      {
        t: 0.352,
        hipOffset: [0, -0.06, 0.07],
        bones: {
          hips: [8, 8, 0], spine: [12, 8, 0], chest: [14, 6, 0], head: [-14, -12, 0],
          'upperarml': [-88, -14, -10], 'lowerarml': [-12, 0, 0], 'handl': [-46, 0, 0],
          'upperarmr': [-88, 14, 10], 'lowerarmr': [-12, 0, 0], 'handr': [-42, 0, 0],
          'upperlegl': [-24, 0, 4], 'lowerlegl': [28, 0, 0],
          'upperlegr': [20, 0, -4], 'lowerlegr': [16, 0, 0],
        },
      },
      {
        t: 0.68,
        hipOffset: [0, -0.03, 0.03],
        bones: {
          hips: [4, 4, 0], spine: [6, 4, 0], chest: [6, 2, 0], head: [-6, -4, 0],
          'upperarml': [-52, -8, 6], 'lowerarml': [-22, 0, 0], 'handl': [-16, 0, 0],
          'upperarmr': [-52, 8, -6], 'lowerarmr': [-22, 0, 0], 'handr': [-14, 0, 0],
          'upperlegl': [-10, 0, 0], 'lowerlegl': [12, 0, 0],
          'upperlegr': [8, 0, 0], 'lowerlegr': [8, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0], 'upperlegl': [0, 0, 0], 'lowerlegl': [0, 0, 0], 'upperlegr': [0, 0, 0], 'lowerlegr': [0, 0, 0] } },
    ],
  },
];
