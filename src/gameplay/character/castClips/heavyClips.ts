import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 風、土、大招三招專屬施法動作（各自含預備 → 蓄力 → 出手 → 收招四段）：
 * - wind（風刃／旋風）：雙手於胸前交叉蓄力 → 橫向大幅揮開並伴隨身體扭轉（0.36 s 出手）
 * - earth（隕石）：雙手由下向上高托天際 → 猛力向下壓＋重下蹲（1.00 s 出手）
 * - ultimate（大招光柱）：浮空懸腿、雙臂張開仰天 → 最後合掌向下壓（1.40 s 出手，配合 setUltFloat）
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
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0] } },
      // 預備：浮空收腿聚能，雙手收胸
      {
        t: 0.16,
        hipOffset: [0, 0.08, 0],
        bones: {
          hips: [-6, 0, 0], spine: [-4, 0, 0], chest: [-4, 0, 0], head: [-8, 0, 0],
          'upperarml': [-54, -18, 12], 'lowerarml': [-78, 0, 0], 'handl': [-18, 0, 0],
          'upperarmr': [-54, 18, -12], 'lowerarmr': [-78, 0, 0], 'handr': [-18, 0, 0],
          'upperlegl': [-22, 0, 8], 'lowerlegl': [42, 0, 0], 'upperlegr': [10, 0, -6], 'lowerlegr': [24, 0, 0],
        },
      },
      // 蓄力張臂仰天：配合 setUltFloat 浮空，雙臂大幅張開、挺胸仰望星劍天穹
      {
        t: 0.46,
        hipOffset: [0, 0.12, 0],
        bones: {
          hips: [-10, 0, 0], spine: [-14, 0, 0], chest: [-18, 0, 0], head: [-32, 0, 0],
          'upperarml': [-82, 42, 76], 'lowerarml': [-14, 0, 10], 'handl': [-20, 0, 16],
          'upperarmr': [-82, -42, -76], 'lowerarmr': [-14, 0, -10], 'handr': [-20, 0, -16],
          'upperlegl': [-18, 0, 10], 'lowerlegl': [36, 0, 0], 'upperlegr': [16, 0, -8], 'lowerlegr': [28, 0, 0],
        },
      },
      // 出手前合攏：雙臂高舉過頂合掌聚力
      {
        t: 0.60,
        hipOffset: [0, 0.14, 0],
        bones: {
          hips: [-6, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-18, 0, 0],
          'upperarml': [-154, -22, -16], 'lowerarml': [-20, 0, 0], 'handl': [-14, 0, -14],
          'upperarmr': [-154, 22, 16], 'lowerarmr': [-20, 0, 0], 'handr': [-14, 0, 14],
          'upperlegl': [-14, 0, 6], 'lowerlegl': [32, 0, 0], 'upperlegr': [12, 0, -6], 'lowerlegr': [24, 0, 0],
        },
      },
      // 出手幀（0.683 = 1.40 s）：雙掌緊合猛力向下斬壓，貫地引爆光柱
      {
        t: 0.683,
        hipOffset: [0, 0.04, 0.06],
        bones: {
          hips: [12, 0, 0], spine: [16, 0, 0], chest: [18, 0, 0], head: [14, 0, 0],
          'upperarml': [-58, -26, -24], 'lowerarml': [-22, 0, 0], 'handl': [-38, 0, -16],
          'upperarmr': [-58, 26, 24], 'lowerarmr': [-22, 0, 0], 'handr': [-38, 0, 16],
          'upperlegl': [-12, 0, 4], 'lowerlegl': [24, 0, 0], 'upperlegr': [18, 0, -4], 'lowerlegr': [22, 0, 0],
        },
      },
      // 收招定格：保持威嚴合掌下壓後隨落地放鬆
      {
        t: 0.86,
        hipOffset: [0, 0.02, 0.02],
        bones: {
          hips: [6, 0, 0], spine: [8, 0, 0], chest: [8, 0, 0], head: [6, 0, 0],
          'upperarml': [-48, -18, -14], 'lowerarml': [-20, 0, 0], 'handl': [-24, 0, -10],
          'upperarmr': [-48, 18, 14], 'lowerarmr': [-20, 0, 0], 'handr': [-24, 0, 10],
          'upperlegl': [-6, 0, 0], 'lowerlegl': [12, 0, 0], 'upperlegr': [8, 0, 0], 'lowerlegr': [10, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarml': [0, 0, 0], 'lowerarml': [0, 0, 0], 'handl': [0, 0, 0], 'upperarmr': [0, 0, 0], 'lowerarmr': [0, 0, 0], 'handr': [0, 0, 0], 'upperlegl': [0, 0, 0], 'lowerlegl': [0, 0, 0], 'upperlegr': [0, 0, 0], 'lowerlegr': [0, 0, 0] } },
    ],
  },
];
