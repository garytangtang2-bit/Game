import { CAST_CLIP_SPECS } from '../AnimConfig';
import type { CastClipDefinition } from './CastClipBuilder';

/**
 * 火、冰、雷三招元素專屬施法動作（GA2 中國功夫版，frames 由 tools/cast_pose_gen.py 生成，盆骨自動計令腳貼地）：
 * - fire：退半步法杖舉頂聚火 → 弓步收杖蓄勢 → 出手法杖如槍直刺正前（大弓步前撲）
 * - ice：金雞獨立、左手刀舉頂 → 出手落馬步，手刀由頭頂直劈前下
 * - lightning：提膝、左手劍指直指天引雷 → 出手重踏弓步，左手由天一劈指向前下
 */
export const ELEMENT_CAST_DEFS: readonly CastClipDefinition[] = [
  {
    kind: 'fire',
    fullName: CAST_CLIP_SPECS.fire.clipName,
    upperName: CAST_CLIP_SPECS.fire.upperClipName,
    duration: CAST_CLIP_SPECS.fire.durationSec,
    frames: [
      // 起始垂手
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
      // 火・起手：退半步，法杖舉過頭畫圈聚火，左掌立胸前
      {
        t: 0.16,
        hipOffset: [0.0, -0.154, 0.0],
        bones: {
          hips: [-4, -8, 0], spine: [-4, -4, 0], chest: [-6, -4, 0], head: [-10, 6, 0],
          'upperarml': [-17.6, -47.7, -38.6], 'lowerarml': [27.3, -35.6, 74.2], 'handl': [0, 0, 0],
          'upperarmr': [17.6, 23.7, -73.0], 'lowerarmr': [-1.1, -6.3, -19.5], 'handr': [-2.4, 16.2, 65.3],
          'upperlegl': [-36.6, -5.3, 17.6], 'lowerlegl': [45.1, -4.8, -18.7], 'footl': [-7.8, -3.3, -3.4],
          'upperlegr': [38.3, -7.4, -19.4], 'lowerlegr': [-10.5, -0.9, 3.4], 'footr': [-32.3, 8.1, 8.7],
        },
      },
      // 火・蓄勢：法杖收到右腰杖頭向前，沉身弓步，左掌前伸瞄準
      {
        t: 0.36,
        hipOffset: [0.0, -0.398, 0.0],
        bones: {
          hips: [6, -20, 0], spine: [4, -10, 0], chest: [2, -10, 0], head: [0, 18, 0],
          'upperarml': [6.0, -47.7, 13.5], 'lowerarml': [0.1, -1.3, 12.0], 'handl': [0, 0, 0],
          'upperarmr': [0.2, -0.6, 41.4], 'lowerarmr': [-18.2, 96.2, 16.3], 'handr': [-5.3, 13.9, 69.5],
          'upperlegl': [-51.7, -24.2, 50.2], 'lowerlegl': [48.4, -13.5, -44.1], 'footl': [10.7, 0.6, 0.6],
          'upperlegr': [42.1, -18.3, -42.4], 'lowerlegr': [-11.2, -0.6, 2.1], 'footr': [-41.0, 13.2, 14.3],
        },
      },
      // 火・出手：法杖如槍直刺正前，右臂伸盡，左掌拉返腰，大弓步前撲
      {
        t: 0.513,
        hipOffset: [0.0, -0.396, 0.0],
        bones: {
          hips: [12, 10, 0], spine: [8, 6, 0], chest: [8, 6, 0], head: [0, -10, 0],
          'upperarml': [-0.2, -0.3, -63.4], 'lowerarml': [-9.7, -101.1, -8.0], 'handl': [0, 0, 0],
          'upperarmr': [13.4, 52.8, -26.7], 'lowerarmr': [0.2, 9.3, -2.7], 'handr': [-4.8, 12.1, 63.1],
          'upperlegl': [-73.0, -6.4, 8.8], 'lowerlegl': [59.7, -1.3, -2.9], 'footl': [11.6, -13.7, -14.1],
          'upperlegr': [49.8, -3.1, -6.4], 'lowerlegr': [-12.3, -0.7, 2.4], 'footr': [-41.1, -3.2, -3.4],
        },
      },
      // 火・收勢：杖頭停喺前方
      {
        t: 0.72,
        hipOffset: [0.0, -0.154, 0.0],
        bones: {
          hips: [8, 6, 0], spine: [6, 4, 0], chest: [6, 4, 0], head: [0, -6, 0],
          'upperarml': [6.5, 10.4, -64.0], 'lowerarml': [-13.7, -99.8, -11.6], 'handl': [0, 0, 0],
          'upperarmr': [8.9, 66.4, -13.6], 'lowerarmr': [-0.4, 9.9, 4.8], 'handr': [-3.2, 14.3, 63.3],
          'upperlegl': [-51.3, -3.1, 6.8], 'lowerlegl': [47.4, -1.2, -4.4], 'footl': [-7.5, -9.9, -10.3],
          'upperlegr': [30.0, -2.4, -8.0], 'lowerlegr': [-11.4, -1.0, 3.8], 'footr': [-32.3, -0.6, -0.6],
        },
      },
      // 垂手（同待機銜接）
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
  {
    kind: 'ice',
    fullName: CAST_CLIP_SPECS.ice.clipName,
    upperName: CAST_CLIP_SPECS.ice.upperClipName,
    duration: CAST_CLIP_SPECS.ice.durationSec,
    frames: [
      // 起始垂手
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
      // 冰・起手：左手刀舉過頭，提左膝（金雞獨立），法杖垂後
      {
        t: 0.2,
        hipOffset: [0.0, -0.007, 0.0],
        bones: {
          hips: [-4, 8, 0], spine: [-6, 4, 0], chest: [-8, 4, 0], head: [-12, -6, 0],
          'upperarml': [23.5, -43.8, 54.7], 'lowerarml': [2.3, -11.7, 22.3], 'handl': [0, 0, 0],
          'upperarmr': [21.4, -55.1, 39.9], 'lowerarmr': [-0.4, 2.7, 14.8], 'handr': [-23.9, -7.1, -70.4],
          'upperlegl': [-86.6, 18.3, -19.5], 'lowerlegl': [75.8, 3.3, 4.7], 'footl': [0, 0, 0],
          'upperlegr': [5.1, -0.1, -1.9], 'lowerlegr': [3.6, -0.8, 5.5], 'footr': [-26.6, -3.9, -4.2],
        },
      },
      // 冰・出手：落馬步，左手刀由頭頂直劈向前下，身體前壓
      {
        t: 0.463,
        hipOffset: [0.0, -0.251, 0.0],
        bones: {
          hips: [14, -6, 0], spine: [10, -4, 0], chest: [10, -4, 0], head: [6, 4, 0],
          'upperarml': [14.7, -66.1, 22.4], 'lowerarml': [-6.7, -21.7, -33.8], 'handl': [0, 0, 0],
          'upperarmr': [7.0, -16.7, 45.5], 'lowerarmr': [-1.4, 6.6, 24.5], 'handr': [-48.9, -7.8, -47.0],
          'upperlegl': [-39.9, -14.0, 40.6], 'lowerlegl': [32.2, -5.1, -42.2], 'footl': [-10.9, -8.5, -8.9],
          'upperlegr': [-47.0, 14.3, -34.3], 'lowerlegr': [39.3, 6.4, 33.0], 'footr': [-10.4, 15.2, 15.9],
        },
      },
      // 冰・收勢：手刀停喺前下
      {
        t: 0.7,
        hipOffset: [0.0, -0.252, 0.0],
        bones: {
          hips: [10, -4, 0], spine: [8, -2, 0], chest: [8, -2, 0], head: [4, 2, 0],
          'upperarml': [6.7, -78.2, 8.3], 'lowerarml': [-4.3, -13.7, -34.8], 'handl': [0, 0, 0],
          'upperarmr': [9.1, -20.2, 48.2], 'lowerarmr': [-0.1, 0.3, 21.4], 'handr': [-44.6, -7.7, -47.5],
          'upperlegl': [-38.0, -12.2, 37.7], 'lowerlegl': [34.2, -5.6, -40.0], 'footl': [-10.8, -10.2, -10.7],
          'upperlegr': [-42.6, 12.3, -33.4], 'lowerlegr': [38.7, 6.4, 33.9], 'footr': [-10.4, 14.6, 15.3],
        },
      },
      // 垂手（同待機銜接）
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
  {
    kind: 'lightning',
    fullName: CAST_CLIP_SPECS.lightning.clipName,
    upperName: CAST_CLIP_SPECS.lightning.upperClipName,
    duration: CAST_CLIP_SPECS.lightning.durationSec,
    frames: [
      // 起始垂手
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
      // 雷・起手：左手劍指直指天、法杖斜舉，提膝仰望引雷
      {
        t: 0.25,
        hipOffset: [0.0, -0.006, 0.0],
        bones: {
          hips: [-6, 0, 0], spine: [-8, 0, 0], chest: [-10, 0, 0], head: [-24, 0, 0],
          'upperarml': [18.8, -28.0, 67.4], 'lowerarml': [1.6, -11.5, 16.0], 'handl': [0, 0, 0],
          'upperarmr': [-0.7, -1.8, -43.7], 'lowerarmr': [7.9, 22.5, -38.2], 'handr': [-6.8, 10.5, 66.5],
          'upperlegl': [-81.6, -45.5, 52.3], 'lowerlegl': [75.1, -12.8, -18.7], 'footl': [0, 0, 0],
          'upperlegr': [6.9, -0.2, -1.7], 'lowerlegr': [4.2, -0.5, 3.3], 'footr': [-26.6, 0.6, 0.6],
        },
      },
      // 雷・蓄勢：手仍指天，身向後弓
      {
        t: 0.42,
        hipOffset: [0.0, -0.005, 0.0],
        bones: {
          hips: [-10, 0, 0], spine: [-10, 0, 0], chest: [-12, 0, 0], head: [-20, 0, 0],
          'upperarml': [17.9, -24.2, 72.7], 'lowerarml': [0.4, -3.0, 13.7], 'handl': [0, 0, 0],
          'upperarmr': [-1.6, -4.3, -40.2], 'lowerarmr': [7.8, 25.9, -33.1], 'handr': [-4.3, 14.6, 67.7],
          'upperlegl': [-78.7, -29.6, 36.2], 'lowerlegl': [75.2, -11.9, -17.3], 'footl': [0, 0, 0],
          'upperlegr': [10.9, -0.2, -1.8], 'lowerlegr': [4.2, -0.5, 3.3], 'footr': [-26.6, 0.6, 0.6],
        },
      },
      // 雷・出手：重踏弓步，左手由天一劈指向前下，法杖向後展
      {
        t: 0.533,
        hipOffset: [0.0, -0.395, 0.0],
        bones: {
          hips: [14, 6, 0], spine: [10, 4, 0], chest: [10, 4, 0], head: [6, -4, 0],
          'upperarml': [31.3, -87.0, 32.9], 'lowerarml': [-3.8, -17.2, -24.7], 'handl': [0, 0, 0],
          'upperarmr': [16.2, -35.5, 48.0], 'lowerarmr': [-1.4, 6.4, 24.8], 'handr': [-54.1, -25.3, -1.9],
          'upperlegl': [-73.9, -16.5, 22.3], 'lowerlegl': [59.3, -4.6, -10.5], 'footl': [11.4, -11.6, -11.9],
          'upperlegr': [47.2, -5.3, -11.3], 'lowerlegr': [-12.2, -0.7, 2.4], 'footr': [-41.1, -1.2, -1.3],
        },
      },
      // 雷・收勢：指住落雷點
      {
        t: 0.75,
        hipOffset: [0.0, -0.153, 0.0],
        bones: {
          hips: [10, 4, 0], spine: [8, 2, 0], chest: [8, 2, 0], head: [4, -2, 0],
          'upperarml': [19.0, -92.2, 18.3], 'lowerarml': [-2.9, -11.6, -28.0], 'handl': [0, 0, 0],
          'upperarmr': [13.9, -32.6, 45.1], 'lowerarmr': [0.1, -0.3, 21.6], 'handr': [-46.8, -16.6, -16.7],
          'upperlegl': [-53.0, -4.5, 9.4], 'lowerlegl': [47.2, -1.9, -7.0], 'footl': [-7.5, -8.7, -9.1],
          'upperlegr': [27.7, -2.6, -9.2], 'lowerlegr': [-11.3, -1.0, 3.7], 'footr': [-32.3, 0.4, 0.5],
        },
      },
      // 垂手（同待機銜接）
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
