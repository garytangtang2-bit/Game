import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 火、冰、雷三招元素專屬施法動作（各自含預備 → 蓄力 → 出手 → 收招四段）：
 * - fire（火龍捲）：法杖於身前畫大圈＋轉身半周＋向前猛戳出（0.40 s 出手，杖頭對準發射點）
 * - ice（冰刺）：單膝跪低＋左手掌心拍地（0.38 s 出手，左掌貼低向前觸發冰刺）
 * - lightning（雷龍）：右手法杖高舉指天引雷＋左手直指目標出雷（0.48 s 出手，左指尖對準發射點）
 */
export const ELEMENT_CAST_DEFS: readonly CastClipDefinition[] = [
  {
    kind: 'fire',
    fullName: CAST_CLIP_SPECS.fire.clipName,
    upperName: CAST_CLIP_SPECS.fire.upperClipName,
    duration: CAST_CLIP_SPECS.fire.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0] } },
      // 預備：法杖掃向右下方跨身起圓
      {
        t: 0.14,
        hipOffset: [0, -0.05, 0],
        bones: {
          hips: [4, 24, 0], spine: [6, 22, 4], chest: [8, 24, 6], head: [-4, -36, 0],
          'upperarm.r': [-42, 34, 34], 'lowerarm.r': [-26, 0, 12], 'hand.r': [18, 0, 14],
          'upperarm.l': [-28, 12, 24], 'lowerarm.l': [-40, 0, 0],
          'upperleg.l': [-16, 8, 4], 'lowerleg.l': [22, 0, 0], 'upperleg.r': [8, -8, -4], 'lowerleg.r': [14, 0, 0],
        },
      },
      // 蓄力上弧＋轉身半周：法杖畫大圈過頭頂，身體順勢轉半周蓄勢
      {
        t: 0.30,
        hipOffset: [0, -0.08, -0.03],
        bones: {
          hips: [4, -92, 0], spine: [-4, -44, -4], chest: [-6, -34, -6], head: [2, 118, 0],
          'upperarm.r': [-146, -24, -44], 'lowerarm.r': [-30, 0, -14], 'hand.r': [-22, 0, -16],
          'upperarm.l': [-52, 22, 42], 'lowerarm.l': [-48, 0, 0],
          'upperleg.l': [14, -18, 4], 'lowerleg.l': [26, 0, 0], 'upperleg.r': [-24, 18, -4], 'lowerleg.r': [32, 0, 0],
        },
      },
      // 蓄力收圓後拉：重心低伏準備突刺
      {
        t: 0.42,
        hipOffset: [0, -0.10, -0.05],
        bones: {
          hips: [8, -56, 0], spine: [8, -32, 0], chest: [6, -24, 0], head: [-6, 82, 0],
          'upperarm.r': [-54, -28, -42], 'lowerarm.r': [-84, 0, -12], 'hand.r': [-14, 0, -8],
          'upperarm.l': [-38, 14, 34], 'lowerarm.l': [-56, 0, 0],
          'upperleg.l': [-20, 0, 4], 'lowerleg.l': [28, 0, 0], 'upperleg.r': [16, 0, -4], 'lowerleg.r': [24, 0, 0],
        },
      },
      // 出手幀（0.513 = 0.40 s）：轉回正向猛力前戳，杖頭直指前方火龍捲起點
      {
        t: 0.513,
        hipOffset: [0, -0.06, 0.10],
        bones: {
          hips: [10, 14, 0], spine: [14, 14, 0], chest: [14, 16, 0], head: [-14, -30, 0],
          'upperarm.r': [-88, 10, 6], 'lowerarm.r': [-8, 0, 0], 'hand.r': [24, 0, 6],
          'upperarm.l': [32, -16, 30], 'lowerarm.l': [-34, 0, 0],
          'upperleg.l': [-32, 0, 4], 'lowerleg.l': [34, 0, 0], 'upperleg.r': [26, 0, -4], 'lowerleg.r': [14, 0, 0],
        },
      },
      // 收招：微震回拉，逐步回正
      {
        t: 0.74,
        hipOffset: [0, -0.02, 0.04],
        bones: {
          hips: [4, 6, 0], spine: [6, 6, 0], chest: [6, 6, 0], head: [-6, -12, 0],
          'upperarm.r': [-52, 8, 4], 'lowerarm.r': [-26, 0, 0], 'hand.r': [10, 0, 4],
          'upperarm.l': [12, -6, 14], 'lowerarm.l': [-18, 0, 0],
          'upperleg.l': [-12, 0, 0], 'lowerleg.l': [14, 0, 0], 'upperleg.r': [10, 0, 0], 'lowerleg.r': [6, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
  {
    kind: 'ice',
    fullName: CAST_CLIP_SPECS.ice.clipName,
    upperName: CAST_CLIP_SPECS.ice.upperClipName,
    duration: CAST_CLIP_SPECS.ice.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0] } },
      // 預備：左手舉高蓄勢，身體微升準備下跪拍地
      {
        t: 0.16,
        hipOffset: [0, 0.04, 0],
        bones: {
          hips: [-4, 12, 0], spine: [-6, 10, 0], chest: [-8, 12, 0], head: [4, -18, 0],
          'upperarm.l': [-138, -10, 22], 'lowerarm.l': [-42, 0, 0], 'hand.l': [-32, 0, 0],
          'upperarm.r': [24, -12, -26], 'lowerarm.r': [-36, 0, 0],
          'upperleg.l': [-28, 0, 4], 'lowerleg.l': [32, 0, 0], 'upperleg.r': [10, 0, -4], 'lowerleg.r': [12, 0, 0],
        },
      },
      // 蓄力下跪：單膝急降，掌心向下蓄勁
      {
        t: 0.34,
        hipOffset: [0, -0.34, 0.06],
        bones: {
          hips: [14, 10, 0], spine: [18, 8, 0], chest: [20, 8, 0], head: [-24, -14, 0],
          'upperarm.l': [-108, -10, 12], 'lowerarm.l': [-52, 0, 0], 'hand.l': [-45, 0, 0],
          'upperarm.r': [44, -18, -32], 'lowerarm.r': [-26, 0, 0],
          'upperleg.l': [-66, 0, 6], 'lowerleg.l': [76, 0, 0], 'upperleg.r': [16, 0, -6], 'lowerleg.r': [88, 0, 0],
        },
      },
      // 出手幀（0.463 = 0.38 s）：單膝跪地，左手掌猛拍地面向前震出冰刺
      {
        t: 0.463,
        hipOffset: [0, -0.44, 0.10],
        bones: {
          hips: [20, 6, 0], spine: [24, -6, 0], chest: [26, -8, 0], head: [-32, 8, 0],
          'upperarm.l': [-46, -12, -6], 'lowerarm.l': [-14, 0, 0], 'hand.l': [-64, 0, 0],
          'upperarm.r': [56, -20, -38], 'lowerarm.r': [-22, 0, 0],
          'upperleg.l': [-76, 0, 6], 'lowerleg.l': [84, 0, 0], 'upperleg.r': [22, 0, -6], 'lowerleg.r': [102, 0, 0],
        },
      },
      // 收招定勢：維持按地片刻再起身
      {
        t: 0.70,
        hipOffset: [0, -0.34, 0.06],
        bones: {
          hips: [14, 4, 0], spine: [16, -4, 0], chest: [16, -4, 0], head: [-20, 4, 0],
          'upperarm.l': [-42, -8, 0], 'lowerarm.l': [-22, 0, 0], 'hand.l': [-44, 0, 0],
          'upperarm.r': [34, -12, -22], 'lowerarm.r': [-24, 0, 0],
          'upperleg.l': [-52, 0, 4], 'lowerleg.l': [60, 0, 0], 'upperleg.r': [14, 0, -4], 'lowerleg.r': [68, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
  {
    kind: 'lightning',
    fullName: CAST_CLIP_SPECS.lightning.clipName,
    upperName: CAST_CLIP_SPECS.lightning.upperClipName,
    duration: CAST_CLIP_SPECS.lightning.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0] } },
      // 預備：開胸舉杖，重心微沉
      {
        t: 0.16,
        hipOffset: [0, -0.05, 0],
        bones: {
          hips: [0, -14, 0], spine: [-6, -12, 0], chest: [-10, -14, -4], head: [-10, 20, 0],
          'upperarm.r': [-128, 0, -24], 'lowerarm.r': [-26, 0, 0], 'hand.r': [-16, 0, 0],
          'upperarm.l': [-34, 18, 26], 'lowerarm.l': [-78, 0, 0], 'hand.l': [-20, 0, 0],
          'upperleg.l': [-12, 0, 4], 'lowerleg.l': [16, 0, 0], 'upperleg.r': [10, 0, -4], 'lowerleg.r': [14, 0, 0],
        },
      },
      // 蓄力引雷：右手法杖筆直高舉指天引落天雷，抬頭仰望，左手聚能收胸
      {
        t: 0.38,
        hipOffset: [0, 0.03, -0.03],
        bones: {
          hips: [-4, -18, 0], spine: [-10, -12, 0], chest: [-14, -12, -6], head: [-24, 18, 0],
          'upperarm.r': [-168, 0, -12], 'lowerarm.r': [-6, 0, 0], 'hand.r': [-20, 0, 0],
          'upperarm.l': [-46, -14, 12], 'lowerarm.l': [-96, 0, 0], 'hand.l': [-28, 0, 0],
          'upperleg.l': [-8, 0, 5], 'lowerleg.l': [10, 0, 0], 'upperleg.r': [12, 0, -5], 'lowerleg.r': [12, 0, 0],
        },
      },
      // 出手幀（0.533 = 0.48 s）：杖仍高舉接雷，左手猛然筆直指向前方目標導出雷龍
      {
        t: 0.533,
        hipOffset: [0, -0.05, 0.08],
        bones: {
          hips: [8, 12, 0], spine: [10, 14, 0], chest: [10, 14, -4], head: [-10, -24, 0],
          'upperarm.r': [-158, -8, -18], 'lowerarm.r': [-10, 0, 0], 'hand.r': [-16, 0, 0],
          'upperarm.l': [-90, -8, -4], 'lowerarm.l': [-6, 0, 0], 'hand.l': [-12, 0, 0],
          'upperleg.l': [-26, 0, 5], 'lowerleg.l': [28, 0, 0], 'upperleg.r': [22, 0, -5], 'lowerleg.r': [16, 0, 0],
        },
      },
      // 收招：保持指雷餘勢後放下法杖
      {
        t: 0.78,
        hipOffset: [0, -0.02, 0.03],
        bones: {
          hips: [4, 6, 0], spine: [4, 6, 0], chest: [4, 6, 0], head: [-4, -10, 0],
          'upperarm.r': [-108, -4, -14], 'lowerarm.r': [-24, 0, 0], 'hand.r': [-8, 0, 0],
          'upperarm.l': [-56, -4, 4], 'lowerarm.l': [-18, 0, 0], 'hand.l': [-8, 0, 0],
          'upperleg.l': [-10, 0, 0], 'lowerleg.l': [12, 0, 0], 'upperleg.r': [8, 0, 0], 'lowerleg.r': [8, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
];
