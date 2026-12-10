import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 風、土、大招三招專屬施法動作（各自含預備 → 蓄力 → 出手 → 收招四段）：
 * - wind（風刃／旋風）：雙手於胸前交叉蓄力 → 橫向大幅揮開並伴隨身體扭轉（0.36 s 出手）
 * - earth（隕石）：雙手由下向上高托天際 → 猛力向下壓＋重下蹲（1.00 s 出手）
 * - ultimate（大招火神劍，Gary 12-10 武俠御劍、中國功夫）：馬步推掌 → 弓步掄杖 → 金雞獨立 → 凌空舉杖 → 出手（比例 0.4118）
 *   向下劈杖施法 → 御劍下壓 → 命中（約 0.59）收杖指向後、立掌收勢。大招運鏡用 2.8 s 前搖，片段半速播成 6.8 s。
 *   frames 由 tools/ult_pose_gen.py 生成：手、腳、法杖按「指向」計（最短弧），自動抵銷軀幹旋轉、補償 HeroProportions
 *   非均勻骨骼縮放，並計盆骨高度令落地隻腳貼地。基準係 T 字，淨係調 X 角只會令手臂原地扭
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
      // 起始：垂手企定
      {
        t: 0.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
      // 落馬步途中（過渡格：盆骨同腳角度一齊計，避免線性插值令腳插落地）
      {
        t: 0.03,
        hipOffset: [0.0, -0.088, 0.0],
        bones: {
          hips: [2, 0, 0], spine: [0, 0, 0], chest: [-2, 0, 0], head: [0, 0, 0],
          'upperarml': [11.5, 16.4, -69.8], 'lowerarml': [-12.6, -74.8, -16.4], 'handl': [0, 0, 0],
          'upperarmr': [11.5, -16.4, 69.8], 'lowerarmr': [-12.6, 74.8, 16.4], 'handr': [0, 0, 0],
          'upperlegl': [-23.3, -3.2, 18.4], 'lowerlegl': [33.9, -3.1, -23.0], 'footl': [-26.7, -9.0, -9.5],
          'upperlegr': [-23.3, 3.2, -18.4], 'lowerlegr': [33.9, 3.1, 23.0], 'footr': [-26.7, 9.0, 9.5],
        },
      },
      // 一式・起勢：落馬步，雙拳收腰，法杖直豎身側
      {
        t: 0.06,
        hipOffset: [0.0, -0.349, 0.0],
        bones: {
          hips: [4, 0, 0], spine: [0, 0, 0], chest: [-4, 0, 0], head: [0, 0, 0],
          'upperarml': [20.0, 39.4, -52.5], 'lowerarml': [-28.5, -91.1, -27.9], 'handl': [0, 0, 0],
          'upperarmr': [20.0, -39.4, 52.5], 'lowerarmr': [-28.5, 91.1, 27.9], 'handr': [34.5, -41.0, -111.6],
          'upperlegl': [-43.9, -16.8, 43.0], 'lowerlegl': [45.8, -11.0, -40.2], 'footl': [-2.9, -16.3, -16.9],
          'upperlegr': [-43.9, 16.8, -43.0], 'lowerlegr': [45.8, 11.0, 40.2], 'footr': [-2.9, 16.3, 16.9],
        },
      },
      // 二式・推掌：馬步不動，左掌全力推出，法杖收腰斜指後上
      {
        t: 0.12,
        hipOffset: [0.0, -0.349, 0.0],
        bones: {
          hips: [4, 12, 0], spine: [2, 6, 0], chest: [2, 8, 0], head: [0, -14, 0],
          'upperarml': [14.8, -106.5, 11.0], 'lowerarml': [0.4, -7.0, 7.0], 'handl': [0, 0, 0],
          'upperarmr': [26.9, -38.8, 68.4], 'lowerarmr': [1.1, 103.7, -0.9], 'handr': [0.9, -18.1, -98.4],
          'upperlegl': [-51.3, -15.4, 33.3], 'lowerlegl': [51.8, -9.4, -27.7], 'footl': [-1.9, -22.4, -23.3],
          'upperlegr': [-35.4, 15.0, -49.4], 'lowerlegr': [38.2, 9.3, 49.5], 'footr': [-3.5, 10.1, 10.5],
        },
      },
      // 推掌轉弓步途中（過渡格）
      {
        t: 0.155,
        hipOffset: [0.0, -0.2, 0.0],
        bones: {
          hips: [6.0, -3.0, 0.0], spine: [4.0, -2.0, 0.0], chest: [4.0, -1.0, 0.0], head: [0.0, -1.0, 0.0],
          'upperarml': [2.5, -75.9, 3.3], 'lowerarml': [0.4, -0.6, 68.5], 'handl': [0, 0, 0],
          'upperarmr': [-8.6, 30.2, 31.3], 'lowerarmr': [16.4, 70.1, -23.2], 'handr': [37.3, 28.9, 24.2],
          'upperlegl': [-53.3, -19.9, 40.5], 'lowerlegl': [50.9, -11.7, -35.1], 'footl': [3.1, -12.2, -12.6],
          'upperlegr': [2.2, -1.9, -34.6], 'lowerlegr': [24.5, 1.3, 33.5], 'footr': [-38.1, 14.6, 15.8],
        },
      },
      // 三式・弓步掄杖：左腳弓步向前，法杖由右向左橫掃，左掌回護胸前
      {
        t: 0.19,
        hipOffset: [0.0, -0.397, 0.0],
        bones: {
          hips: [8, -18, 0], spine: [6, -10, 0], chest: [6, -10, 0], head: [0, 12, 0],
          'upperarml': [-3.1, -45.1, -7.4], 'lowerarml': [-6.3, 6.0, 92.5], 'handl': [0, 0, 0],
          'upperarmr': [28.5, 85.4, -30.7], 'lowerarmr': [3.6, 29.0, -13.7], 'handr': [15.2, 30.5, 53.9],
          'upperlegl': [-54.5, -26.1, 50.7], 'lowerlegl': [49.2, -13.6, -42.8], 'footl': [10.7, -0.1, -0.1],
          'upperlegr': [42.0, -16.9, -39.7], 'lowerlegr': [-11.3, -0.6, 2.2], 'footr': [-41.0, 11.8, 12.7],
        },
      },
      // 弓步轉金雞獨立途中（過渡格）
      {
        t: 0.22,
        hipOffset: [0.0, -0.114, 0.0],
        bones: {
          hips: [3.0, -9.0, 0.0], spine: [1.0, -5.0, 0.0], chest: [1.0, -5.0, 0.0], head: [-3.0, 6.0, 0.0],
          'upperarml': [-10.9, -58.4, -19.4], 'lowerarml': [12.5, -12.6, 89.9], 'handl': [0, 0, 0],
          'upperarmr': [21.8, 53.2, -41.9], 'lowerarmr': [3.8, 16.7, -25.6], 'handr': [4.8, 19.2, 52.8],
          'upperlegl': [-68.9, -40.5, 57.9], 'lowerlegl': [63.4, -18.4, -36.5], 'footl': [0, 0, 0],
          'upperlegr': [25.5, -3.6, -14.0], 'lowerlegr': [-3.1, -0.4, 2.1], 'footr': [-35.7, 7.7, 8.3],
        },
      },
      // 四式・金雞獨立：右腳企直、左膝提到腰，法杖斜舉過頭，左掌立喺胸前
      {
        t: 0.25,
        hipOffset: [-0.03, -0.007, 0.0],
        bones: {
          hips: [-2, 0, 0], spine: [-4, 0, 0], chest: [-4, 0, 0], head: [-6, 0, 0],
          'upperarml': [-23.2, -63.1, -36.9], 'lowerarml': [28.1, -37.8, 72.3], 'handl': [0, 0, 0],
          'upperarmr': [14.7, 27.7, -55.4], 'lowerarmr': [0.6, 2.3, -28.6], 'handr': [-7.3, 12.6, 74.1],
          'upperlegl': [-83.3, -73.2, 80.2], 'lowerlegl': [75.0, -13.7, -20.1], 'footl': [0, 0, 0],
          'upperlegr': [2.9, -0.1, -1.7], 'lowerlegr': [4.2, -0.5, 3.4], 'footr': [-26.6, 0.5, 0.6],
        },
      },
      // 舉高法杖（凌空）：躍上半空，右臂伸盡將法杖舉向天頂魔法陣，左臂側展平衡，抬頭
      {
        t: 0.36,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [-6, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-22, 0, 0],
          'upperarml': [1.3, -11.9, 12.5], 'lowerarml': [1.6, -11.0, 16.0], 'handl': [0, 0, 0],
          'upperarmr': [19.8, 26.6, -72.7], 'lowerarmr': [0.4, 5.2, -8.8], 'handr': [-2.3, 17.5, 67.7],
          'upperlegl': [-69.4, -13.1, 19.3], 'lowerlegl': [78.5, -14.5, -19.3], 'footl': [0, 0, 0],
          'upperlegr': [38.4, -1.7, -4.5], 'lowerlegr': [28.8, 0.2, 1.9], 'footr': [0, 0, 0],
        },
      },
      // 向下施法（1.40 s 出手）：法杖由頭頂猛劈落，杖頭指住 Boss 下方，左臂向後展開，身體前撲
      {
        t: 0.4118,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [10, 0, 0], spine: [10, 0, 0], chest: [12, 0, 0], head: [6, 0, 0],
          'upperarml': [11.2, 52.9, -22.2], 'lowerarml': [-2.3, 15.1, 17.2], 'handl': [0, 0, 0],
          'upperarmr': [16.1, 74.8, -21.0], 'lowerarmr': [-1.2, 15.6, 8.4], 'handr': [-4.8, 16.1, 72.9],
          'upperlegl': [-66.9, -11.1, 17.3], 'lowerlegl': [61.6, -6.1, -13.0], 'footl': [0, 0, 0],
          'upperlegr': [45.0, -2.2, -4.9], 'lowerlegr': [-5.3, -0.2, 1.0], 'footr': [0, 0, 0],
        },
      },
      // 御劍：法杖一直指住 Boss，身體前撲撐住
      {
        t: 0.49,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [12, 0, 0], spine: [12, 0, 0], chest: [14, 0, 0], head: [4, 0, 0],
          'upperarml': [11.9, 51.3, -24.5], 'lowerarml': [-1.7, 14.8, 13.0], 'handl': [0, 0, 0],
          'upperarmr': [21.3, 67.7, -31.3], 'lowerarmr': [-1.0, 16.7, 6.5], 'handr': [-4.1, 17.9, 74.0],
          'upperlegl': [-68.8, -12.6, 18.8], 'lowerlegl': [61.5, -6.2, -13.3], 'footl': [0, 0, 0],
          'upperlegr': [43.0, -2.0, -4.8], 'lowerlegr': [-5.3, -0.2, 1.0], 'footr': [0, 0, 0],
        },
      },
      // 劍落：法杖跟住劍勢再壓低
      {
        t: 0.55,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [14, 0, 0], spine: [12, 0, 0], chest: [16, 0, 0], head: [4, 0, 0],
          'upperarml': [13.0, 48.9, -28.1], 'lowerarml': [-1.6, 15.7, 11.7], 'handl': [0, 0, 0],
          'upperarmr': [17.4, 75.6, -22.3], 'lowerarmr': [-2.3, 16.8, 15.4], 'handr': [-5.6, 15.1, 73.5],
          'upperlegl': [-70.7, -14.3, 20.6], 'lowerlegl': [61.5, -6.4, -13.7], 'footl': [0, 0, 0],
          'upperlegr': [41.0, -1.9, -4.6], 'lowerlegr': [-5.3, -0.2, 1.0], 'footr': [0, 0, 0],
        },
      },
      // 收杖（命中約 4.05 s）：法杖一抽收到身後、杖頭指向後下，左掌立喺胸前收勢，身體挺直
      {
        t: 0.6,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [-4, 0, 0], spine: [-4, 0, 0], chest: [-6, 0, 0], head: [-2, 0, 0],
          'upperarml': [-24.3, -58.8, -41.9], 'lowerarml': [29.7, -43.6, 67.2], 'handl': [0, 0, 0],
          'upperarmr': [9.2, -66.6, 14.0], 'lowerarmr': [-0.7, -6.1, -12.7], 'handr': [-14.5, -0.9, 66.7],
          'upperlegl': [-56.8, -5.3, 10.3], 'lowerlegl': [73.0, -7.7, -11.9], 'footl': [0, 0, 0],
          'upperlegr': [3.1, -0.2, -2.9], 'lowerlegr': [5.3, -0.3, 2.1], 'footr': [0, 0, 0],
        },
      },
      // 收勢定格
      {
        t: 0.68,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [-3, 0, 0], spine: [-3, 0, 0], chest: [-5, 0, 0], head: [-2, 0, 0],
          'upperarml': [-23.5, -62.1, -38.2], 'lowerarml': [28.6, -39.2, 71.1], 'handl': [0, 0, 0],
          'upperarmr': [10.9, -65.3, 16.9], 'lowerarmr': [-0.7, -6.7, -12.2], 'handr': [-14.6, -1.0, 67.3],
          'upperlegl': [-57.7, -5.6, 10.6], 'lowerlegl': [73.0, -7.8, -12.0], 'footl': [0, 0, 0],
          'upperlegr': [2.1, -0.2, -2.9], 'lowerlegr': [5.3, -0.3, 2.1], 'footr': [0, 0, 0],
        },
      },
      // 放鬆
      {
        t: 0.76,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [-1, 0, 0], spine: [-1, 0, 0], chest: [-2, 0, 0], head: [0, 0, 0],
          'upperarml': [-6.2, -7.8, -77.4], 'lowerarml': [-1.0, -46.4, -2.4], 'handl': [0, 0, 0],
          'upperarmr': [-0.6, 0.7, 77.3], 'lowerarmr': [-2.9, 38.2, 8.4], 'handr': [0, 0, 0],
          'upperlegl': [-59.7, -6.2, 11.2], 'lowerlegl': [73.0, -8.0, -12.4], 'footl': [0, 0, 0],
          'upperlegr': [0.1, -0.1, -2.9], 'lowerlegr': [5.3, -0.3, 2.2], 'footr': [0, 0, 0],
        },
      },
      // 回到垂手（同待機銜接）
      {
        t: 0.84,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
      // 垂手
      {
        t: 1.0,
        hipOffset: [0.0, 0.0, 0.0],
        bones: {
          hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
          'upperarml': [-3.7, -4.6, -76.9], 'lowerarml': [-2.1, -38.8, -6.1], 'handl': [0, 0, 0],
          'upperarmr': [-3.7, 4.6, 76.9], 'lowerarmr': [-2.1, 38.8, 6.1], 'handr': [0, 0, 0],
          'upperlegl': [0.3, 0.0, 1.1], 'lowerlegl': [11.9, 0.2, -2.1], 'footl': [-32.7, -0.4, -0.5],
          'upperlegr': [0.3, -0.0, -1.1], 'lowerlegr': [11.9, -0.2, 2.1], 'footr': [-32.7, 0.4, 0.5],
        },
      },
    ],
  },
];
