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
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0] } },
      // 預備＋蓄力：身體向左盤轉，雙手緊密交叉於胸前成 X 字蓄風
      {
        t: 0.28,
        hipOffset: [0, -0.09, -0.03],
        bones: {
          hips: [6, 26, 0], spine: [8, 22, 0], chest: [10, 22, 0], head: [-8, -52, 0],
          'upperarm.l': [-74, -26, -36], 'lowerarm.l': [-58, 0, -18], 'hand.l': [-18, 0, -12],
          'upperarm.r': [-74, 26, 36], 'lowerarm.r': [-58, 0, 18], 'hand.r': [-18, 0, 12],
          'upperleg.l': [-22, 10, 6], 'lowerleg.l': [30, 0, 0], 'upperleg.r': [12, -10, -6], 'lowerleg.r': [22, 0, 0],
        },
      },
      // 出手幀（0.474 = 0.36 s）：雙臂由胸前橫向猛然大幅揮開，腰胸強力扭轉甩出旋風
      {
        t: 0.474,
        hipOffset: [0, -0.05, 0.06],
        bones: {
          hips: [8, -24, 0], spine: [10, -22, 0], chest: [12, -24, 0], head: [-10, 52, 0],
          'upperarm.l': [-84, 34, 58], 'lowerarm.l': [-10, 0, 12], 'hand.l': [-26, 0, 22],
          'upperarm.r': [-84, -34, -58], 'lowerarm.r': [-10, 0, -12], 'hand.r': [-26, 0, -22],
          'upperleg.l': [14, -8, 6], 'lowerleg.l': [18, 0, 0], 'upperleg.r': [-24, 12, -6], 'lowerleg.r': [26, 0, 0],
        },
      },
      // 跟隨收招：雙臂順勢拉至兩側後方再回正
      {
        t: 0.72,
        hipOffset: [0, -0.02, 0.02],
        bones: {
          hips: [4, -14, 0], spine: [4, -12, 0], chest: [4, -12, 0], head: [-4, 26, 0],
          'upperarm.l': [-66, 48, 72], 'lowerarm.l': [-18, 0, 8], 'hand.l': [-12, 0, 14],
          'upperarm.r': [-66, -48, -72], 'lowerarm.r': [-18, 0, -8], 'hand.r': [-12, 0, -14],
          'upperleg.l': [6, 0, 0], 'lowerleg.l': [10, 0, 0], 'upperleg.r': [-10, 0, 0], 'lowerleg.r': [12, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
  {
    kind: 'earth',
    fullName: CAST_CLIP_SPECS.earth.clipName,
    upperName: CAST_CLIP_SPECS.earth.upperClipName,
    duration: CAST_CLIP_SPECS.earth.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0] } },
      // 預備：微蹲，雙手垂低於膝前掌心朝上準備托起
      {
        t: 0.16,
        hipOffset: [0, -0.14, 0],
        bones: {
          hips: [10, 0, 0], spine: [12, 0, 0], chest: [12, 0, 0], head: [-12, 0, 0],
          'upperarm.l': [-34, -14, 14], 'lowerarm.l': [-36, 0, 0], 'hand.l': [24, 0, 0],
          'upperarm.r': [-34, 14, -14], 'lowerarm.r': [-36, 0, 0], 'hand.r': [24, 0, 0],
          'upperleg.l': [-28, 0, 6], 'lowerleg.l': [42, 0, 0], 'upperleg.r': [-28, 0, -6], 'lowerleg.r': [42, 0, 0],
        },
      },
      // 蓄力上托：雙手由下向上猛托至頭頂，挺胸仰首牽引高空隕石
      {
        t: 0.52,
        hipOffset: [0, 0.04, -0.04],
        bones: {
          hips: [-6, 0, 0], spine: [-10, 0, 0], chest: [-14, 0, 0], head: [-20, 0, 0],
          'upperarm.l': [-158, -10, 22], 'lowerarm.l': [-18, 0, 0], 'hand.l': [-36, 0, 0],
          'upperarm.r': [-158, 10, -22], 'lowerarm.r': [-18, 0, 0], 'hand.r': [-36, 0, 0],
          'upperleg.l': [-6, 0, 6], 'lowerleg.l': [8, 0, 0], 'upperleg.r': [-6, 0, -6], 'lowerleg.r': [8, 0, 0],
        },
      },
      // 出手幀（0.667 = 1.00 s）：雙手猛力向下壓落＋配合深下蹲定勢砸落隕石
      {
        t: 0.667,
        hipOffset: [0, -0.36, 0.08],
        bones: {
          hips: [18, 0, 0], spine: [22, 0, 0], chest: [24, 0, 0], head: [-28, 0, 0],
          'upperarm.l': [-52, -16, -8], 'lowerarm.l': [-16, 0, 0], 'hand.l': [-54, 0, 0],
          'upperarm.r': [-52, 16, 8], 'lowerarm.r': [-16, 0, 0], 'hand.r': [-54, 0, 0],
          'upperleg.l': [-58, 0, 8], 'lowerleg.l': [86, 0, 0], 'upperleg.r': [-58, 0, -8], 'lowerleg.r': [86, 0, 0],
        },
      },
      // 收招：承受重壓餘震後徐徐起身
      {
        t: 0.84,
        hipOffset: [0, -0.22, 0.04],
        bones: {
          hips: [10, 0, 0], spine: [12, 0, 0], chest: [12, 0, 0], head: [-14, 0, 0],
          'upperarm.l': [-42, -10, 4], 'lowerarm.l': [-22, 0, 0], 'hand.l': [-30, 0, 0],
          'upperarm.r': [-42, 10, -4], 'lowerarm.r': [-22, 0, 0], 'hand.r': [-30, 0, 0],
          'upperleg.l': [-34, 0, 6], 'lowerleg.l': [50, 0, 0], 'upperleg.r': [-34, 0, -6], 'lowerleg.r': [50, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
  {
    kind: 'ultimate',
    fullName: CAST_CLIP_SPECS.ultimate.clipName,
    upperName: CAST_CLIP_SPECS.ultimate.upperClipName,
    duration: CAST_CLIP_SPECS.ultimate.durationSec,
    frames: [
      { t: 0.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0] } },
      // 預備：浮空收腿聚能，雙手收胸
      {
        t: 0.16,
        hipOffset: [0, 0.08, 0],
        bones: {
          hips: [-6, 0, 0], spine: [-4, 0, 0], chest: [-4, 0, 0], head: [-8, 0, 0],
          'upperarm.l': [-54, -18, 12], 'lowerarm.l': [-78, 0, 0], 'hand.l': [-18, 0, 0],
          'upperarm.r': [-54, 18, -12], 'lowerarm.r': [-78, 0, 0], 'hand.r': [-18, 0, 0],
          'upperleg.l': [-22, 0, 8], 'lowerleg.l': [42, 0, 0], 'upperleg.r': [10, 0, -6], 'lowerleg.r': [24, 0, 0],
        },
      },
      // 蓄力張臂仰天：配合 setUltFloat 浮空，雙臂大幅張開、挺胸仰望星劍天穹
      {
        t: 0.46,
        hipOffset: [0, 0.12, 0],
        bones: {
          hips: [-10, 0, 0], spine: [-14, 0, 0], chest: [-18, 0, 0], head: [-32, 0, 0],
          'upperarm.l': [-82, 42, 76], 'lowerarm.l': [-14, 0, 10], 'hand.l': [-20, 0, 16],
          'upperarm.r': [-82, -42, -76], 'lowerarm.r': [-14, 0, -10], 'hand.r': [-20, 0, -16],
          'upperleg.l': [-18, 0, 10], 'lowerleg.l': [36, 0, 0], 'upperleg.r': [16, 0, -8], 'lowerleg.r': [28, 0, 0],
        },
      },
      // 出手前合攏：雙臂高舉過頂合掌聚力
      {
        t: 0.60,
        hipOffset: [0, 0.14, 0],
        bones: {
          hips: [-6, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-18, 0, 0],
          'upperarm.l': [-154, -22, -16], 'lowerarm.l': [-20, 0, 0], 'hand.l': [-14, 0, -14],
          'upperarm.r': [-154, 22, 16], 'lowerarm.r': [-20, 0, 0], 'hand.r': [-14, 0, 14],
          'upperleg.l': [-14, 0, 6], 'lowerleg.l': [32, 0, 0], 'upperleg.r': [12, 0, -6], 'lowerleg.r': [24, 0, 0],
        },
      },
      // 出手幀（0.683 = 1.40 s）：雙掌緊合猛力向下斬壓，貫地引爆光柱
      {
        t: 0.683,
        hipOffset: [0, 0.04, 0.06],
        bones: {
          hips: [12, 0, 0], spine: [16, 0, 0], chest: [18, 0, 0], head: [14, 0, 0],
          'upperarm.l': [-58, -26, -24], 'lowerarm.l': [-22, 0, 0], 'hand.l': [-38, 0, -16],
          'upperarm.r': [-58, 26, 24], 'lowerarm.r': [-22, 0, 0], 'hand.r': [-38, 0, 16],
          'upperleg.l': [-12, 0, 4], 'lowerleg.l': [24, 0, 0], 'upperleg.r': [18, 0, -4], 'lowerleg.r': [22, 0, 0],
        },
      },
      // 收招定格：保持威嚴合掌下壓後隨落地放鬆
      {
        t: 0.86,
        hipOffset: [0, 0.02, 0.02],
        bones: {
          hips: [6, 0, 0], spine: [8, 0, 0], chest: [8, 0, 0], head: [6, 0, 0],
          'upperarm.l': [-48, -18, -14], 'lowerarm.l': [-20, 0, 0], 'hand.l': [-24, 0, -10],
          'upperarm.r': [-48, 18, 14], 'lowerarm.r': [-20, 0, 0], 'hand.r': [-24, 0, 10],
          'upperleg.l': [-6, 0, 0], 'lowerleg.l': [12, 0, 0], 'upperleg.r': [8, 0, 0], 'lowerleg.r': [10, 0, 0],
        },
      },
      { t: 1.0, hipOffset: [0, 0, 0], bones: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], 'upperarm.l': [0, 0, 0], 'lowerarm.l': [0, 0, 0], 'hand.l': [0, 0, 0], 'upperarm.r': [0, 0, 0], 'lowerarm.r': [0, 0, 0], 'hand.r': [0, 0, 0], 'upperleg.l': [0, 0, 0], 'lowerleg.l': [0, 0, 0], 'upperleg.r': [0, 0, 0], 'lowerleg.r': [0, 0, 0] } },
    ],
  },
];
