import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 風、土、大招三招專屬施法動作（各自含預備 → 蓄力 → 出手 → 收招四段）：
 * - wind（風刃／旋風）：雙手於胸前交叉蓄力 → 橫向大幅揮開並伴隨身體扭轉（0.36 s 出手）
 * - earth（隕石）：雙手由下向上高托天際 → 猛力向下壓＋重下蹲（1.00 s 出手）
 * - ultimate（大招火神劍，Gary 12-10 武俠御劍）：左手劍指掐劍訣、右手法杖頭頂畫圈召劍 → 1.40 s 劍指一劃指向 Boss
 *   → 御劍跟劍勢下壓 → 命中收劍訣定格（3.4 s；模型冇手指骨，劍指靠手腕同前臂一線表現）
 */
export const HEAVY_CAST_DEFS: readonly CastClipDefinition[] = [
  {
    kind: 'wind',
    fullName: CAST_CLIP_SPECS.wind.clipName,
    upperName: CAST_CLIP_SPECS.wind.upperClipName,
    duration: CAST_CLIP_SPECS.wind.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0] } },
      // 預備＋蓄力：身體向左盤轉，雙手緊密交叉於胸前成 X 字蓄風
      {
        t: 0.28,
        hipOffset: [0, -0.09, -0.03],
        bones: {
          hips: [6, 26, 0], spine: [8, 22, 0], chest: [10, 22, 0], head: [-8, -52, 0],
          'upperarml': [-74, -26, -36], 'lowerarml': [-58, 0, -18], 'handl': [-18, 0, -12],
          'upperarmr': [-74, 26, 36], 'lowerarmr': [-58, 0, 18], 'handr': [-18, 0, 12],
          'upperlegl': [-22, 10, 6], 'lowerlegl': [30, 0, 0], 'upperlegr': [12, -10, -6], 'lowerlegr': [22, 0, 0],
        },
      },
      // 出手幀（0.474 = 0.36 s）：雙臂由胸前橫向猛然大幅揮開，腰胸強力扭轉甩出旋風
      {
        t: 0.474,
        hipOffset: [0, -0.05, 0.06],
        bones: {
          hips: [8, -24, 0], spine: [10, -22, 0], chest: [12, -24, 0], head: [-10, 52, 0],
          'upperarml': [-84, 34, 58], 'lowerarml': [-10, 0, 12], 'handl': [-26, 0, 22],
          'upperarmr': [-84, -34, -58], 'lowerarmr': [-10, 0, -12], 'handr': [-26, 0, -22],
          'upperlegl': [14, -8, 6], 'lowerlegl': [18, 0, 0], 'upperlegr': [-24, 12, -6], 'lowerlegr': [26, 0, 0],
        },
      },
      // 跟隨收招：雙臂順勢拉至兩側後方再回正
      {
        t: 0.72,
        hipOffset: [0, -0.02, 0.02],
        bones: {
          hips: [4, -14, 0], spine: [4, -12, 0], chest: [4, -12, 0], head: [-4, 26, 0],
          'upperarml': [-66, 48, 72], 'lowerarml': [-18, 0, 8], 'handl': [-12, 0, 14],
          'upperarmr': [-66, -48, -72], 'lowerarmr': [-18, 0, -8], 'handr': [-12, 0, -14],
          'upperlegl': [6, 0, 0], 'lowerlegl': [10, 0, 0], 'upperlegr': [-10, 0, 0], 'lowerlegr': [12, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0], 'upperlegl': [0, 0, 0], 'lowerlegl': [0, 0, 0], 'upperlegr': [0, 0, 0], 'lowerlegr': [0, 0, 0] } },
    ],
  },
  {
    kind: 'earth',
    fullName: CAST_CLIP_SPECS.earth.clipName,
    upperName: CAST_CLIP_SPECS.earth.upperClipName,
    duration: CAST_CLIP_SPECS.earth.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0] } },
      // 預備：微蹲，雙手垂低於膝前掌心朝上準備托起
      {
        t: 0.16,
        hipOffset: [0, -0.14, 0],
        bones: {
          hips: [10, 0, 0], spine: [12, 0, 0], chest: [12, 0, 0], head: [-12, 0, 0],
          'upperarml': [-34, -14, 14], 'lowerarml': [-36, 0, 0], 'handl': [24, 0, 0],
          'upperarmr': [-34, 14, -14], 'lowerarmr': [-36, 0, 0], 'handr': [24, 0, 0],
          'upperlegl': [-28, 0, 6], 'lowerlegl': [42, 0, 0], 'upperlegr': [-28, 0, -6], 'lowerlegr': [42, 0, 0],
        },
      },
      // 蓄力上托：雙手由下向上猛托至頭頂，挺胸仰首牽引高空隕石
      {
        t: 0.52,
        hipOffset: [0, 0.04, -0.04],
        bones: {
          hips: [-6, 0, 0], spine: [-10, 0, 0], chest: [-14, 0, 0], head: [-20, 0, 0],
          'upperarml': [-158, -10, 22], 'lowerarml': [-18, 0, 0], 'handl': [-36, 0, 0],
          'upperarmr': [-158, 10, -22], 'lowerarmr': [-18, 0, 0], 'handr': [-36, 0, 0],
          'upperlegl': [-6, 0, 6], 'lowerlegl': [8, 0, 0], 'upperlegr': [-6, 0, -6], 'lowerlegr': [8, 0, 0],
        },
      },
      // 出手幀（0.667 = 1.00 s）：雙手猛力向下壓落＋配合深下蹲定勢砸落隕石
      {
        t: 0.667,
        hipOffset: [0, -0.36, 0.08],
        bones: {
          hips: [18, 0, 0], spine: [22, 0, 0], chest: [24, 0, 0], head: [-28, 0, 0],
          'upperarml': [-52, -16, -8], 'lowerarml': [-16, 0, 0], 'handl': [-54, 0, 0],
          'upperarmr': [-52, 16, 8], 'lowerarmr': [-16, 0, 0], 'handr': [-54, 0, 0],
          'upperlegl': [-58, 0, 8], 'lowerlegl': [86, 0, 0], 'upperlegr': [-58, 0, -8], 'lowerlegr': [86, 0, 0],
        },
      },
      // 收招：承受重壓餘震後徐徐起身
      {
        t: 0.84,
        hipOffset: [0, -0.22, 0.04],
        bones: {
          hips: [10, 0, 0], spine: [12, 0, 0], chest: [12, 0, 0], head: [-14, 0, 0],
          'upperarml': [-42, -10, 4], 'lowerarml': [-22, 0, 0], 'handl': [-30, 0, 0],
          'upperarmr': [-42, 10, -4], 'lowerarmr': [-22, 0, 0], 'handr': [-30, 0, 0],
          'upperlegl': [-34, 0, 6], 'lowerlegl': [50, 0, 0], 'upperlegr': [-34, 0, -6], 'lowerlegr': [50, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0], 'upperlegl': [0, 0, 0], 'lowerlegl': [0, 0, 0], 'upperlegr': [0, 0, 0], 'lowerlegr': [0, 0, 0] } },
    ],
  },
  {
    kind: 'ultimate',
    fullName: CAST_CLIP_SPECS.ultimate.clipName,
    upperName: CAST_CLIP_SPECS.ultimate.upperClipName,
    duration: CAST_CLIP_SPECS.ultimate.durationSec,
    frames: [
      // 起始＝雙手自然垂下（舊版 [0,0,0] 係 T 字基準姿勢，每次施法手臂都會先向兩邊打開）
      {
        t: 0.0,
        hipOffset: [0, 0, 0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-0.6, -19.5, -3.5], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-0.6, 19.5, 3.5], 'handr': [0, 0, 0],
          'upperlegl': [0, 0, 0], 'lowerlegl': [0, 0, 0], 'upperlegr': [0, 0, 0], 'lowerlegr': [0, 0, 0],
        },
      },
      // 起手（Gary：武俠御劍）：左手劍指豎喺面前掐劍訣，右手法杖舉過頭召劍
      {
        t: 0.1,
        hipOffset: [0, 0.08, 0],
        bones: {
          hips: [-4, 0, 0], spine: [-4, 0, 0], chest: [-4, 0, 0], head: [-6, 0, 0],
          'upperarml': [-24.0, -92.8, -22.9], 'lowerarml': [27.1, -29.2, 85.5], 'handl': [0, 0, 0],
          'upperarmr': [6.6, 8.7, -74.2], 'lowerarmr': [-0.1, -1.4, -12.0], 'handr': [0, 0, 0],
          'upperlegl': [-22, 0, 8], 'lowerlegl': [42, 0, 0], 'upperlegr': [10, 0, -6], 'lowerlegr': [24, 0, 0],
        },
      },
      // 法杖喺頭頂畫圈，仰望天頂魔法陣
      {
        t: 0.22,
        hipOffset: [0, 0.12, 0],
        bones: {
          hips: [-6, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-14, 0, 0],
          'upperarml': [-24.0, -92.8, -22.9], 'lowerarml': [27.1, -29.2, 85.5], 'handl': [0, 0, 0],
          'upperarmr': [-15.8, -18.2, -81.9], 'lowerarmr': [-0.5, -2.5, -24.0], 'handr': [0, 0, 0],
          'upperlegl': [-22, 0, 8], 'lowerlegl': [42, 0, 0], 'upperlegr': [10, 0, -6], 'lowerlegr': [24, 0, 0],
        },
      },
      // 定格蓄勢：劍指推前、法杖斜放身側、身體下沉
      {
        t: 0.33,
        hipOffset: [0, 0.02, 0],
        bones: {
          hips: [4, 0, 0], spine: [2, 0, 0], chest: [-4, 0, 0], head: [-2, 0, 0],
          'upperarml': [-16.5, -94.6, -15.2], 'lowerarml': [13.0, -16.5, 76.3], 'handl': [0, 0, 0],
          'upperarmr': [-4.9, 17.7, 30.5], 'lowerarmr': [-0.8, 20.5, 4.4], 'handr': [0, 0, 0],
          'upperlegl': [-12, 0, 6], 'lowerlegl': [26, 0, 0], 'upperlegr': [14, 0, -6], 'lowerlegr': [22, 0, 0],
        },
      },
      // 預備：劍指舉高過頭（出手前吸一啖氣）
      {
        t: 0.385,
        hipOffset: [0, 0.04, -0.03],
        bones: {
          hips: [-4, 0, 0], spine: [-6, 0, 0], chest: [-8, 0, 0], head: [-6, 0, 0],
          'upperarml': [14.5, -24.3, 61.1], 'lowerarml': [-0.1, 0.8, 16.5], 'handl': [0, 0, 0],
          'upperarmr': [-4.9, 17.7, 30.5], 'lowerarmr': [-0.8, 20.5, 4.4], 'handr': [0, 0, 0],
          'upperlegl': [-12, 0, 6], 'lowerlegl': [26, 0, 0], 'upperlegr': [14, 0, -6], 'lowerlegr': [22, 0, 0],
        },
      },
      // 出手（1.40 s）：劍指由頭頂一劃指向 Boss（手臂伸盡），法杖向後拉開平衡，劍跟指尖劈落
      {
        t: 0.4118,
        hipOffset: [0, 0.0, 0.08],
        bones: {
          hips: [8, 0, 0], spine: [10, 0, 0], chest: [14, 0, 0], head: [6, 0, 0],
          'upperarml': [19.2, -88.1, 19.9], 'lowerarml': [-0.0, -0.4, -1.2], 'handl': [0, 0, 0],
          'upperarmr': [10.7, -41.8, 27.5], 'lowerarmr': [0.9, -8.0, 12.2], 'handr': [0, 0, 0],
          'upperlegl': [-28, 0, 6], 'lowerlegl': [40, 0, 0], 'upperlegr': [22, 0, -4], 'lowerlegr': [30, 0, 0],
        },
      },
      // 御劍：劍指一直指住 Boss，上身前傾（上身前傾約 30°，手臂相對胸口要抬高先會平指前方）
      {
        t: 0.49,
        hipOffset: [0, 0.0, 0.10],
        bones: {
          hips: [10, 0, 0], spine: [12, 0, 0], chest: [18, 0, 0], head: [4, 0, 0],
          'upperarml': [20.2, -87.2, 21.2], 'lowerarml': [-0.0, -0.4, -1.0], 'handl': [0, 0, 0],
          'upperarmr': [10.7, -41.8, 27.5], 'lowerarmr': [0.9, -8.0, 12.2], 'handr': [0, 0, 0],
          'upperlegl': [-28, 0, 6], 'lowerlegl': [40, 0, 0], 'upperlegr': [22, 0, -4], 'lowerlegr': [30, 0, 0],
        },
      },
      // 劍落：劍指跟住劍勢向下壓
      {
        t: 0.73,
        hipOffset: [0, -0.02, 0.12],
        bones: {
          hips: [12, 0, 0], spine: [14, 0, 0], chest: [20, 0, 0], head: [4, 0, 0],
          'upperarml': [7.2, -92.0, 7.0], 'lowerarml': [-0.0, -0.5, -4.0], 'handl': [0, 0, 0],
          'upperarmr': [10.7, -41.8, 27.5], 'lowerarmr': [0.9, -8.0, 12.2], 'handr': [0, 0, 0],
          'upperlegl': [-28, 0, 6], 'lowerlegl': [40, 0, 0], 'upperlegr': [22, 0, -4], 'lowerlegr': [30, 0, 0],
        },
      },
      // 命中（約 2.57 s）：劍指收返面前豎直（收劍訣），法杖杵地，身體被反衝少少
      {
        t: 0.775,
        hipOffset: [0, 0.06, -0.08],
        bones: {
          hips: [-4, 0, 0], spine: [-4, 0, 0], chest: [-6, 0, 0], head: [-4, 0, 0],
          'upperarml': [-24.0, -92.8, -22.9], 'lowerarml': [27.1, -29.2, 85.5], 'handl': [0, 0, 0],
          'upperarmr': [-11.4, 17.9, 64.6], 'lowerarmr': [-0.9, 14.7, 7.2], 'handr': [0, 0, 0],
          'upperlegl': [-12, 0, 6], 'lowerlegl': [26, 0, 0], 'upperlegr': [14, 0, -6], 'lowerlegr': [22, 0, 0],
        },
      },
      // 收劍訣定格停頓
      {
        t: 0.84,
        hipOffset: [0, 0.05, -0.06],
        bones: {
          hips: [-3, 0, 0], spine: [-3, 0, 0], chest: [-5, 0, 0], head: [-3, 0, 0],
          'upperarml': [-24.0, -92.8, -22.9], 'lowerarml': [27.1, -29.2, 85.5], 'handl': [0, 0, 0],
          'upperarmr': [-11.4, 17.9, 64.6], 'lowerarmr': [-0.9, 14.7, 7.2], 'handr': [0, 0, 0],
          'upperlegl': [-12, 0, 6], 'lowerlegl': [26, 0, 0], 'upperlegr': [14, 0, -6], 'lowerlegr': [22, 0, 0],
        },
      },
      // 放鬆
      {
        t: 0.93,
        hipOffset: [0, 0.02, -0.02],
        bones: {
          hips: [-1, 0, 0], spine: [-1, 0, 0], chest: [-2, 0, 0], head: [-1, 0, 0],
          'upperarml': [-18.4, -25.0, -72.2], 'lowerarml': [3.0, -34.1, 9.8], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-0.6, 19.5, 3.5], 'handr': [0, 0, 0],
          'upperlegl': [-4, 0, 2], 'lowerlegl': [10, 0, 0], 'upperlegr': [6, 0, -2], 'lowerlegr': [8, 0, 0],
        },
      },
      // 回到垂手（同待機銜接）
      {
        t: 1.0,
        hipOffset: [0, 0, 0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-0.6, -19.5, -3.5], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-0.6, 19.5, 3.5], 'handr': [0, 0, 0],
          'upperlegl': [0, 0, 0], 'lowerlegl': [0, 0, 0], 'upperlegr': [0, 0, 0], 'lowerlegr': [0, 0, 0],
        },
      },
    ],
  },
];
